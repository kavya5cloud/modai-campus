"""Extract text from uploaded files, keeping page and heading structure where the format has it."""

import csv
import html
import io
import json
import re
from dataclasses import dataclass, field

from app.services.text import Section, split_markdown_sections

SUPPORTED_EXTENSIONS = {
    ".pdf": "application/pdf",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".txt": "text/plain",
    ".md": "text/markdown",
    ".markdown": "text/markdown",
    ".csv": "text/csv",
    ".json": "application/json",
    ".html": "text/html",
    ".htm": "text/html",
}


class ExtractionError(Exception):
    pass


@dataclass
class Extracted:
    sections: list[Section]
    page_count: int | None = None
    metadata: dict = field(default_factory=dict)

    @property
    def text(self) -> str:
        return "\n\n".join(s.text for s in self.sections)


def _decode(data: bytes) -> str:
    for enc in ("utf-8", "utf-16", "latin-1"):
        try:
            return data.decode(enc)
        except UnicodeDecodeError:
            continue
    raise ExtractionError("Could not decode text file.")


def extract_pdf(data: bytes) -> Extracted:
    from app.services.pdf import LOCK  # PyMuPDF must not run in two threads at once

    with LOCK:
        return _extract_pdf(data)


def _extract_pdf(data: bytes) -> Extracted:
    import pymupdf

    try:
        pdf = pymupdf.open(stream=data, filetype="pdf")
    except Exception as exc:  # noqa: BLE001 - PyMuPDF raises various types
        raise ExtractionError(f"Could not open PDF: {exc}") from exc
    if pdf.needs_pass:
        raise ExtractionError("PDF is password-protected.")
    sections = []
    for i, page in enumerate(pdf, start=1):
        text = page.get_text("text").strip()
        if text:
            sections.append(Section(text=text, page=i))
    meta = {k: v for k, v in (pdf.metadata or {}).items() if v}
    count = pdf.page_count
    pdf.close()
    if not sections:
        raise ExtractionError("No extractable text found (the PDF may be scanned images; OCR is not enabled).")
    return Extracted(sections, page_count=count, metadata=meta)


def extract_docx(data: bytes) -> Extracted:
    import docx

    try:
        d = docx.Document(io.BytesIO(data))
    except Exception as exc:  # noqa: BLE001
        raise ExtractionError(f"Could not open DOCX: {exc}") from exc
    lines: list[str] = []
    body = d.element.body
    # Walk paragraphs and tables in document order.
    for child in body.iterchildren():
        tag = child.tag.rsplit("}", 1)[-1]
        if tag == "p":
            para = docx.text.paragraph.Paragraph(child, d)
            text = para.text.strip()
            if not text:
                continue
            style = (para.style.name or "").lower() if para.style is not None else ""
            m = re.match(r"heading (\d)", style)
            if m:
                lines.append(f"{'#' * int(m.group(1))} {text}")
            elif style == "title":
                lines.append(f"# {text}")
            elif "list" in style:
                lines.append(f"- {text}")
            else:
                lines.append(text)
            lines.append("")
        elif tag == "tbl":
            table = docx.table.Table(child, d)
            for r, row in enumerate(table.rows):
                cells = [c.text.strip().replace("|", "\\|") for c in row.cells]
                lines.append("| " + " | ".join(cells) + " |")
                if r == 0:
                    lines.append("|" + " --- |" * len(cells))
            lines.append("")
    md = "\n".join(lines).strip()
    if not md:
        raise ExtractionError("The document contains no text.")
    props = d.core_properties
    meta = {k: v for k, v in {"title": props.title, "author": props.author}.items() if v}
    return Extracted(split_markdown_sections(md), metadata=meta)


def extract_html(data: bytes) -> Extracted:
    raw = _decode(data)
    raw = re.sub(r"(?is)<(script|style|noscript)[^>]*>.*?</\1>", "", raw)
    raw = re.sub(r"(?i)<h([1-6])[^>]*>", lambda m: "\n" + "#" * int(m.group(1)) + " ", raw)
    raw = re.sub(r"(?i)</(p|div|h[1-6]|li|tr|br)\s*>|<br\s*/?>", "\n", raw)
    text = html.unescape(re.sub(r"<[^>]+>", "", raw))
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n\s*\n+", "\n\n", text).strip()
    return Extracted(split_markdown_sections(text))


def extract_csv(data: bytes) -> Extracted:
    text = _decode(data)
    rows = list(csv.reader(io.StringIO(text)))
    if not rows:
        raise ExtractionError("The CSV file is empty.")
    header, body = rows[0], rows[1:]
    lines = []
    for row in body:
        pairs = [f"{h}: {v}" for h, v in zip(header, row) if v]
        if pairs:
            lines.append("; ".join(pairs))
    sections = [Section("\n".join(lines[i : i + 40])) for i in range(0, len(lines), 40)]
    return Extracted(sections or [Section(", ".join(header))], metadata={"columns": header, "rows": len(body)})


def extract(filename: str, data: bytes) -> Extracted:
    ext = "." + filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    if ext == ".pdf":
        return extract_pdf(data)
    if ext == ".docx":
        return extract_docx(data)
    if ext in (".html", ".htm"):
        return extract_html(data)
    if ext == ".csv":
        return extract_csv(data)
    if ext == ".json":
        try:
            pretty = json.dumps(json.loads(_decode(data)), indent=2)
        except json.JSONDecodeError as exc:
            raise ExtractionError("Invalid JSON file.") from exc
        return Extracted([Section(pretty)])
    if ext in (".txt", ".md", ".markdown"):
        text = _decode(data).strip()
        if not text:
            raise ExtractionError("The file is empty.")
        return Extracted(split_markdown_sections(text))
    raise ExtractionError(f"Unsupported file type: {ext or 'unknown'}")
