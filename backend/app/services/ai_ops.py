"""AI operations shared by the assistant, the editor and the workflow engine.

Each operation streams text. With a generative model configured, prompts ask for answers grounded
in numbered sources ([1], [2], ...). Without one, deterministic extractive fallbacks produce useful,
clearly labelled output from the same sources so the product still works offline.
"""

import json
import re
from collections import Counter
from collections.abc import Iterator

from app.services.llm import LLM
from app.services.retrieval import Hit
from app.services.text import STOPWORDS, keywords, plain_excerpt, sentences, tokenize

MAP_CHARS = 60_000  # documents longer than this are summarised map-reduce style, never truncated

BASE_SYSTEM = """You are MODAI, the assistant inside a team knowledge workspace.
You help people write, research and make decisions using the documents and files in their workspace.
Ground factual claims in the numbered sources you are given and cite them inline like [1] or [2][3].
If the sources don't contain the answer, say so plainly and, where useful, say what information is missing.
Never invent sources or citations. Write in clear, well-structured Markdown. Be concise.
Sources marked (verified) were checked by their owner; prefer them when sources disagree. If you rely on a
source marked (possibly outdated) or (edited since verification), say so."""

OFFLINE_NOTE = "_No language model is configured, so this is an extractive result built directly from your workspace._\n\n"


TRUST_MARK = {"verified": " (verified)", "review_due": " (possibly outdated)", "changed": " (edited since verification)"}


def format_sources(hits: list[Hit]) -> str:
    blocks = []
    for i, h in enumerate(hits, 1):
        where = f" — {h.heading}" if h.heading else ""
        page = f" (page {h.page})" if h.page else ""
        mark = TRUST_MARK.get(h.trust or "", "")
        space = f", in the workspace “{h.workspace}”" if h.workspace else ""
        blocks.append(f"[{i}] {h.title}{where}{page}{space}{mark}\n{h.content}")
    return "\n\n".join(blocks)


def _overlap(sentence: str, terms: set[str]) -> float:
    words = set(tokenize(sentence))
    return len(words & terms) / (1 + len(words) ** 0.5)


def _top_sentences(text: str, n: int, terms: set[str] | None = None) -> list[str]:
    # Quote prose, not markup: drop heading lines and strip list/quote/table syntax.
    text = plain_excerpt(text)
    sents = sentences(text)
    if not sents:
        return [text.strip()[:300]] if text.strip() else []
    if terms is None:
        freq = Counter(w for w in tokenize(text) if w not in STOPWORDS)
        scores = [sum(freq[w] for w in tokenize(s) if w not in STOPWORDS) / (1 + len(tokenize(s))) for s in sents]
    else:
        scores = [_overlap(s, terms) for s in sents]
    best = sorted(range(len(sents)), key=lambda i: scores[i], reverse=True)[:n]
    return [sents[i] for i in sorted(best)]


def _query_terms(q: str) -> set[str]:
    return {w for w in tokenize(q) if w not in STOPWORDS}


# ---------------------------------------------------------------- question answering


def answer(
    llm: LLM, question: str, history: list[dict], hits: list[Hit], workspace_hint: str = "",
    agent_prompt: str = "", live_context: str = "", figures: str = "",
) -> Iterator[str]:
    if not llm.generative and live_context:
        yield OFFLINE_NOTE
        yield "Current platform snapshot:\n\n" + "\n".join(f"- {line}" for line in live_context.splitlines())
        return
    if not llm.generative:
        yield OFFLINE_NOTE
        if figures:
            yield "From your records:\n\n" + "".join(f"- {line}\n" for line in figures.splitlines()) + "\n"
            if not hits:
                return
        if not hits:
            yield "I couldn't find anything in this workspace related to that question. Try adding documents or files to the Knowledge hub."
            return
        terms = _query_terms(question)
        yield "Most relevant passages:\n\n"
        for i, h in enumerate(hits[:5], 1):
            best = " ".join(_top_sentences(h.content, 2, terms))
            yield f"- **{h.title}**: {best} [{i}]\n"
        return
    system = BASE_SYSTEM + (f"\n\n{agent_prompt}" if agent_prompt else "") + (f"\n\nWorkspace context: {workspace_hint}" if workspace_hint else "")
    if live_context:
        context = f"Live platform health snapshot:\n\n{live_context}\n\n"
    elif hits:
        context = f"Sources (from the workspace and campus Knowledge Hub):\n\n{format_sources(hits)}\n\n"
    else:
        context = "No workspace sources matched this question. Answer from general knowledge only if appropriate, and say that the workspace had nothing relevant.\n\n"
    if figures:
        context += f"Live figures from the company's records in modAI (exact, already added up; they need no citation):\n\n{figures}\n\n"
    msgs = [*history[-12:], {"role": "user", "content": f"{context}Question: {question}"}]
    yield from llm.stream(system, msgs)


