"""PDF processing toolkit.

Almost every operation is implemented with PyMuPDF (fitz) so the suite works
with no external binaries.  A few tools can optionally use system tools when
present for higher quality:

* ``gs``        (Ghostscript) -> stronger compression / PDF/A
* ``soffice``   (LibreOffice) -> Office documents -> PDF
* ``tesseract`` (pytesseract) -> OCR text layer

When those are missing the suite falls back to a pure-Python implementation or
raises a clear, user-facing error.
"""

import io
import re
import os
import base64
import shutil
import zipfile
import subprocess
from difflib import SequenceMatcher

import fitz  # PyMuPDF


# --------------------------------------------------------------------------- #
# Helpers
# --------------------------------------------------------------------------- #
class ToolError(Exception):
    """Raised when an operation cannot be completed (mapped to HTTP 400)."""


def _page_count(path: str) -> int:
    doc = fitz.open(path)
    n = len(doc)
    doc.close()
    return n


def _parse_page_ranges(expr: str, max_pages: int) -> list[int]:
    """Parse an expression like "1-3,5,8-10" into a sorted, 1-based page list."""
    if not expr or not expr.strip():
        return list(range(1, max_pages + 1))
    pages: list[int] = []
    for chunk in expr.replace(" ", "").split(","):
        if not chunk:
            continue
        if "-" in chunk:
            a, b = chunk.split("-", 1)
            start = int(a) if a else 1
            end = int(b) if b else max_pages
            if start > end:
                start, end = end, start
            pages.extend(range(start, end + 1))
        else:
            pages.append(int(chunk))
    seen = set()
    result = []
    for p in pages:
        if 1 <= p <= max_pages and p not in seen:
            seen.add(p)
            result.append(p)
    return result


# --------------------------------------------------------------------------- #
# Organise: rotate / merge / split / remove / reorder
# --------------------------------------------------------------------------- #
def rotate_pdf(input_path: str, output_path: str, angle: int, pages_expr: str = ""):
    doc = fitz.open(input_path)
    targets = set(_parse_page_ranges(pages_expr, len(doc)))
    for i, page in enumerate(doc, start=1):
        if i in targets:
            page.set_rotation((page.rotation + angle) % 360)
    doc.save(output_path)
    pages = len(doc)
    doc.close()
    return {"pages": pages}


def merge_pdfs(input_paths: list[str], output_path: str):
    doc = fitz.open()
    for path in input_paths:
        src = fitz.open(path)
        doc.insert_pdf(src)
        src.close()
    doc.save(output_path, garbage=4, deflate=True)
    pages = len(doc)
    doc.close()
    return {"pages": pages}


def split_pdf(input_path: str, output_path: str, start_page: int, end_page: int):
    src = fitz.open(input_path)
    if start_page < 1:
        start_page = 1
    if end_page > len(src) or end_page < 1:
        end_page = len(src)
    doc = fitz.open()
    doc.insert_pdf(src, from_page=start_page - 1, to_page=end_page - 1)
    doc.save(output_path)
    pages = len(doc)
    doc.close()
    src.close()
    return {"pages": pages}


def remove_pages(input_path: str, output_path: str, pages_expr: str):
    doc = fitz.open(input_path)
    to_remove = _parse_page_ranges(pages_expr, len(doc))
    if not to_remove:
        raise ToolError("Nessuna pagina valida da rimuovere.")
    if len(to_remove) >= len(doc):
        raise ToolError("Non puoi rimuovere tutte le pagine del documento.")
    # delete_pages expects 0-based indices
    doc.delete_pages([p - 1 for p in to_remove])
    doc.save(output_path)
    pages = len(doc)
    doc.close()
    return {"pages": pages}


def organize_pdf(input_path: str, output_path: str, order: list[int]):
    """Reorder/keep pages. ``order`` is a 1-based list of page numbers."""
    src = fitz.open(input_path)
    if not order:
        raise ToolError("Ordine pagine non specificato.")
    doc = fitz.open()
    for p in order:
        if 1 <= p <= len(src):
            doc.insert_pdf(src, from_page=p - 1, to_page=p - 1)
    doc.save(output_path)
    pages = len(doc)
    doc.close()
    src.close()
    return {"pages": pages}


