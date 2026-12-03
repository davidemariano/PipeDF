import os
import json
import shutil
import subprocess
from datetime import datetime
from contextlib import asynccontextmanager

from fastapi import FastAPI, UploadFile, File, Depends, Form, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from fastapi.encoders import jsonable_encoder
from sqlalchemy.orm import Session

from . import models, database, pdf_tools


@asynccontextmanager
async def lifespan(app: FastAPI):
    models.Base.metadata.create_all(bind=database.engine)
    yield


app = FastAPI(title="Suite PDF Docker-Local API", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

INPUT_DIR = "/data/input"
OUTPUT_DIR = "/data/output"
STATIC_DIR = "/app/backend/static"

# Fallbacks for local dev without Docker
if not os.path.exists(INPUT_DIR):
    INPUT_DIR = "./data/input"
if not os.path.exists(OUTPUT_DIR):
    OUTPUT_DIR = "./data/output"

os.makedirs(INPUT_DIR, exist_ok=True)
os.makedirs(OUTPUT_DIR, exist_ok=True)

_ALLOWED_DIRS = [os.path.abspath(INPUT_DIR), os.path.abspath(OUTPUT_DIR)]


# --------------------------------------------------------------------------- #
# Helpers
# --------------------------------------------------------------------------- #
def _safe_name(name: str) -> str:
    return os.path.basename(name or "file")


def save_upload(file: UploadFile, prefix: str = "") -> str:
    """Persist an uploaded file into INPUT_DIR and return its path."""
    safe = _safe_name(file.filename)
    input_path = os.path.join(INPUT_DIR, f"{prefix}{safe}")
    with open(input_path, "wb") as buffer:
        shutil.copyfileobj(file.file, buffer)
    return input_path


def output_path_for(source_name: str, suffix: str, ext: str = ".pdf") -> tuple[str, str]:
    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    base_name = os.path.splitext(_safe_name(source_name))[0]
    output_filename = f"{base_name}_{suffix}_{timestamp}{ext}"
    return output_filename, os.path.join(OUTPUT_DIR, output_filename)


def record(db: Session, filename: str, original_path: str, output_path: str,
           tool_used: str, metadata: dict) -> models.ProcessedFile:
    db_file = models.ProcessedFile(
        filename=filename,
        original_path=original_path,
        output_path=output_path,
        tool_used=tool_used,
        metadata_info=metadata or {},
    )
    db.add(db_file)
    db.commit()
    db.refresh(db_file)
    return db_file


def execute(fn, *args, **kwargs):
    """Run a pdf_tools function, mapping errors to clean HTTP responses."""
    try:
        return fn(*args, **kwargs)
    except pdf_tools.ToolError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except subprocess.CalledProcessError as exc:
        raise HTTPException(status_code=500, detail=f"Errore strumento esterno: {exc}")
    except HTTPException:
        raise
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=500, detail=f"Errore di elaborazione: {exc}")


def _within_allowed(path: str) -> bool:
    real = os.path.abspath(path)
    return any(real.startswith(d + os.sep) or real == d for d in _ALLOWED_DIRS)


# --------------------------------------------------------------------------- #
# Library / files
# --------------------------------------------------------------------------- #
@app.get("/api/recent")
def get_recent_files(db: Session = Depends(database.get_db)):
    return (
        db.query(models.ProcessedFile)
        .order_by(models.ProcessedFile.created_at.desc())
        .limit(50)
        .all()
    )


@app.get("/api/check_path")
def check_path_integrity(path: str):
    if not os.path.exists(path):
        raise HTTPException(status_code=404, detail="File non trovato al percorso specificato.")
    return {"status": "ok", "path": path}


@app.get("/api/download")
def download_file(path: str):
    if not _within_allowed(path):
        raise HTTPException(status_code=403, detail="Percorso non consentito.")
    if not os.path.exists(path):
        raise HTTPException(status_code=404, detail="File non trovato al percorso specificato.")
    return FileResponse(path, filename=os.path.basename(path))


