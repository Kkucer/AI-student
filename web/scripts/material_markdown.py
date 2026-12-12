"""Convert one local learning document to Markdown."""

import json
import re
import sys
from pathlib import Path
from zipfile import ZipFile

from markitdown import MarkItDown

OFFICE_PARTS = {".docx": "word/document.xml", ".pptx": "ppt/presentation.xml", ".xlsx": "xl/workbook.xml"}


def check_document(path):
    if path.suffix in OFFICE_PARTS:
        with ZipFile(path) as archive:
            files = archive.infolist()
            if len(files) > 5000 or sum(part.file_size for part in files) > 128 * 1024 * 1024:
                raise ValueError("Office document expands beyond the import limit")
            archive.getinfo(OFFICE_PARTS[path.suffix])
    elif path.suffix in (".pdf", ".xls"):
        with path.open("rb") as file:
            header = file.read(1024)
        if path.suffix == ".pdf" and b"%PDF-" not in header:
            raise ValueError("Invalid PDF")
        if path.suffix == ".xls" and not header.startswith(bytes.fromhex("D0CF11E0A1B11AE1")):
            raise ValueError("Invalid XLS")


def main():
    path = Path(sys.argv[1])
    limit = int(sys.argv[2])
    check_document(path)
    converter = MarkItDown(enable_plugins=False)
    markdown = converter.convert_local(str(path)).markdown
    text = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", " ", markdown or "").strip()
    if len(sys.argv) > 3:
        Path(sys.argv[3]).write_text(text, encoding="utf-8")
    else:
        print(json.dumps({"text": text[:limit], "truncated": len(text) > limit}, ensure_ascii=False))


if __name__ == "__main__":
    main()