# --------------------------------------------------------------------------- #
# Optimise: compress / repair
# --------------------------------------------------------------------------- #
def compress_pdf(input_path: str, output_path: str, level: str):
    """Compress a PDF.

    Uses Ghostscript when available (best results), otherwise a pure PyMuPDF
    path that recompresses images and cleans the document.
    """
    gs = shutil.which("gs") or shutil.which("gswin64c")
    if gs:
        pdfsettings = {"Bassa": "/printer", "Media": "/ebook", "Alta": "/screen"}.get(
            level, "/ebook"
        )
        cmd = [
            gs, "-sDEVICE=pdfwrite", "-dCompatibilityLevel=1.4",
            f"-dPDFSETTINGS={pdfsettings}",
            "-dNOPAUSE", "-dQUIET", "-dBATCH",
            f"-sOutputFile={output_path}", input_path,
        ]
        subprocess.run(cmd, check=True)
    else:
        _compress_pymupdf(input_path, output_path, level)

    result = {"pages": _page_count(output_path)}
    try:
        result["original_size"] = os.path.getsize(input_path)
        result["compressed_size"] = os.path.getsize(output_path)
    except OSError:
        pass
    return result


def _compress_pymupdf(input_path: str, output_path: str, level: str):
    target_dpi = {"Bassa": 150, "Media": 110, "Alta": 72}.get(level, 110)
    quality = {"Bassa": 75, "Media": 55, "Alta": 40}.get(level, 55)
    doc = fitz.open(input_path)
    # Recompress images where the API supports it (PyMuPDF >= 1.24).
    if hasattr(doc, "rewrite_images"):
        try:
            doc.rewrite_images(
                dpi_threshold=target_dpi + 20,
                dpi_target=target_dpi,
                quality=quality,
                lossy=True,
            )
        except Exception:
            pass
    doc.save(
        output_path,
        garbage=4,
        deflate=True,
        deflate_images=True,
        deflate_fonts=True,
        clean=True,
    )
    doc.close()


def repair_pdf(input_path: str, output_path: str):
    """Re-write a (possibly damaged) PDF, rebuilding the xref table."""
    try:
        doc = fitz.open(input_path)
        doc.save(output_path, garbage=4, deflate=True, clean=True)
        pages = len(doc)
        doc.close()
        return {"pages": pages}
    except Exception as exc:  # pragma: no cover - depends on broken input
        raise ToolError(f"Impossibile riparare il file: {exc}")


# --------------------------------------------------------------------------- #
# Edit: watermark / page numbers / crop / sign / redact
# --------------------------------------------------------------------------- #
def watermark_pdf(
    input_path: str,
    output_path: str,
    text: str,
    opacity: float = 0.3,
    rotate: int = 45,
    color: tuple = (0.6, 0.6, 0.6),
    fontsize: int = 48,
):
    doc = fitz.open(input_path)
    for page in doc:
        rect = page.rect
        # Place a tiled diagonal watermark roughly in the centre.
        page.insert_textbox(
            rect,
            text,
            fontsize=fontsize,
            color=color,
            rotate=rotate if rotate in (0, 90, 180, 270) else 0,
            align=fitz.TEXT_ALIGN_CENTER,
            fill_opacity=opacity,
            overlay=True,
        )
        if rotate not in (0, 90, 180, 270):
            # Free rotation via a temporary shape morph for nicer diagonal text.
            _diagonal_watermark(page, text, opacity, rotate, color, fontsize)
    doc.save(output_path)
    pages = len(doc)
    doc.close()
    return {"pages": pages}


def _diagonal_watermark(page, text, opacity, rotate, color, fontsize):
    rect = page.rect
    pivot = fitz.Point(rect.width / 2, rect.height / 2)
    matrix = fitz.Matrix(1, 1).prerotate(rotate)
    morph = (pivot, matrix)
    tw = fitz.TextWriter(page.rect, color=color)
    point = fitz.Point(rect.width * 0.15, rect.height / 2)
    tw.append(point, text, fontsize=fontsize)
    tw.write_text(page, opacity=opacity, morph=morph, overlay=True)


