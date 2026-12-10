import io
import time

import docx
import pymupdf

from app.services.embeddings import HashEmbedder
from app.services.text import chunk_sections, split_markdown_sections
from tests.conftest import sse_events


def make_pdf(pages: list[str]) -> bytes:
    pdf = pymupdf.open()
    for text in pages:
        page = pdf.new_page()
        page.insert_textbox(pymupdf.Rect(50, 50, 550, 800), text, fontsize=11)
    data = pdf.tobytes()
    pdf.close()
    return data


def make_docx() -> bytes:
    d = docx.Document()
    d.add_heading("Vendor contract", level=1)
    d.add_paragraph("The contract value is 120,000 USD and the renewal date is March 1, 2027.")
    d.add_heading("Termination", level=2)
    d.add_paragraph("Either party may terminate with ninety days written notice.")
    t = d.add_table(rows=2, cols=2)
    t.cell(0, 0).text, t.cell(0, 1).text = "Party", "Role"
    t.cell(1, 0).text, t.cell(1, 1).text = "Acme Corp", "Supplier"
    buf = io.BytesIO()
    d.save(buf)
    return buf.getvalue()


def upload(c, ws, files, collection_id=None):
    data = {"collection_id": collection_id} if collection_id else {}
    r = c.post(f"/api/workspaces/{ws}/knowledge/sources", files=[("files", f) for f in files], data=data)
    assert r.status_code == 201, r.text
    return r.json()


def test_chunking_respects_size_and_headings():
    md = "# Intro\n\n" + ("Sentence about onboarding. " * 120) + "\n\n# Pricing\n\nPlans start at ten dollars."
    chunks = chunk_sections(split_markdown_sections(md), size=500, overlap=80)
    assert all(len(ch.content) <= 600 for ch in chunks)
    assert chunks[0].heading == "Intro" and chunks[-1].heading == "Pricing"


def test_hash_embedder_similarity():
    e = HashEmbedder(384)
    a, b, c = e.embed(["quarterly revenue growth report", "report on revenue growth this quarter", "chocolate cake recipe"])
    dot = lambda x, y: sum(i * j for i, j in zip(x, y))  # noqa: E731
    assert dot(a, b) > dot(a, c) + 0.2


def test_upload_index_and_search_pdf_docx_txt(user):
    c, ws = user
    col = c.post(f"/api/workspaces/{ws}/knowledge/collections", json={"name": "Legal"}).json()
    pdf = make_pdf(["Security policy. All laptops must use full disk encryption.", "Incident response: notify the security team within 24 hours."])
    sources = upload(
        c, ws,
        [("policy.pdf", pdf, "application/pdf"),
         ("contract.docx", make_docx(), "application/octet-stream"),
         ("notes.txt", b"Onboarding checklist: set up email, request VPN access, meet your buddy.", "text/plain")],
        collection_id=col["id"],
    )
    listed = c.get(f"/api/workspaces/{ws}/knowledge/sources").json()
    assert {s["status"] for s in listed} == {"ready"}, listed
    pdf_src = next(s for s in listed if s["filename"] == "policy.pdf")
    assert pdf_src["page_count"] == 2

    hits = c.get(f"/api/workspaces/{ws}/knowledge/search", params={"q": "how fast must incidents be reported"}).json()
    assert hits[0]["title"] == "policy" and hits[0]["page"] == 2

    hits = c.get(f"/api/workspaces/{ws}/knowledge/search", params={"q": "contract termination notice"}).json()
    assert hits[0]["title"] == "contract" and hits[0]["heading"] == "Termination"

    detail = c.get(f"/api/workspaces/{ws}/knowledge/sources/{sources[1]['id']}").json()
    assert any("| Acme Corp | Supplier |" in ch["content"] for ch in detail["chunks"])
    assert c.get(f"/api/workspaces/{ws}/knowledge/collections").json()[0]["source_count"] == 3


