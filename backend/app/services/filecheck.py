"""Upload validation by content, not by name: the bytes must really be the type the extension claims.

Blocks renamed executables and archives, and malformed office files, before anything is stored.
Optional antivirus: with CLAMAV_HOST set, every upload is streamed to clamd (INSTREAM) and rejected
on a hit or, if the scanner is unreachable, refused rather than stored unscanned.
"""

import io
import socket
import struct
import zipfile

from app.core.config import get_settings
from app.core.errors import AppError

EXECUTABLE_MAGIC = (b"MZ", b"\x7fELF", b"\xcf\xfa\xed\xfe", b"\xca\xfe\xba\xbe", b"\xfe\xed\xfa")
TEXT_TYPES = {".txt", ".md", ".markdown", ".csv", ".json", ".html", ".htm"}
MAX_ZIP_RATIO = 100  # decompressed / compressed: higher looks like a zip bomb


def _reject(name: str, why: str) -> None:
    raise AppError(f"{name}: {why}", code="invalid_file", status_code=415)


def validate(name: str, ext: str, data: bytes) -> None:
    head = data[:8]
    if any(head.startswith(m) for m in EXECUTABLE_MAGIC):
        _reject(name, "executable files are not accepted.")
    if ext == ".pdf":
        if b"%PDF-" not in data[:1024]:
            _reject(name, "this is not a valid PDF.")
    elif ext == ".docx":
        if not head.startswith(b"PK\x03\x04"):
            _reject(name, "this is not a valid Word document.")
        try:
            with zipfile.ZipFile(io.BytesIO(data)) as z:
                names = set(z.namelist())
                total = sum(i.file_size for i in z.infolist())
        except zipfile.BadZipFile:
            _reject(name, "this Word document is damaged.")
        if "[Content_Types].xml" not in names or not any(n.startswith("word/") for n in names):
            _reject(name, "this is not a Word document.")
        if any(n.lower().startswith("word/vbaproject") for n in names):
            _reject(name, "documents with macros are not accepted.")
        if total > MAX_ZIP_RATIO * max(len(data), 1):
            _reject(name, "the document expands to an unreasonable size.")
    elif ext in TEXT_TYPES:
        sample = data[:65536]
        if b"\x00" in sample:
            _reject(name, "this does not look like a text file.")
        try:
            sample.decode("utf-8")
        except UnicodeDecodeError as exc:
            if exc.start < len(sample) - 4:  # a multi-byte char cut at the sample edge is fine
                try:
                    sample.decode("cp1252")
                except UnicodeDecodeError:
                    _reject(name, "this text file uses an unsupported encoding.")
    scan(name, data)


def scan(name: str, data: bytes) -> None:
    s = get_settings()
    if not s.clamav_host:
        return
    try:
        with socket.create_connection((s.clamav_host, s.clamav_port), timeout=30) as sock:
            sock.sendall(b"zINSTREAM\0")
            for i in range(0, len(data), 65536):
                chunk = data[i : i + 65536]
                sock.sendall(struct.pack("!L", len(chunk)) + chunk)
            sock.sendall(struct.pack("!L", 0))
            reply = sock.recv(4096).decode(errors="replace").strip("\0\n ")
    except OSError:
        raise AppError("The virus scanner is unavailable, so the upload was refused. Try again shortly.", code="scanner_unavailable", status_code=503)
    if reply.endswith("FOUND"):
        _reject(name, "the virus scanner flagged this file.")
    if not reply.endswith("OK"):
        raise AppError("The virus scanner could not check this file.", code="scan_error", status_code=503)