def add_page_numbers(
    input_path: str,
    output_path: str,
    position: str = "bottom-center",
    start_at: int = 1,
    fmt: str = "{n}",
    fontsize: int = 11,
):
    doc = fitz.open(input_path)
    total = len(doc)
    for idx, page in enumerate(doc):
        n = start_at + idx
        label = fmt.replace("{n}", str(n)).replace("{total}", str(total))
        rect = page.rect
        margin = 28
        if "top" in position:
            y = margin
        else:
            y = rect.height - margin
        if "left" in position:
            x = margin
            align = fitz.TEXT_ALIGN_LEFT
        elif "right" in position:
            x = rect.width - margin
            align = fitz.TEXT_ALIGN_RIGHT
        else:
            x = rect.width / 2
            align = fitz.TEXT_ALIGN_CENTER
        box = fitz.Rect(margin, y - fontsize, rect.width - margin, y + fontsize)
        page.insert_textbox(
            box, label, fontsize=fontsize, align=align, color=(0, 0, 0)
        )
    doc.save(output_path)
    doc.close()
    return {"pages": total}


def crop_pdf(input_path: str, output_path: str, rect: dict, pages_expr: str = ""):
    """Crop pages to the given rectangle (PDF point coordinates, top-left origin).

    ``rect`` = {"x0","y0","x1","y1"}.
    """
    doc = fitz.open(input_path)
    targets = set(_parse_page_ranges(pages_expr, len(doc)))
    for i, page in enumerate(doc, start=1):
        if i not in targets:
            continue
        page_rect = page.rect
        r = fitz.Rect(
            max(rect["x0"], page_rect.x0),
            max(rect["y0"], page_rect.y0),
            min(rect["x1"], page_rect.x1),
            min(rect["y1"], page_rect.y1),
        )
        if r.is_empty or r.is_infinite:
            continue
        page.set_cropbox(r)
    doc.save(output_path)
    pages = len(doc)
    doc.close()
    return {"pages": pages}


def redact_pdf(input_path: str, output_path: str, rects: list[dict]):
    """Permanently black-out regions.

    Each rect: {"page": 1-based, "x0","y0","x1","y1"} in PDF point coordinates.
    """
    doc = fitz.open(input_path)
    by_page: dict[int, list[dict]] = {}
    for rect in rects:
        by_page.setdefault(int(rect["page"]), []).append(rect)
    for page_num, page_rects in by_page.items():
        if page_num < 1 or page_num > len(doc):
            continue
        page = doc[page_num - 1]
        for rect in page_rects:
            r = fitz.Rect(rect["x0"], rect["y0"], rect["x1"], rect["y1"])
            page.add_redact_annot(r, fill=(0, 0, 0))
        page.apply_redactions()
    doc.save(output_path, garbage=4, deflate=True)
    pages = len(doc)
    doc.close()
    return {"pages": pages}


# --------------------------------------------------------------------------- #
# Bulk redaction: one template of zones applied to many pages
# --------------------------------------------------------------------------- #
def _complement_rects(page_rect: "fitz.Rect", keep: list["fitz.Rect"]) -> list["fitz.Rect"]:
    """Return rectangles covering ``page_rect`` minus the union of ``keep``.

    Grid decomposition on every kept-zone edge: each grid cell is either fully
    inside a kept zone or fully outside all of them.  Outside cells are merged
    horizontally per row to keep the number of redaction annotations small.
    """
    xs = sorted({page_rect.x0, page_rect.x1, *[v for r in keep for v in (r.x0, r.x1)]})
    ys = sorted({page_rect.y0, page_rect.y1, *[v for r in keep for v in (r.y0, r.y1)]})
    out: list[fitz.Rect] = []
    for j in range(len(ys) - 1):
        y0, y1 = ys[j], ys[j + 1]
        if y1 - y0 <= 0:
            continue
        run_start = None
        for i in range(len(xs) - 1):
            x0, x1 = xs[i], xs[i + 1]
            cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
            inside = any(r.x0 <= cx <= r.x1 and r.y0 <= cy <= r.y1 for r in keep)
            if not inside and run_start is None:
                run_start = x0
            if inside and run_start is not None:
                out.append(fitz.Rect(run_start, y0, x0, y1))
                run_start = None
        if run_start is not None:
            out.append(fitz.Rect(run_start, y0, xs[-1], y1))
    return out