# ---------------------------------------------------------------- summarise


def summarize(llm: LLM, title: str, text: str, style: str = "concise") -> Iterator[str]:
    if not text.strip():
        yield "This document is empty."
        return
    if not llm.generative:
        yield OFFLINE_NOTE
        yield f"**Summary of {title}**\n\n"
        for s in _top_sentences(text, 5):
            yield f"- {s}\n"
        kws = ", ".join(w for w, _ in keywords(text, 8))
        yield f"\n**Key terms:** {kws}\n"
        return
    instruction = {
        "concise": "Summarise it in a short paragraph followed by 3-6 key bullet points.",
        "detailed": "Write a detailed, sectioned summary covering every major point.",
        "executive": "Write an executive summary: context, key findings, decisions needed, risks.",
    }.get(style, "Summarise it clearly.")
    if len(text) <= MAP_CHARS:
        yield from llm.stream(BASE_SYSTEM, [{"role": "user", "content": f"Document: {title}\n\n{text}\n\n{instruction}"}])
        return
    # Map-reduce for long documents.
    parts = [text[i : i + MAP_CHARS] for i in range(0, len(text), MAP_CHARS)]
    partials = []
    for n, part in enumerate(parts, 1):
        partials.append(
            llm.complete(BASE_SYSTEM, [{"role": "user", "content": f"Part {n}/{len(parts)} of '{title}':\n\n{part}\n\nList the key points of this part."}], 4000)
        )
    combined = "\n\n".join(f"Part {i}:\n{p}" for i, p in enumerate(partials, 1))
    yield from llm.stream(BASE_SYSTEM, [{"role": "user", "content": f"Key points from each part of '{title}':\n\n{combined}\n\n{instruction}"}])


# ---------------------------------------------------------------- compare


def compare(llm: LLM, docs: list[tuple[str, str]], focus: str = "") -> Iterator[str]:
    if len(docs) < 2:
        yield "Select at least two documents to compare."
        return
    if not llm.generative:
        yield OFFLINE_NOTE
        term_sets = []
        for title, text in docs:
            terms = {w for w, _ in keywords(text, 25)}
            term_sets.append(terms)
            yield f"### {title}\n" + " ".join(_top_sentences(text, 2)) + "\n\n"
        shared = set.intersection(*term_sets)
        yield f"**Shared themes:** {', '.join(sorted(shared)) or 'none detected'}\n\n"
        for (title, _), terms in zip(docs, term_sets):
            unique = terms - set.union(*(t for t in term_sets if t is not terms))
            yield f"**Only in {title}:** {', '.join(sorted(unique)[:10]) or '—'}\n\n"
        return
    body = "\n\n".join(f"<document title=\"{t}\">\n{x[:MAP_CHARS]}\n</document>" for t, x in docs)
    ask = "Compare these documents. Cover: shared points, differences, contradictions, and gaps. End with a comparison table."
    if focus:
        ask += f" Focus on: {focus}."
    yield from llm.stream(BASE_SYSTEM, [{"role": "user", "content": f"{body}\n\n{ask}"}])


# ---------------------------------------------------------------- structured extraction


def extract_fields(llm: LLM, text: str, fields: list[str]) -> dict:
    """Return {field: value-or-null}. Always a dict, whatever the model writes."""
    fields = [f.strip() for f in fields if f.strip()]
    if not fields:
        return {}
    if not llm.generative:
        out = {}
        for f in fields:
            terms = _query_terms(f.replace("_", " "))
            cands = [(s, _overlap(s, terms)) for s in sentences(text)]
            best = max(cands, key=lambda c: c[1], default=(None, 0))
            out[f] = best[0] if best[1] > 0 else None
        return out
    prompt = (
        f"Extract these fields from the text: {json.dumps(fields)}.\n"
        "Reply with only a JSON object mapping each field name to its value (string, number, list, or null if absent).\n\n"
        f"Text:\n{text[:MAP_CHARS]}"
    )
    raw = llm.complete(BASE_SYSTEM, [{"role": "user", "content": prompt}], 4000)
    m = re.search(r"\{.*\}", raw, re.S)
    try:
        data = json.loads(m.group(0)) if m else {}
    except json.JSONDecodeError:
        data = {}
    return {f: data.get(f) for f in fields}