def test_upload_rejects_bad_files(user):
    c, ws = user
    r = c.post(f"/api/workspaces/{ws}/knowledge/sources", files=[("files", ("evil.exe", b"MZ", "application/octet-stream"))])
    assert r.status_code == 415
    # Content must match the extension: a renamed file is refused before it is stored.
    r = c.post(f"/api/workspaces/{ws}/knowledge/sources", files=[("files", ("fake.pdf", b"not a pdf", "application/pdf"))])
    assert r.status_code == 415 and r.json()["error"]["code"] == "invalid_file"
    r = c.post(f"/api/workspaces/{ws}/knowledge/sources", files=[("files", ("notes.txt", b"MZ\x90\x00binary", "text/plain"))])
    assert r.status_code == 415
    # A real-looking but corrupt PDF is accepted, then fails indexing with a readable error.
    bad = upload(c, ws, [("broken.pdf", b"%PDF-1.7 garbage", "application/pdf")])
    src = c.get(f"/api/workspaces/{ws}/knowledge/sources/{bad[0]['id']}").json()
    assert src["status"] == "failed" and src["error"]


def test_download_is_attachment(user):
    c, ws = user
    s = upload(c, ws, [("notes.txt", b"hello world notes", "text/plain")])[0]
    r = c.get(f"/api/workspaces/{ws}/knowledge/sources/{s['id']}/download")
    assert r.content == b"hello world notes" and "attachment" in r.headers["content-disposition"]


def test_assistant_streams_cited_answer(user):
    c, ws = user
    upload(c, ws, [("handbook.txt", b"Vacation policy: employees receive 25 days of paid vacation per year. Unused days roll over up to 5 days.", "text/plain")])
    conv = c.post(f"/api/workspaces/{ws}/assistant/conversations", json={}).json()
    r = c.post(f"/api/workspaces/{ws}/assistant/conversations/{conv['id']}/messages", json={"content": "How many vacation days do employees get?"})
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/event-stream")
    events = sse_events(r)
    assert events[0]["type"] == "sources" and events[0]["citations"][0]["title"] == "handbook"
    text = "".join(e["text"] for e in events if e["type"] == "delta")
    assert "25 days" in text and "[1]" in text
    assert events[-1]["type"] == "done"
    full = c.get(f"/api/workspaces/{ws}/assistant/conversations/{conv['id']}").json()
    assert [m["role"] for m in full["messages"]] == ["user", "assistant"]
    assert full["title"].startswith("How many vacation")
    saved = c.post(f"/api/workspaces/{ws}/assistant/messages/{events[-1]['message_id']}/save").json()
    assert c.get(f"/api/workspaces/{ws}/documents/{saved['id']}").status_code == 200


def test_conversations_are_private(user):
    from tests.conftest import signup, team

    a, _ = user
    b, _ = signup("Bob Builder")
    ws = team(a, b)
    conv = a.post(f"/api/workspaces/{ws}/assistant/conversations", json={}).json()
    assert b.get(f"/api/workspaces/{ws}/assistant/conversations/{conv['id']}").status_code == 404


def test_assistant_actions(user):
    c, ws = user
    d1 = c.post(f"/api/workspaces/{ws}/documents", json={"title": "Plan A", "content_md": "We will migrate the billing system to the new platform. The migration reduces costs. The team will finish by June."}).json()
    d2 = c.post(f"/api/workspaces/{ws}/documents", json={"title": "Plan B", "content_md": "We will rebuild the billing system from scratch. Rebuilding improves reliability. The budget is 2 million."}).json()
    base = f"/api/workspaces/{ws}/assistant/actions"

    ev = sse_events(c.post(base, json={"action": "summarize", "document_ids": [d1["id"]]}))
    assert "billing" in "".join(e.get("text", "") for e in ev)

    ev = sse_events(c.post(base, json={"action": "compare", "document_ids": [d1["id"], d2["id"]]}))
    assert "Shared themes" in "".join(e.get("text", "") for e in ev)

    ev = sse_events(c.post(base, json={"action": "extract", "document_ids": [d2["id"]], "fields": ["budget"]}))
    assert "2 million" in "".join(e.get("text", "") for e in ev)

    ev = sse_events(c.post(base, json={"action": "report", "instruction": "billing system options", "save_as_document": True}))
    assert ev[0]["citations"] and any(e["type"] == "document" for e in ev)

    # Free-form writing assistance needs a model; the stream reports that clearly.
    ev = sse_events(c.post(base, json={"action": "write", "text": "teh plan", "write_action": "grammar"}))
    assert any(e["type"] == "error" for e in ev)