_AMOUNT_THOUSANDS = re.compile(r"(?<![\d.,])\d{1,3}(?:\.\d{3})+,\d{2,5}(?![\d])")
_DECIMAL = re.compile(r"(?<![\d.,])\d+,\d{2,5}(?![\d])")
_CURRENCY = re.compile(r"(€|\bEUR\b|\bEuro\b)", re.IGNORECASE)
_IBAN = re.compile(r"\bIT\s?\d{2}\s?[A-Z]\s?(?:[0-9A-Z]\s?){22}", re.IGNORECASE)


def _verify_page(page: "fitz.Page", max_plain: float, keywords: list[str]) -> list[dict]:
    """Look for anything that still looks like money on a redacted page."""
    issues: list[dict] = []
    text = page.get_text()
    if not text.strip():
        if page.get_images():
            issues.append({"type": "scansione",
                           "detail": "Pagina senza testo (immagine): controllala visivamente."})
        return issues
    for m in _AMOUNT_THOUSANDS.finditer(text):
        issues.append({"type": "importo", "detail": m.group(0)})
    for m in _DECIMAL.finditer(text):
        try:
            value = float(m.group(0).replace(",", "."))
        except ValueError:
            continue
        if value > max_plain:
            issues.append({"type": "importo", "detail": m.group(0)})
    for m in _CURRENCY.finditer(text):
        issues.append({"type": "valuta", "detail": m.group(0)})
    for m in _IBAN.finditer(text):
        issues.append({"type": "iban", "detail": m.group(0)[:6] + "…"})
    low = text.lower()
    for kw in keywords:
        if kw and kw.lower() in low:
            issues.append({"type": "parola", "detail": kw})
    # de-duplicate while keeping order
    seen, unique = set(), []
    for it in issues:
        key = (it["type"], it["detail"])
        if key not in seen:
            seen.add(key)
            unique.append(it)
    return unique


def bulk_redact_pdf(
    input_path: str,
    output_path: str,
    passes: list[dict],
    fill: str = "black",
    verify: bool = True,
    max_plain: float = 300.0,
    keywords: list[str] | None = None,
):
    """Apply one or more "blocks" of zones, each to its own set of pages.

    Each pass: ``{"zones": [...], "mode": "keep"|"hide", "pages": "1-3,5"}``
    (empty ``pages`` = every page).  Zones are fractions (0..1) of the *visible*
    page, as drawn on screen: ``{"x0","y0","x1","y1"}``.  ``hide`` blacks out
    the zones, ``keep`` blacks out everything except them.  When several passes
    hit the same page their effects add up (the union of what each removes).
    The removal is real: text, images and vector graphics are deleted.
    """
    if not passes:
        raise ToolError("Aggiungi almeno un blocco di zone.")
    color = (1, 1, 1) if fill == "white" else (0, 0, 0)

    doc = fitz.open(input_path)
    if doc.needs_pass:
        doc.close()
        raise ToolError("Il PDF è protetto da password: sbloccalo prima.")

    def clamp(v) -> float:
        return min(1.0, max(0.0, float(v)))

    # page number -> list of (mode, normalised zones)
    per_page: dict[int, list[tuple[str, list[tuple[float, float, float, float]]]]] = {}
    for i, ps in enumerate(passes, start=1):
        mode = ps.get("mode", "keep")
        if mode not in ("hide", "keep"):
            doc.close()
            raise ToolError(f"Blocco {i}: modalità non valida.")
        norm = []
        for z in ps.get("zones") or []:
            x0, x1 = sorted((clamp(z["x0"]), clamp(z["x1"])))
            y0, y1 = sorted((clamp(z["y0"]), clamp(z["y1"])))
            if x1 - x0 > 0 and y1 - y0 > 0:
                norm.append((x0, y0, x1, y1))
        if not norm:
            doc.close()
            raise ToolError(f"Blocco {i}: nessuna zona valida.")
        try:
            pages = _parse_page_ranges(str(ps.get("pages") or ""), len(doc))
        except ValueError:
            doc.close()
            raise ToolError(f"Blocco {i}: intervallo di pagine non valido.")
        if not pages:
            doc.close()
            raise ToolError(f"Blocco {i}: nessuna pagina valida.")
        for pno in pages:
            per_page.setdefault(pno, []).append((mode, norm))

    # Turn annotations / form fields into page content, so they are redacted too.
    try:
        doc.bake()
    except Exception:  # noqa: BLE001
        pass

    for pno, items in per_page.items():
        page = doc[pno - 1]
        vis = page.rect  # visible (rotated) page size
        derot = page.derotation_matrix
        for mode, norm in items:
            rects = [fitz.Rect(vis.x0 + x0 * vis.width, vis.y0 + y0 * vis.height,
                               vis.x0 + x1 * vis.width, vis.y0 + y1 * vis.height)
                     for x0, y0, x1, y1 in norm]
            if mode == "keep":
                rects = _complement_rects(vis, rects)
            for r in rects:
                ur = (r * derot).normalize()
                if not ur.is_empty:
                    page.add_redact_annot(ur, fill=color)
        page.apply_redactions(images=fitz.PDF_REDACT_IMAGE_PIXELS)

    # Strip metadata, attachments, scripts, thumbnails that could leak data.
    doc.scrub(hidden_text=False, redactions=False, remove_links=False)
    doc.save(output_path, garbage=4, deflate=True)
    total = len(doc)
    doc.close()

    targets = sorted(per_page)
    report = None
    if verify:
        check = fitz.open(output_path)
        kws = [k.strip() for k in (keywords or []) if k.strip()]
        flagged = []
        for pno in targets:
            issues = _verify_page(check[pno - 1], max_plain, kws)
            if issues:
                flagged.append({"page": pno, "issues": issues[:12]})
        check.close()
        report = {"checked": len(targets), "flagged": flagged}

    return {"pages": total, "redacted_pages": len(targets), "report": report}


