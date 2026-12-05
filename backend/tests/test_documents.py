from tests.conftest import signup, team

PM_DOC = {
    "type": "doc",
    "content": [
        {"type": "heading", "attrs": {"level": 2}, "content": [{"type": "text", "text": "Goals"}]},
        {"type": "paragraph", "content": [{"type": "text", "text": "Ship the "}, {"type": "text", "marks": [{"type": "bold"}], "text": "beta"}]},
        {"type": "bulletList", "content": [{"type": "listItem", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "one"}]}]}]},
        {"type": "codeBlock", "attrs": {"language": "py"}, "content": [{"type": "text", "text": "print(1)"}]},
        {"type": "table", "content": [
            {"type": "tableRow", "content": [{"type": "tableHeader", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "A"}]}]}]},
            {"type": "tableRow", "content": [{"type": "tableCell", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "1"}]}]}]},
        ]},
    ],
}


def test_create_autosave_and_markdown_derivation(user):
    c, ws = user
    doc = c.post(f"/api/workspaces/{ws}/documents", json={"title": "Spec"}).json()
    r = c.patch(f"/api/workspaces/{ws}/documents/{doc['id']}", json={"base_version": doc["version"], "content_json": PM_DOC})
    assert r.status_code == 200 and r.json()["version"] == 2
    full = c.get(f"/api/workspaces/{ws}/documents/{doc['id']}").json()
    md = full["content_md"]
    assert "## Goals" in md and "**beta**" in md and "- one" in md and "```py" in md and "| A |" in md


def test_stale_write_conflict(user):
    c, ws = user
    doc = c.post(f"/api/workspaces/{ws}/documents", json={"title": "Spec"}).json()
    url = f"/api/workspaces/{ws}/documents/{doc['id']}"
    assert c.patch(url, json={"base_version": 1, "content_md": "first"}).status_code == 200
    assert c.patch(url, json={"base_version": 1, "content_md": "stale"}).status_code == 409


def test_versions_and_restore(user):
    c, ws = user
    doc = c.post(f"/api/workspaces/{ws}/documents", json={"title": "Spec", "content_md": "v1 text"}).json()
    url = f"/api/workspaces/{ws}/documents/{doc['id']}"
    c.patch(url, json={"base_version": 1, "content_md": "v2 text"})
    c.post(f"{url}/versions", json={"label": "Reviewed"})
    versions = c.get(f"{url}/versions").json()
    assert versions[0]["label"] == "Reviewed"
    first = next(v for v in versions if v["version"] == 1)
    restored = c.post(f"{url}/versions/{first['id']}/restore").json()
    assert restored["content_md"] == "v1 text" and restored["version"] == 3


def test_templates(user):
    c, ws = user
    tpl = c.get(f"/api/workspaces/{ws}/templates").json()
    assert any(t["key"] == "meeting-notes" for t in tpl["builtin"])
    doc = c.post(f"/api/workspaces/{ws}/documents", json={"template": "meeting-notes"}).json()
    assert doc["title"] == "Meeting notes" and "## Action items" in doc["content_md"]


def test_private_documents_and_sharing():
    a, _ = signup("Ada Lovelace")
    b, _ = signup("Bob Builder")
    ws = team(a, b)
    doc = a.post(f"/api/workspaces/{ws}/documents", json={"title": "Salary review", "content_md": "Confidential compensation bands", "visibility": "private"}).json()
    url = f"/api/workspaces/{ws}/documents/{doc['id']}"
    # Hidden from Bob everywhere: direct access, listing, search, assistant retrieval.
    assert b.get(url).status_code == 404
    assert all(d["id"] != doc["id"] for d in b.get(f"/api/workspaces/{ws}/documents").json())
    assert b.get(f"/api/workspaces/{ws}/search", params={"q": "compensation bands"}).json()["passages"] == []
    assert b.get(f"/api/workspaces/{ws}/knowledge/search", params={"q": "compensation"}).json() == []
    # Share for comment only.
    assert a.post(f"{url}/shares", json={"email": "bob@example.com", "permission": "comment"}).status_code == 201
    got = b.get(url).json()
    assert got["permission"] == "comment"
    assert b.patch(url, json={"content_md": "hacked"}).status_code == 403
    assert b.post(f"{url}/comments", json={"body": "Looks good"}).status_code == 201
    assert b.get(f"/api/workspaces/{ws}/knowledge/search", params={"q": "compensation"}).json() != []


def test_comments_lifecycle(user):
    c, ws = user
    doc = c.post(f"/api/workspaces/{ws}/documents", json={"title": "Spec"}).json()
    url = f"/api/workspaces/{ws}/documents/{doc['id']}/comments"
    cm = c.post(url, json={"body": "Clarify scope", "anchor_text": "scope"}).json()
    c.post(url, json={"body": "Done", "parent_id": cm["id"]})
    c.patch(f"{url}/{cm['id']}", json={"resolved": True})
    comments = c.get(url).json()
    assert len(comments) == 2 and comments[0]["resolved"] is True


def test_soft_delete_removes_from_index(user):
    c, ws = user
    doc = c.post(f"/api/workspaces/{ws}/documents", json={"title": "Quarterly OKRs", "content_md": "Grow revenue by thirty percent"}).json()
    assert c.get(f"/api/workspaces/{ws}/knowledge/search", params={"q": "revenue"}).json()
    assert c.delete(f"/api/workspaces/{ws}/documents/{doc['id']}").status_code == 204
    assert c.get(f"/api/workspaces/{ws}/knowledge/search", params={"q": "revenue"}).json() == []


def test_gaps(user):
    c, ws = user
    doc = c.post(f"/api/workspaces/{ws}/documents", json={"template": "product-spec"}).json()
    gaps = c.get(f"/api/workspaces/{ws}/documents/{doc['id']}/gaps").json()["gaps"]
    assert any("Problem" in g for g in gaps)
