"""Text utilities: editor JSON -> markdown, markdown -> plain text, chunking, keyword helpers."""

import re
from collections import Counter
from dataclasses import dataclass

# ---------------------------------------------------------------- ProseMirror/TipTap JSON -> markdown


def _marks(text: str, marks: list[dict] | None) -> str:
    for mark in marks or []:
        t = mark.get("type")
        if t == "bold":
            text = f"**{text}**"
        elif t == "italic":
            text = f"*{text}*"
        elif t == "strike":
            text = f"~~{text}~~"
        elif t == "code":
            text = f"`{text}`"
        elif t == "link":
            text = f"[{text}]({(mark.get('attrs') or {}).get('href', '')})"
    return text


def _inline(node: dict) -> str:
    out = []
    for child in node.get("content") or []:
        if child.get("type") == "text":
            out.append(_marks(child.get("text", ""), child.get("marks")))
        elif child.get("type") == "hardBreak":
            out.append("  \n")
        else:
            out.append(_inline(child))
    return "".join(out)


def _block(node: dict, indent: str = "") -> list[str]:
    t = node.get("type")
    attrs = node.get("attrs") or {}
    content = node.get("content") or []
    if t == "doc":
        lines: list[str] = []
        for child in content:
            lines.extend(_block(child))
            lines.append("")
        return lines
    if t == "heading":
        return [f"{'#' * int(attrs.get('level', 1))} {_inline(node)}"]
    if t == "paragraph":
        return [indent + _inline(node)]
    if t == "blockquote":
        inner = [ln for c in content for ln in _block(c)]
        return ["> " + ln for ln in inner]
    if t == "codeBlock":
        lang = attrs.get("language") or ""
        return [f"```{lang}", "".join(c.get("text", "") for c in content), "```"]
    if t == "horizontalRule":
        return ["---"]
    if t in ("bulletList", "orderedList", "taskList"):
        lines = []
        for i, item in enumerate(content, start=int(attrs.get("start", 1))):
            if t == "orderedList":
                prefix = f"{i}. "
            elif t == "taskList":
                prefix = "- [x] " if (item.get("attrs") or {}).get("checked") else "- [ ] "
            else:
                prefix = "- "
            item_lines = [ln for c in item.get("content") or [] for ln in _block(c, "")]
            for j, ln in enumerate(item_lines):
                lines.append(indent + (prefix if j == 0 else " " * len(prefix)) + ln)
        return lines
    if t == "table":
        rows = []
        for row in content:
            cells = [_inline_cell(c) for c in row.get("content") or []]
            rows.append("| " + " | ".join(cells) + " |")
        if rows:
            ncols = rows[0].count("|") - 1
            rows.insert(1, "|" + " --- |" * ncols)
        return rows
    if content:
        return [ln for c in content for ln in _block(c, indent)]
    return [_inline(node)] if node.get("content") else []


def _inline_cell(cell: dict) -> str:
    return " ".join(_inline(p) for p in cell.get("content") or []).replace("|", "\\|")


def prosemirror_to_markdown(doc: dict | None) -> str:
    if not doc:
        return ""
    md = "\n".join(_block(doc))
    return re.sub(r"\n{3,}", "\n\n", md).strip()


# ---------------------------------------------------------------- markdown -> plain text


def markdown_to_text(md: str) -> str:
    text = re.sub(r"```[a-zA-Z0-9]*\n?", "", md)
    text = re.sub(r"!\[[^\]]*\]\([^)]*\)", "", text)
    text = re.sub(r"\[([^\]]+)\]\([^)]*\)", r"\1", text)
    text = re.sub(r"^\s{0,3}#{1,6}\s*", "", text, flags=re.M)
    text = re.sub(r"^\s*[-*+]\s+(\[[ x]\]\s+)?", "", text, flags=re.M)
    text = re.sub(r"^\s*>\s?", "", text, flags=re.M)
    text = re.sub(r"^[ \t]*\|?([ \t]*:?-{3,}:?[ \t]*\|)+[ \t]*$", "", text, flags=re.M)  # table separators
    text = re.sub(r"^[ \t]*\|(.*)\|[ \t]*$", lambda m: "  ".join(c.strip() for c in m.group(1).split("|") if c.strip()), text, flags=re.M)
    text = re.sub(r"(\*\*|__|~~|`)", "", text)
    text = re.sub(r"(?<![\w*])[*_]([^*_\n]+)[*_](?![\w*])", r"\1", text)
    text = re.sub(r"^[ \t]*-{3,}[ \t]*$", "", text, flags=re.M)
    return re.sub(r"\n{3,}", "\n\n", text).strip()