def sign_pdf(
    input_path: str,
    output_path: str,
    sign_image_path: str,
    page_num: int,
    x: float,
    y: float,
    w: float,
    h: float,
):
    doc = fitz.open(input_path)
    if page_num < 1 or page_num > len(doc):
        raise ToolError("Numero di pagina non valido per la firma.")
    page = doc[page_num - 1]
    r = fitz.Rect(x, y, x + w, y + h)
    page.insert_image(r, filename=sign_image_path, keep_proportion=True)
    doc.save(output_path)
    pages = len(doc)
    doc.close()
    return {"pages": pages}


# --------------------------------------------------------------------------- #
# Security: protect / unlock
# --------------------------------------------------------------------------- #
def protect_pdf(input_path: str, output_path: str, password: str):
    if not password:
        raise ToolError("La password non puo' essere vuota.")
    doc = fitz.open(input_path)
    perm = int(
        fitz.PDF_PERM_ACCESSIBILITY
        | fitz.PDF_PERM_PRINT
        | fitz.PDF_PERM_COPY
        | fitz.PDF_PERM_ANNOTATE
    )
    doc.save(
        output_path,
        encryption=fitz.PDF_ENCRYPT_AES_256,
        owner_pw=password,
        user_pw=password,
        permissions=perm,
    )
    pages = len(doc)
    doc.close()
    return {"pages": pages}


def unlock_pdf(input_path: str, output_path: str, password: str):
    doc = fitz.open(input_path)
    if doc.needs_pass:
        if not doc.authenticate(password):
            doc.close()
            raise ToolError("Password errata: impossibile sbloccare il PDF.")
    doc.save(output_path, encryption=fitz.PDF_ENCRYPT_NONE)
    pages = len(doc)
    doc.close()
    return {"pages": pages}


# --------------------------------------------------------------------------- #
# Convert TO pdf: images / Office
# --------------------------------------------------------------------------- #
def images_to_pdf(input_paths: list[str], output_path: str):
    """Combine one or more images into a single PDF (one image per page)."""
    doc = fitz.open()
    for path in input_paths:
        img = fitz.open(path)
        rect = img[0].rect
        pdf_bytes = img.convert_to_pdf()
        img.close()
        img_pdf = fitz.open("pdf", pdf_bytes)
        page = doc.new_page(width=rect.width, height=rect.height)
        page.show_pdf_page(page.rect, img_pdf, 0)
        img_pdf.close()
    if len(doc) == 0:
        raise ToolError("Nessuna immagine valida fornita.")
    doc.save(output_path)
    pages = len(doc)
    doc.close()
    return {"pages": pages}


