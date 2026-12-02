"""Extract one page as editable source evidence with a local Docling pipeline."""

import json
import os
import sys
from pathlib import Path

from docling.datamodel.base_models import ConversionStatus, InputFormat
from docling.datamodel.pipeline_options import PdfPipelineOptions, RapidOcrOptions
from docling.document_converter import DocumentConverter, PdfFormatOption
from docling_core.types.doc import DocItemLabel
from docling_core.types.doc.common.constants import DOCUMENT_TOKENS_EXPORT_LABELS
from PIL import Image


def main():
    source, result_path, page, force_ocr = sys.argv[1:]
    page = int(page)
    document_path = Path(source)
    if document_path.suffix == ".png":
        with Image.open(document_path) as slide:
            document_path = document_path.with_suffix(".pdf")
            with slide.convert("RGB") as pixels:
                pixels.save(document_path, "PDF", resolution=144, quality=95)
    options = PdfPipelineOptions(
        do_ocr=True,
        do_formula_enrichment=True,
        do_table_structure=False,
        enable_remote_services=False,
        document_timeout=85,
        ocr_options=RapidOcrOptions(lang=["ch"], force_full_page_ocr=force_ocr == "1"),
    )
    artifacts = os.environ.get("DOCLING_ARTIFACTS_PATH")
    local_artifacts = Path(sys.prefix) / "models"
    if artifacts:
        options.artifacts_path = Path(artifacts)
    elif local_artifacts.is_dir():
        options.artifacts_path = local_artifacts
    converter = DocumentConverter(
        allowed_formats=[InputFormat.PDF],
        format_options={InputFormat.PDF: PdfFormatOption(pipeline_options=options)},
    )
    result = converter.convert(
        document_path, page_range=(page, page), max_num_pages=80, max_file_size=16 * 1024 * 1024,
    )
    if result.status not in (ConversionStatus.SUCCESS, ConversionStatus.PARTIAL_SUCCESS):
        raise ValueError("PDF page could not be processed")
    document = result.document
    if page not in document.pages:
        raise ValueError("Requested page was not processed")

    text = document.export_to_text(page_no=page, traverse_pictures=True,
                                   labels=DOCUMENT_TOKENS_EXPORT_LABELS - {DocItemLabel.FORMULA}).strip()[:6000]
    formulas = {}
    for item, _ in document.iterate_items(page_no=page, traverse_pictures=True):
        if item.label == DocItemLabel.FORMULA:
            value = item.text.strip()
            if 0 < len(value) <= 1000:
                formulas[value] = None
        if len(formulas) >= 24:
            break
    Path(result_path).write_text(json.dumps(
        {"page": page, "text": text, "formulas": list(formulas)}, ensure_ascii=False,
    ), encoding="utf-8")


if __name__ == "__main__":
    main()