def plain_excerpt(md: str) -> str:
    """Prose for display: heading lines dropped (headings are shown separately) and markup removed."""
    return markdown_to_text(re.sub(r"^\s{0,3}#{1,6}\s.*$", "", md, flags=re.M))


# ---------------------------------------------------------------- chunking


@dataclass
class Section:
    text: str
    heading: str | None = None
    page: int | None = None


@dataclass
class TextChunk:
    content: str
    heading: str | None
    page: int | None


def split_markdown_sections(md: str, page: int | None = None) -> list[Section]:
    sections: list[Section] = []
    heading: str | None = None
    buf: list[str] = []
    for line in md.splitlines():
        m = re.match(r"^\s{0,3}(#{1,6})\s+(.*)$", line)
        if m:
            if "".join(buf).strip():
                sections.append(Section("\n".join(buf).strip(), heading, page))
            heading = m.group(2).strip()[:500]
            buf = [line]
        else:
            buf.append(line)
    if "".join(buf).strip():
        sections.append(Section("\n".join(buf).strip(), heading, page))
    return sections


def chunk_sections(sections: list[Section], size: int, overlap: int) -> list[TextChunk]:
    """Pack paragraphs into chunks of roughly `size` characters, with overlap between chunks."""
    merged: list[Section] = []
    for sec in sections:
        prev = merged[-1] if merged else None
        # A section that is only a heading (e.g. the document title or an empty template section)
        # carries no content of its own: fold it into the next section.
        heading_only = prev is not None and all(re.match(r"^\s{0,3}#{1,6}\s", ln) for ln in prev.text.splitlines() if ln.strip())
        if prev and heading_only and prev.page == sec.page:
            merged[-1] = Section(f"{prev.text}\n\n{sec.text}", sec.heading or prev.heading, prev.page)
        else:
            merged.append(sec)
    chunks: list[TextChunk] = []
    for sec in merged:
        paras = [p.strip() for p in re.split(r"\n\s*\n", sec.text) if p.strip()]
        # Split oversized paragraphs on sentence boundaries, then hard-wrap.
        pieces: list[str] = []
        for p in paras:
            if len(p) <= size:
                pieces.append(p)
                continue
            sentences = re.split(r"(?<=[.!?])\s+", p)
            cur = ""
            for s in sentences:
                while len(s) > size:
                    pieces.append(s[:size])
                    s = s[size - overlap :]
                if len(cur) + len(s) + 1 > size and cur:
                    pieces.append(cur)
                    cur = ""
                cur = f"{cur} {s}".strip()
            if cur:
                pieces.append(cur)
        cur = ""
        for piece in pieces:
            if cur and len(cur) + len(piece) + 2 > size:
                chunks.append(TextChunk(cur, sec.heading, sec.page))
                tail = cur[-overlap:] if overlap else ""
                # Start the overlap on a word boundary.
                tail = tail[tail.find(" ") + 1 :] if " " in tail else tail
                cur = f"{tail}\n\n{piece}" if tail else piece
            else:
                cur = f"{cur}\n\n{piece}" if cur else piece
        if cur.strip():
            chunks.append(TextChunk(cur, sec.heading, sec.page))
    return chunks


# ---------------------------------------------------------------- keywords

STOPWORDS = set(
    """a about above after again against all am an and any are as at be because been before being below
    between both but by can could did do does doing down during each few for from further had has have having
    he her here hers herself him himself his how i if in into is it its itself just me more most my myself no
    nor not now of off on once only or other our ours ourselves out over own same she should so some such than
    that the their theirs them themselves then there these they this those through to too under until up very
    was we were what when where which while who whom why will with would you your yours yourself yourselves
    also may might must shall us via per etc one two new use used using within without upon among across
    get got make made like well much many however therefore thus""".split()
)

WORD_RE = re.compile(r"[A-Za-z][A-Za-z0-9\-']{1,}")


def tokenize(text: str) -> list[str]:
    return [w.lower().strip("-'") for w in WORD_RE.findall(text)]


def keywords(text: str, n: int = 10) -> list[tuple[str, int]]:
    counts = Counter(w for w in tokenize(text) if w not in STOPWORDS and len(w) > 2)
    return counts.most_common(n)


def sentences(text: str) -> list[str]:
    return [s.strip() for s in re.split(r"(?<=[.!?])\s+|\n+", text) if len(s.strip()) > 20]