def office_to_pdf(input_path: str, output_path: str):
    soffice = shutil.which("soffice") or shutil.which("libreoffice")
    if not soffice:
        raise ToolError(
            "Conversione Office non disponibile: LibreOffice non e' installato "
            "sul server. Disponibile nell'immagine Docker."
        )
    outdir = os.path.dirname(output_path)
    cmd = [soffice, "--headless", "--convert-to", "pdf", "--outdir", outdir, input_path]
    subprocess.run(cmd, check=True)
    base = os.path.splitext(os.path.basename(input_path))[0]
    produced = os.path.join(outdir, f"{base}.pdf")
    if produced != output_path:
        shutil.move(produced, output_path)
    return {"pages": _page_count(output_path)}


# --------------------------------------------------------------------------- #
# Convert FROM pdf: jpg / word / excel / powerpoint / pdf-a
# --------------------------------------------------------------------------- #
def pdf_to_jpg(input_path: str, output_zip_path: str, dpi: int = 150):
    doc = fitz.open(input_path)
    base = os.path.splitext(os.path.basename(input_path))[0]
    with zipfile.ZipFile(output_zip_path, "w", zipfile.ZIP_DEFLATED) as zf:
        for i, page in enumerate(doc, start=1):
            pix = page.get_pixmap(dpi=dpi)
            zf.writestr(f"{base}_pag_{i:03d}.jpg", pix.tobytes("jpg"))
    pages = len(doc)
    doc.close()
    return {"pages": pages}


def pdf_to_word(input_path: str, output_path: str):
    """PDF -> .docx.  Uses pdf2docx (layout-preserving) when available, else a
    plain-text extraction fallback via python-docx."""
    try:
        from pdf2docx import Converter

        cv = Converter(input_path)
        cv.convert(output_path)
        cv.close()
        return {"pages": _page_count(input_path)}
    except ImportError:
        return _pdf_to_word_textonly(input_path, output_path)


def _pdf_to_word_textonly(input_path: str, output_path: str):
    try:
        from docx import Document
    except ImportError:
        raise ToolError(
            "Conversione PDF->Word non disponibile: installa 'pdf2docx' o "
            "'python-docx' sul server."
        )
    doc = fitz.open(input_path)
    out = Document()
    for i, page in enumerate(doc):
        if i > 0:
            out.add_page_break()
        text = page.get_text("text")
        for line in text.splitlines():
            out.add_paragraph(line)
    pages = len(doc)
    doc.close()
    out.save(output_path)
    return {"pages": pages}


def pdf_to_powerpoint(input_path: str, output_path: str, dpi: int = 150):
    try:
        from pptx import Presentation
        from pptx.util import Emu
    except ImportError:
        raise ToolError(
            "Conversione PDF->PowerPoint non disponibile: installa 'python-pptx' "
            "sul server."
        )
    doc = fitz.open(input_path)
    prs = Presentation()
    blank = prs.slide_layouts[6]
    emu_per_pt = 12700  # 1 point = 12700 EMU
    for page in doc:
        rect = page.rect
        prs.slide_width = Emu(int(rect.width * emu_per_pt))
        prs.slide_height = Emu(int(rect.height * emu_per_pt))
        pix = page.get_pixmap(dpi=dpi)
        img_stream = io.BytesIO(pix.tobytes("png"))
        slide = prs.slides.add_slide(blank)
        slide.shapes.add_picture(
            img_stream, 0, 0, width=prs.slide_width, height=prs.slide_height
        )
    pages = len(doc)
    doc.close()
    prs.save(output_path)
    return {"pages": pages}


def pdf_to_excel(input_path: str, output_path: str):
    try:
        from openpyxl import Workbook
    except ImportError:
        raise ToolError(
            "Conversione PDF->Excel non disponibile: installa 'openpyxl' sul server."
        )
    doc = fitz.open(input_path)
    wb = Workbook()
    wb.remove(wb.active)
    for i, page in enumerate(doc, start=1):
        ws = wb.create_sheet(title=f"Pagina {i}"[:31])
        wrote_table = False
        finder = getattr(page, "find_tables", None)
        if finder:
            try:
                tables = finder()
                for table in tables.tables:
                    for row in table.extract():
                        ws.append([("" if c is None else c) for c in row])
                    ws.append([])
                    wrote_table = True
            except Exception:
                wrote_table = False
        if not wrote_table:
            for line in page.get_text("text").splitlines():
                ws.append([line])
    if not wb.sheetnames:
        wb.create_sheet(title="Pagina 1")
    pages = len(doc)
    doc.close()
    wb.save(output_path)
    return {"pages": pages}