@app.delete("/api/recent/{file_id}")
def delete_recent(file_id: str, db: Session = Depends(database.get_db)):
    item = db.query(models.ProcessedFile).filter(models.ProcessedFile.id == file_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Riferimento non trovato.")
    db.delete(item)
    db.commit()
    return {"status": "deleted", "id": file_id}


# --------------------------------------------------------------------------- #
# Organise
# --------------------------------------------------------------------------- #
@app.post("/api/process/rotate")
async def process_rotate(file: UploadFile = File(...), angle: int = Form(...),
                         pages: str = Form(""), db: Session = Depends(database.get_db)):
    input_path = save_upload(file)
    name, out = output_path_for(file.filename, "Ruota")
    res = execute(pdf_tools.rotate_pdf, input_path, out, angle, pages)
    return record(db, name, input_path, out, "Ruota", {"pages": res.get("pages", 0), "angle": angle})


@app.post("/api/process/merge")
async def process_merge(files: list[UploadFile] = File(...), db: Session = Depends(database.get_db)):
    if len(files) < 2:
        raise HTTPException(status_code=400, detail="Carica almeno due file da unire.")
    input_paths = [save_upload(f) for f in files]
    name, out = output_path_for("Unito", "Merge")
    res = execute(pdf_tools.merge_pdfs, input_paths, out)
    return record(db, name, "multiple_files", out, "Unisci", {"pages": res.get("pages", 0)})


@app.post("/api/process/split")
async def process_split(file: UploadFile = File(...), ranges_str: str = Form(...),
                        db: Session = Depends(database.get_db)):
    input_path = save_upload(file)
    range_list = json.loads(ranges_str)
    if not range_list:
        raise HTTPException(status_code=400, detail="Specifica almeno un intervallo di pagine.")
    results = []
    for i, (start_page, end_page) in enumerate(range_list, start=1):
        suffix = f"Dividi_p{i:02d}_{start_page}-{end_page}"
        name, out = output_path_for(file.filename, suffix, ext=".pdf")
        res = execute(pdf_tools.split_pdf, input_path, out, start_page, end_page)
        results.append(record(db, name, input_path, out, "Dividi", {"pages": res.get("pages", 0)}))
    # Each record()'s commit() expires previously-returned instances in this
    # session; refresh them all before serializing the response.
    for r in results:
        db.refresh(r)
    return results


@app.post("/api/process/remove_pages")
async def process_remove_pages(file: UploadFile = File(...), pages: str = Form(...),
                               db: Session = Depends(database.get_db)):
    input_path = save_upload(file)
    name, out = output_path_for(file.filename, "Rimuovi")
    res = execute(pdf_tools.remove_pages, input_path, out, pages)
    return record(db, name, input_path, out, "Rimuovi Pagine", {"pages": res.get("pages", 0)})


@app.post("/api/process/organize")
async def process_organize(file: UploadFile = File(...), order: str = Form(...),
                           db: Session = Depends(database.get_db)):
    input_path = save_upload(file)
    name, out = output_path_for(file.filename, "Organizza")
    order_list = json.loads(order)
    res = execute(pdf_tools.organize_pdf, input_path, out, order_list)
    return record(db, name, input_path, out, "Organizza", {"pages": res.get("pages", 0)})


# --------------------------------------------------------------------------- #
# Optimise
# --------------------------------------------------------------------------- #
@app.post("/api/process/compress")
async def process_compress(file: UploadFile = File(...), level: str = Form(...),
                           db: Session = Depends(database.get_db)):
    if level not in ["Bassa", "Media", "Alta"]:
        raise HTTPException(status_code=400, detail="Livello non valido")
    input_path = save_upload(file)
    name, out = output_path_for(file.filename, "Comprimi")
    res = execute(pdf_tools.compress_pdf, input_path, out, level)
    return record(db, name, input_path, out, "Comprimi", {
        "pages": res.get("pages", 0), "level": level,
        "original_size": res.get("original_size"), "compressed_size": res.get("compressed_size"),
    })


@app.post("/api/process/repair")
async def process_repair(file: UploadFile = File(...), db: Session = Depends(database.get_db)):
    input_path = save_upload(file)
    name, out = output_path_for(file.filename, "Riparato")
    res = execute(pdf_tools.repair_pdf, input_path, out)
    return record(db, name, input_path, out, "Ripara", {"pages": res.get("pages", 0)})


# --------------------------------------------------------------------------- #
# Edit
# --------------------------------------------------------------------------- #
@app.post("/api/process/watermark")
async def process_watermark(file: UploadFile = File(...), text: str = Form(...),
                            opacity: float = Form(0.3), rotate: int = Form(45),
                            db: Session = Depends(database.get_db)):
    input_path = save_upload(file)
    name, out = output_path_for(file.filename, "Filigrana")
    res = execute(pdf_tools.watermark_pdf, input_path, out, text, opacity, rotate)
    return record(db, name, input_path, out, "Filigrana", {"pages": res.get("pages", 0)})


@app.post("/api/process/page_numbers")
async def process_page_numbers(file: UploadFile = File(...), position: str = Form("bottom-center"),
                               start_at: int = Form(1), fmt: str = Form("{n}"),
                               db: Session = Depends(database.get_db)):
    input_path = save_upload(file)
    name, out = output_path_for(file.filename, "Numerato")
    res = execute(pdf_tools.add_page_numbers, input_path, out, position, start_at, fmt)
    return record(db, name, input_path, out, "Numeri Pagina", {"pages": res.get("pages", 0)})


@app.post("/api/process/crop")
async def process_crop(file: UploadFile = File(...), rect_str: str = Form(...),
                       pages: str = Form(""), db: Session = Depends(database.get_db)):
    input_path = save_upload(file)
    name, out = output_path_for(file.filename, "Ritagliato")
    rect = json.loads(rect_str)
    res = execute(pdf_tools.crop_pdf, input_path, out, rect, pages)
    return record(db, name, input_path, out, "Ritaglia", {"pages": res.get("pages", 0)})


@app.post("/api/process/redact")
async def process_redact(file: UploadFile = File(...), rects_str: str = Form(...),
                         db: Session = Depends(database.get_db)):
    input_path = save_upload(file)
    name, out = output_path_for(file.filename, "Censurato")
    rects = json.loads(rects_str)
    res = execute(pdf_tools.redact_pdf, input_path, out, rects)
    return record(db, name, input_path, out, "Censura", {"pages": res.get("pages", 0)})


@app.post("/api/process/bulk_redact")
async def process_bulk_redact(file: UploadFile = File(...), passes_str: str = Form(...),
                              fill: str = Form("black"), verify: bool = Form(True),
                              max_plain: float = Form(300.0), keywords: str = Form(""),
                              db: Session = Depends(database.get_db)):
    try:
        passes = json.loads(passes_str)
        if not isinstance(passes, list):
            raise ValueError
    except (json.JSONDecodeError, ValueError):
        raise HTTPException(status_code=400, detail="Blocchi di zone non validi.")
    input_path = save_upload(file)
    name, out = output_path_for(file.filename, "CensuraMassiva")
    res = execute(pdf_tools.bulk_redact_pdf, input_path, out, passes, fill,
                  verify, max_plain, keywords.split(","))
    report = res.get("report")
    # Only counts are persisted: the detailed report may quote leftover values.
    meta = {"pages": res.get("pages", 0), "redacted_pages": res.get("redacted_pages", 0),
            "blocks": len(passes),
            "flagged_pages": len(report["flagged"]) if report else None}
    db_file = record(db, name, input_path, out, "Censura massiva", meta)
    payload = jsonable_encoder(db_file)
    payload["report"] = report
    return payload


@app.post("/api/process/sign")
async def process_sign(file: UploadFile = File(...), signature_file: UploadFile = File(...),
                       page_num: int = Form(...), x: float = Form(...), y: float = Form(...),
                       w: float = Form(...), h: float = Form(...),
                       db: Session = Depends(database.get_db)):
    input_path = save_upload(file)
    sign_path = save_upload(signature_file, prefix="sign_")
    name, out = output_path_for(file.filename, "Firmato")
    res = execute(pdf_tools.sign_pdf, input_path, out, sign_path, page_num, x, y, w, h)
    return record(db, name, input_path, out, "Firma", {"pages": res.get("pages", 0)})


@app.post("/api/process/annotate")
async def process_annotate(file: UploadFile = File(...), ops_str: str = Form(...),
                           db: Session = Depends(database.get_db)):
    input_path = save_upload(file)
    name, out = output_path_for(file.filename, "Modificato")
    ops = json.loads(ops_str)
    res = execute(pdf_tools.annotate_pdf, input_path, out, ops)
    return record(db, name, input_path, out, "Modifica", {"pages": res.get("pages", 0)})


# --------------------------------------------------------------------------- #
# Security
# --------------------------------------------------------------------------- #
@app.post("/api/process/protect")
async def process_protect(file: UploadFile = File(...), password: str = Form(...),
                          db: Session = Depends(database.get_db)):
    input_path = save_upload(file)
    name, out = output_path_for(file.filename, "Protetto")
    res = execute(pdf_tools.protect_pdf, input_path, out, password)
    return record(db, name, input_path, out, "Proteggi", {"pages": res.get("pages", 0)})


@app.post("/api/process/unlock")
async def process_unlock(file: UploadFile = File(...), password: str = Form(""),
                         db: Session = Depends(database.get_db)):
    input_path = save_upload(file)
    name, out = output_path_for(file.filename, "Sbloccato")
    res = execute(pdf_tools.unlock_pdf, input_path, out, password)
    return record(db, name, input_path, out, "Sblocca", {"pages": res.get("pages", 0)})


# --------------------------------------------------------------------------- #
# Convert TO pdf
# --------------------------------------------------------------------------- #
@app.post("/api/process/images_to_pdf")
async def process_images_to_pdf(files: list[UploadFile] = File(...), tool: str = Form("Immagine a PDF"),
                                db: Session = Depends(database.get_db)):
    input_paths = [save_upload(f) for f in files]
    name, out = output_path_for(files[0].filename if files else "immagini", "DaImmagine")
    res = execute(pdf_tools.images_to_pdf, input_paths, out)
    return record(db, name, "multiple_files", out, tool, {"pages": res.get("pages", 0)})


@app.post("/api/process/office_to_pdf")
async def process_office_to_pdf(file: UploadFile = File(...), db: Session = Depends(database.get_db)):
    input_path = save_upload(file)
    name, out = output_path_for(file.filename, "Convertito")
    res = execute(pdf_tools.office_to_pdf, input_path, out)
    return record(db, name, input_path, out, "Office in PDF", {"pages": res.get("pages", 0)})


# --------------------------------------------------------------------------- #
# Convert FROM pdf
# --------------------------------------------------------------------------- #
@app.post("/api/process/pdf_to_jpg")
async def process_pdf_to_jpg(file: UploadFile = File(...), dpi: int = Form(150),
                             db: Session = Depends(database.get_db)):
    input_path = save_upload(file)
    name, out = output_path_for(file.filename, "JPG", ext=".zip")
    res = execute(pdf_tools.pdf_to_jpg, input_path, out, dpi)
    return record(db, name, input_path, out, "PDF in JPG", {"pages": res.get("pages", 0)})


@app.post("/api/process/pdf_to_word")
async def process_pdf_to_word(file: UploadFile = File(...), db: Session = Depends(database.get_db)):
    input_path = save_upload(file)
    name, out = output_path_for(file.filename, "Word", ext=".docx")
    res = execute(pdf_tools.pdf_to_word, input_path, out)
    return record(db, name, input_path, out, "PDF in Word", {"pages": res.get("pages", 0)})


@app.post("/api/process/pdf_to_powerpoint")
async def process_pdf_to_powerpoint(file: UploadFile = File(...), db: Session = Depends(database.get_db)):
    input_path = save_upload(file)
    name, out = output_path_for(file.filename, "PPT", ext=".pptx")
    res = execute(pdf_tools.pdf_to_powerpoint, input_path, out)
    return record(db, name, input_path, out, "PDF in PowerPoint", {"pages": res.get("pages", 0)})


@app.post("/api/process/pdf_to_excel")
async def process_pdf_to_excel(file: UploadFile = File(...), db: Session = Depends(database.get_db)):
    input_path = save_upload(file)
    name, out = output_path_for(file.filename, "Excel", ext=".xlsx")
    res = execute(pdf_tools.pdf_to_excel, input_path, out)
    return record(db, name, input_path, out, "PDF in Excel", {"pages": res.get("pages", 0)})


@app.post("/api/process/pdf_to_pdfa")
async def process_pdf_to_pdfa(file: UploadFile = File(...), db: Session = Depends(database.get_db)):
    input_path = save_upload(file)
    name, out = output_path_for(file.filename, "PDFA")
    res = execute(pdf_tools.pdf_to_pdfa, input_path, out)
    return record(db, name, input_path, out, "PDF in PDF/A", {"pages": res.get("pages", 0)})


@app.post("/api/process/ocr")
async def process_ocr(file: UploadFile = File(...), lang: str = Form("ita"),
                      db: Session = Depends(database.get_db)):
    input_path = save_upload(file)
    name, out = output_path_for(file.filename, "OCR")
    res = execute(pdf_tools.ocr_pdf, input_path, out, lang)
    return record(db, name, input_path, out, "OCR", {"pages": res.get("pages", 0)})


# --------------------------------------------------------------------------- #
# Compare
# --------------------------------------------------------------------------- #
@app.post("/api/process/compare")
async def process_compare(file_a: UploadFile = File(...), file_b: UploadFile = File(...),
                          db: Session = Depends(database.get_db)):
    path_a = save_upload(file_a, prefix="a_")
    path_b = save_upload(file_b, prefix="b_")
    name, out = output_path_for(file_a.filename, "Confronto")
    res = execute(pdf_tools.compare_pdfs, path_a, path_b, out)
    return record(db, name, path_a, out, "Confronta", {
        "pages": res.get("pages", 0), "similarity": res.get("similarity"),
        "added": res.get("added"), "removed": res.get("removed"),
    })


# --------------------------------------------------------------------------- #
# Static Angular app (when built as a monolith)
# --------------------------------------------------------------------------- #
from starlette.exceptions import HTTPException as StarletteHTTPException


class SPAStaticFiles(StaticFiles):
    """Serve the Angular build and fall back to index.html for client-side
    routes (e.g. /editor, /tool/split) so deep links and refreshes work."""

    async def get_response(self, path: str, scope):
        try:
            return await super().get_response(path, scope)
        except StarletteHTTPException as exc:
            if exc.status_code == 404:
                return await super().get_response("index.html", scope)
            raise


_spa_dir = None
if os.path.exists(STATIC_DIR):
    _spa_dir = STATIC_DIR
elif os.path.exists("../frontend/dist/frontend/browser"):
    _spa_dir = "../frontend/dist/frontend/browser"

if _spa_dir:
    app.mount("/", SPAStaticFiles(directory=_spa_dir, html=True), name="static")
