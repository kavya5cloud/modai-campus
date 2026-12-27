"""PDF output. Everything is laid out here on the server; nothing is fetched or sent anywhere.

Content arrives as Markdown (documents, answers) or as HTML built by this app (invoices). Raw HTML in
Markdown is escaped and images are replaced by their description, so a document can't pull in files.
"""

import io
import re
import threading
from html import escape

from markdown_it import MarkdownIt

# PyMuPDF is not thread-safe, and requests run in a thread pool.
LOCK = threading.RLock()
MAX_PAGES = 400
MARGIN = 56

BASE_CSS = """
body { font-family: sans-serif; font-size: 10.5pt; line-height: 1.5; color: #1c1c1c; }
h1 { font-size: 24pt; line-height: 1.15; margin: 0 0 4pt; }
h2 { font-size: 15pt; line-height: 1.25; margin: 18pt 0 4pt; }
h3 { font-size: 12pt; line-height: 1.3; margin: 14pt 0 2pt; }
h4, h5, h6 { font-size: 10.5pt; margin: 12pt 0 2pt; }
p { margin: 0 0 7pt; }
ul, ol { margin: 0 0 7pt; padding-left: 18pt; }
li p { margin: 0; }
a { color: #2f4f9e; }
ul ul { list-style-type: disc; }
blockquote { margin: 8pt 0; padding-left: 12pt; border-left: 2pt solid #b9b8b4; color: #555; }
code { font-family: monospace; font-size: 9.5pt; }
pre { font-family: monospace; font-size: 9pt; line-height: 1.4; background-color: #f2f1ed; padding: 8pt; margin: 6pt 0 10pt; }
table { width: 100%; border-collapse: collapse; margin: 8pt 0 12pt; }
th { text-align: left; font-size: 9pt; border-bottom: 1pt solid #888; padding: 4pt 5pt; }
td { vertical-align: top; border-bottom: 0.5pt solid #ccc; padding: 5pt; }
hr { border: 0; border-top: 0.5pt solid #aaa; margin: 12pt 0; }
.meta { color: #777; font-size: 9pt; margin-bottom: 16pt; }
"""


class PDFError(Exception):
    pass


def _image_as_text(tokens, idx, options, env) -> str:  # noqa: ARG001
    return f"[{escape(tokens[idx].content or 'image')}]"


_md = MarkdownIt("commonmark", {"html": False, "breaks": False}).enable(["table", "strikethrough"])
_md.renderer.rules["image"] = _image_as_text


def markdown_html(md: str) -> str:
    md = re.sub(r"(?m)^(\s*[-*+]\s+)\[ \]\s", r"\1☐ ", md)
    md = re.sub(r"(?m)^(\s*[-*+]\s+)\[[xX]\]\s", r"\1☑ ", md)
    return _md.render(md)


def render(html: str, *, title: str, css: str = "", pictures: dict[str, bytes] | None = None) -> bytes:
    """Lay HTML out on A4 pages, numbered when there is more than one. Only the pictures given here can appear."""
    import pymupdf  # slow to load, so only when a PDF is made

    page = pymupdf.paper_rect("a4")
    area = page + (MARGIN, MARGIN, -MARGIN, -MARGIN)
    with LOCK:
        try:
            out = io.BytesIO()
            writer = pymupdf.DocumentWriter(out)
            files = pymupdf.Archive() if pictures else None
            for name, data in (pictures or {}).items():
                files.add(data, name)
            story = pymupdf.Story(html, user_css=BASE_CSS + css, archive=files)
            more, pages = 1, 0
            while more:
                pages += 1
                if pages > MAX_PAGES:
                    raise PDFError(f"This is too long for one PDF (over {MAX_PAGES} pages).")
                device = writer.begin_page(page)
                more, _ = story.place(area)
                story.draw(device)
                writer.end_page()
            writer.close()
            with pymupdf.open("pdf", out.getvalue()) as doc:
                if pages > 1:
                    for i, p in enumerate(doc, 1):
                        p.insert_text((page.width - MARGIN - 28, page.height - 30), f"{i} / {pages}", fontsize=8, color=(0.5, 0.5, 0.5))
                doc.set_metadata({"title": title[:300], "producer": "modAI", "creator": "modAI"})
                doc.subset_fonts()
                return doc.tobytes(garbage=4, deflate=True)
        except PDFError:
            raise
        except Exception as exc:  # noqa: BLE001 - PyMuPDF raises various types
            raise PDFError("This content could not be laid out as a PDF.") from exc


def from_markdown(title: str, md: str, meta: str = "") -> bytes:
    head = f"<h1>{escape(title)}</h1>" + (f'<p class="meta">{escape(meta)}</p>' if meta else "")
    return render(head + markdown_html(md), title=title)


def first_page_png(data: bytes, dpi: int = 110) -> bytes:
    import pymupdf

    with LOCK, pymupdf.open("pdf", data) as doc:
        return doc[0].get_pixmap(dpi=dpi).tobytes("png")


def filename(title: str) -> str:
    """An ASCII name that is safe inside a Content-Disposition header."""
    name = re.sub(r"[^A-Za-z0-9._-]+", "-", title).strip("-.")[:80]
    return f"{name or 'document'}.pdf"


def headers(title: str) -> dict[str, str]:
    return {"Content-Disposition": f'attachment; filename="{filename(title)}"', "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store"}