def pdf_to_pdfa(input_path: str, output_path: str):
    gs = shutil.which("gs") or shutil.which("gswin64c")
    if gs:
        cmd = [
            gs, "-dPDFA=2", "-dBATCH", "-dNOPAUSE", "-dNOOUTERSAVE",
            "-sColorConversionStrategy=UseDeviceIndependentColor",
            "-sDEVICE=pdfwrite", "-dPDFACompatibilityPolicy=1",
            f"-sOutputFile={output_path}", input_path,
        ]
        subprocess.run(cmd, check=True)
        return {"pages": _page_count(output_path)}
    # Fallback: a cleaned, linearised copy (not certified PDF/A but valid PDF).
    doc = fitz.open(input_path)
    doc.save(output_path, garbage=4, deflate=True, clean=True)
    pages = len(doc)
    doc.close()
    return {"pages": pages, "note": "Ghostscript assente: salvato come PDF standard ottimizzato."}


# --------------------------------------------------------------------------- #
# OCR
# --------------------------------------------------------------------------- #
def ocr_pdf(input_path: str, output_path: str, lang: str = "ita"):
    try:
        import pytesseract
        from PIL import Image
    except ImportError:
        raise ToolError("OCR non disponibile: 'pytesseract'/'Pillow' non installati.")
    if not (shutil.which("tesseract")):
        raise ToolError(
            "OCR non disponibile: il motore Tesseract non e' installato sul "
            "server. Disponibile nell'immagine Docker."
        )
    doc = fitz.open(input_path)
    out_pdf = fitz.open()
    for img_page in doc:
        pix = img_page.get_pixmap(dpi=300)
        img = Image.open(io.BytesIO(pix.tobytes("png")))
        pdf_bytes = pytesseract.image_to_pdf_or_hocr(img, lang=lang, extension="pdf")
        ocr_doc = fitz.open("pdf", pdf_bytes)
        out_pdf.insert_pdf(ocr_doc)
        ocr_doc.close()
    out_pdf.save(output_path)
    pages = len(out_pdf)
    out_pdf.close()
    doc.close()
    return {"pages": pages}


# --------------------------------------------------------------------------- #
# Compare
# --------------------------------------------------------------------------- #
def compare_pdfs(path_a: str, path_b: str, output_path: str):
    """Produce a colour-coded textual diff report PDF and return a summary."""
    doc_a = fitz.open(path_a)
    doc_b = fitz.open(path_b)
    text_a = "\n".join(p.get_text("text") for p in doc_a)
    text_b = "\n".join(p.get_text("text") for p in doc_b)
    doc_a.close()
    doc_b.close()

    ratio = SequenceMatcher(None, text_a.split(), text_b.split()).ratio()

    lines_a = text_a.splitlines()
    lines_b = text_b.splitlines()
    line_sm = SequenceMatcher(None, lines_a, lines_b)

    added = removed = 0
    body: list[tuple[str, tuple]] = []
    for tag, i1, i2, j1, j2 in line_sm.get_opcodes():
        if tag == "equal":
            for ln in lines_a[i1:i2]:
                body.append(("  " + ln, (0.35, 0.35, 0.35)))
        else:
            for ln in lines_a[i1:i2]:
                body.append(("- " + ln, (0.80, 0.0, 0.0)))
                removed += 1
            for ln in lines_b[j1:j2]:
                body.append(("+ " + ln, (0.0, 0.55, 0.0)))
                added += 1

    header = [
        (f"Confronto PDF - Similarita': {ratio * 100:.1f}%", (0, 0, 0)),
        (f"Righe aggiunte: {added}   Righe rimosse: {removed}", (0, 0, 0)),
        ("", (0, 0, 0)),
    ]

    report = fitz.open()
    page = report.new_page()
    y = 40
    for txt, color in header + body:
        for chunk in _wrap(txt, 100):
            if y > page.rect.height - 50:
                page = report.new_page()
                y = 40
            page.insert_text(fitz.Point(40, y), chunk, fontsize=9, color=color)
            y += 13
    report.save(output_path)
    pages = len(report)
    report.close()
    return {
        "pages": pages,
        "similarity": round(ratio * 100, 1),
        "added": added,
        "removed": removed,
    }