def format_extraction(data: dict) -> str:
    rows = ["| Field | Value |", "| --- | --- |"]
    for k, v in data.items():
        val = "—" if v in (None, "", []) else (", ".join(map(str, v)) if isinstance(v, list) else str(v))
        rows.append(f"| {k} | {val.replace('|', '/').replace(chr(10), ' ')} |")
    return "\n".join(rows)


# ---------------------------------------------------------------- reports and drafting


def report(llm: LLM, topic: str, hits: list[Hit], instructions: str = "") -> Iterator[str]:
    if not llm.generative:
        yield OFFLINE_NOTE
        yield f"# {topic}\n\n"
        if not hits:
            yield "No workspace sources matched this topic."
            return
        terms = _query_terms(topic)
        by_title: dict[str, list[int]] = {}
        for i, h in enumerate(hits, 1):
            by_title.setdefault(h.title, []).append(i)
        for title, idxs in by_title.items():
            yield f"## {title}\n"
            for i in idxs:
                for s in _top_sentences(hits[i - 1].content, 2, terms):
                    yield f"- {s} [{i}]\n"
            yield "\n"
        return
    ask = f"Write a well-structured report on: {topic}. Use headings, cite sources inline, and finish with key takeaways and open questions."
    if instructions:
        ask += f"\nAdditional instructions: {instructions}"
    yield from llm.stream(BASE_SYSTEM, [{"role": "user", "content": f"Sources:\n\n{format_sources(hits)}\n\n{ask}"}])


def draft(llm: LLM, instructions: str, hits: list[Hit]) -> Iterator[str]:
    if not llm.generative:
        yield OFFLINE_NOTE
        yield f"# {instructions[:80]}\n\n## Background\n\n"
        for i, h in enumerate(hits[:4], 1):
            yield f"- {' '.join(_top_sentences(h.content, 1, _query_terms(instructions)))} [{i}]\n"
        yield "\n## Details\n\n_Write here._\n\n## Next steps\n\n- \n"
        return
    ctx = f"Relevant workspace sources:\n\n{format_sources(hits)}\n\n" if hits else ""
    ask = f"Write a complete document following these instructions. Start with a single '# Title' line.\n\nInstructions: {instructions}"
    yield from llm.stream(BASE_SYSTEM, [{"role": "user", "content": ctx + ask}])


WRITE_ACTIONS = {
    "improve": "Improve the clarity, flow and wording of this text. Keep the meaning and format.",
    "shorten": "Make this text more concise without losing key information.",
    "expand": "Expand this text with more detail and explanation, in the same voice.",
    "grammar": "Fix spelling and grammar only. Change nothing else.",
    "professional": "Rewrite this text in a professional tone.",
    "simplify": "Rewrite this text in simpler, plain language.",
    "continue": "Continue writing from where this text ends, matching its style. Return only the continuation.",
    "outline": "Turn this text or topic into a structured outline with headings and bullets.",
    "action_items": "List the action items in this text as a Markdown checklist with owners if mentioned.",
}


def write_assist(llm: LLM, action: str, text: str, instruction: str = "", context: str = "") -> Iterator[str]:
    if not llm.generative:
        if action == "action_items":
            items = [s for s in sentences(text) if re.search(r"\b(will|should|must|need to|todo|action|follow up)\b", s, re.I)]
            yield "\n".join(f"- [ ] {s}" for s in items) or "No action items found."
            return
        if action == "outline":
            yield "\n".join(f"- {s}" for s in _top_sentences(text, 8))
            return
        raise_text = "Writing assistance needs a language model. Configure ANTHROPIC_API_KEY or MODAI_BASE_URL."
        from app.services.llm import LLMError

        raise LLMError(raise_text)
    task = WRITE_ACTIONS.get(action, "")
    if instruction:
        task = f"{task} {instruction}".strip()
    if not task:
        task = "Help with this text."
    system = BASE_SYSTEM + "\nWhen editing text, return only the resulting text in Markdown, with no preamble or commentary."
    ctx = f"Surrounding document (for context only):\n{context[:20000]}\n\n" if context else ""
    yield from llm.stream(system, [{"role": "user", "content": f"{ctx}Task: {task}\n\nText:\n{text}"}])