def test_workflows_run_and_history(user):
    c, ws = user
    c.post(f"/api/workspaces/{ws}/documents", json={"title": "Market notes", "content_md": "Competitor pricing rose 10 percent. Customers want annual billing discounts."})
    wfs = c.get(f"/api/workspaces/{ws}/workflows").json()["workflows"]
    research = next(w for w in wfs if w["name"] == "Research brief")
    run = c.post(f"/api/workspaces/{ws}/workflows/{research['id']}/runs", json={"inputs": {"topic": "competitor pricing"}}).json()
    run = c.get(f"/api/workspaces/{ws}/workflows/runs/{run['id']}").json()
    assert run["status"] == "succeeded", run
    assert [s["id"] for s in run["step_results"]] == ["sources", "brief", "save"]
    assert run["output_document_id"]
    assert c.get(f"/api/workspaces/{ws}/documents/{run['output_document_id']}").json()["title"].startswith("Research brief")
    assert len(c.get(f"/api/workspaces/{ws}/workflows/runs").json()) == 1

    # Missing required input
    assert c.post(f"/api/workspaces/{ws}/workflows/{research['id']}/runs", json={"inputs": {}}).status_code == 400

    # Custom workflow with templated references
    custom = c.post(f"/api/workspaces/{ws}/workflows", json={
        "name": "Digest", "inputs": [{"name": "q", "type": "text", "required": True}],
        "steps": [
            {"id": "find", "type": "retrieve", "params": {"query": "{{inputs.q}}"}},
            {"id": "sum", "type": "summarize", "params": {"text": "Found: {{steps.find.output}}"}},
        ],
    })
    assert custom.status_code == 201, custom.text
    r = c.post(f"/api/workspaces/{ws}/workflows/{custom.json()['id']}/runs", json={"inputs": {"q": "billing"}}).json()
    assert c.get(f"/api/workspaces/{ws}/workflows/runs/{r['id']}").json()["status"] == "succeeded"
    bad = c.post(f"/api/workspaces/{ws}/workflows", json={"name": "x", "steps": [{"id": "a", "type": "rm_rf"}]})
    assert bad.status_code == 400


def test_insights(user):
    c, ws = user
    for i in range(3):
        c.post(f"/api/workspaces/{ws}/documents", json={"title": f"Pricing note {i}", "content_md": "Pricing strategy and enterprise pricing tiers."})
    conv = c.post(f"/api/workspaces/{ws}/assistant/conversations", json={}).json()
    c.post(f"/api/workspaces/{ws}/assistant/conversations/{conv['id']}/messages", json={"content": "What is our zebra migration policy?"})
    data = c.get(f"/api/workspaces/{ws}/insights").json()
    assert data["stats"]["documents"] == 3
    assert any(t["term"] == "pricing" for t in data["themes"])
    assert data["knowledge_gaps"] and "zebra" in data["knowledge_gaps"][0]
    assert data["forecast"]["available"] is False and data["forecast"]["reason"]
    assert data["recommendations"]

    docs = c.get(f"/api/workspaces/{ws}/documents").json()
    related = c.get(f"/api/workspaces/{ws}/documents/{docs[0]['id']}/related").json()
    assert related and related[0]["title"].startswith("Pricing note")


def test_health():
    from tests.conftest import make_client

    r = make_client().get("/api/health")
    assert r.json()["status"] == "ok" and r.json()["llm_provider"] == "local"
    time.sleep(0)


def test_heading_only_sections_merge_and_plain_text_cleanup():
    from app.services.text import markdown_to_text

    chunks = chunk_sections(split_markdown_sections("# Title\n\n## Goals\n\nShip the beta in March."), size=500, overlap=50)
    assert len(chunks) == 1 and chunks[0].heading == "Goals" and "# Title" in chunks[0].content
    text = markdown_to_text("| A | B |\n| --- | --- |\n| 1 | 2 |\n\n_note_ and **bold**")
    assert "|" not in text and "_" not in text and "A  B" in text and "1  2" in text