def annotate_pdf(input_path: str, output_path: str, ops: dict):
    """Apply a batch of interactive edits from the visual editor.

    ``ops`` keys (all optional, coordinates in PDF points, top-left origin):
      texts:      [{page,x,y,text,size,color:[r,g,b]}]
      highlights: [{page,x0,y0,x1,y1,color:[r,g,b],opacity}]
      drawings:   [{page,points:[[x,y]...],color:[r,g,b],width}]
      images:     [{page,x,y,w,h,data:"<dataURL|base64 png>"}]
      redactions: [{page,x0,y0,x1,y1}]
      rotations:  [{page,angle}] extra clockwise rotation in degrees (90/180/270)
      order:      [1,2,...] final sequence of original page numbers (reorder/delete)
    """
    doc = fitz.open(input_path)
    n = len(doc)

    def valid(p):
        return 1 <= int(p) <= n

    # Rotations first: annotation coordinates refer to the rotated view.
    for r in ops.get("rotations", []):
        if not valid(r.get("page", 0)):
            continue
        page = doc[int(r["page"]) - 1]
        page.set_rotation((page.rotation + int(r.get("angle", 0))) % 360)

    for t in ops.get("texts", []):
        if not valid(t.get("page", 0)):
            continue
        page = doc[int(t["page"]) - 1]
        size = float(t.get("size", 14))
        color = tuple(t.get("color", [0, 0, 0]))
        page.insert_text(
            fitz.Point(t["x"], t["y"] + size), t.get("text", ""),
            fontsize=size, color=color,
        )

    for h in ops.get("highlights", []):
        if not valid(h.get("page", 0)):
            continue
        page = doc[int(h["page"]) - 1]
        r = fitz.Rect(h["x0"], h["y0"], h["x1"], h["y1"])
        page.draw_rect(
            r, color=None, fill=tuple(h.get("color", [1, 0.92, 0.23])),
            fill_opacity=float(h.get("opacity", 0.4)), overlay=True,
        )

    for d in ops.get("drawings", []):
        if not valid(d.get("page", 0)):
            continue
        page = doc[int(d["page"]) - 1]
        pts = [fitz.Point(p[0], p[1]) for p in d.get("points", [])]
        if len(pts) >= 2:
            page.draw_polyline(
                pts, color=tuple(d.get("color", [0.9, 0.1, 0.1])),
                width=float(d.get("width", 2)),
            )

    for im in ops.get("images", []):
        if not valid(im.get("page", 0)):
            continue
        page = doc[int(im["page"]) - 1]
        raw = im.get("data", "")
        if "," in raw:
            raw = raw.split(",", 1)[1]
        try:
            data = base64.b64decode(raw)
        except Exception:
            continue
        r = fitz.Rect(im["x"], im["y"], im["x"] + im["w"], im["y"] + im["h"])
        page.insert_image(r, stream=data, keep_proportion=True)

    red_by_page: dict[int, list[dict]] = {}
    for rd in ops.get("redactions", []):
        if valid(rd.get("page", 0)):
            red_by_page.setdefault(int(rd["page"]), []).append(rd)
    for pg, rects in red_by_page.items():
        page = doc[pg - 1]
        for rd in rects:
            page.add_redact_annot(
                fitz.Rect(rd["x0"], rd["y0"], rd["x1"], rd["y1"]), fill=(0, 0, 0)
            )
        page.apply_redactions()

    order = ops.get("order")
    if order:
        sel = [int(p) - 1 for p in order if valid(p)]
        if sel:
            doc.select(sel)

    doc.save(output_path, garbage=3, deflate=True)
    pages = len(doc)
    doc.close()
    return {"pages": pages}


def _wrap(text: str, width: int):
    if text == "":
        return [""]
    out = []
    while len(text) > width:
        out.append(text[:width])
        text = text[width:]
    out.append(text)
    return out
