# Suite PDF — Visualizzatore ed Editor PDF

Applicazione completa per **visualizzare e modificare PDF**, con un backend
FastAPI (PyMuPDF) e un frontend Angular 18. Replica le funzionalità di una
suite tipo iLovePDF, interamente self-hosted.

## Funzionalità

**Organizza:** Unisci · Dividi · Rimuovi Pagine · Organizza (riordina/elimina) · Ruota
**Ottimizza:** Comprimi · Ripara · OCR
**Converti in PDF:** Immagine a PDF · Scansiona · Word/PowerPoint/Excel in PDF
**Converti da PDF:** PDF in JPG · Word · PowerPoint · Excel · PDF/A
**Modifica:** Numeri di Pagina · Filigrana · Modifica (testo/evidenzia/disegna) · Ritaglia · Firma
**Sicurezza:** Sblocca · Proteggi (password) · Confronta · Censura (redaction reale)

L'**editor interattivo** (`/editor`) usa PDF.js per il rendering e permette di:
disegnare censure, posizionare firme (disegnate o caricate), aggiungere testo,
evidenziazioni e disegni a mano libera, riordinare/eliminare pagine e ritagliare,
salvando il risultato in un nuovo file.

La maggior parte degli strumenti gira con la **sola PyMuPDF** (nessun binario
esterno). OCR, conversioni Office→PDF e PDF/A usano `tesseract`, `libreoffice` e
`ghostscript` quando disponibili (inclusi nell'immagine Docker); in loro assenza
l'app restituisce un messaggio chiaro.

## Avvio con Docker (consigliato — tutte le funzioni attive)

```bash
docker compose up --build
```

App disponibile su <http://localhost:8080>. Il frontend Angular viene compilato e
servito dallo stesso processo FastAPI (monolite), con PostgreSQL per lo storico.

## Avvio in locale (sviluppo)

Richiede Python 3.11+ e Node 20+.

**Backend** (usa SQLite di default, nessun database da configurare):

```bash
python3 -m venv .venv && source .venv/bin/activate
pip install -r backend/requirements.txt
uvicorn backend.main:app --reload --port 8080
```

**Frontend** (in un secondo terminale):

```bash
cd frontend
npm install
npm start          # ng serve su http://localhost:4200
```

In sviluppo il frontend (`environment.development.ts`) punta al backend su
`http://localhost:8080`; nel monolite Docker usa URL relativi.

> Nota: in locale senza `tesseract`/`libreoffice`/`ghostscript`, gli strumenti
> OCR e di conversione Office mostrano un avviso; tutto il resto funziona.

## Architettura

```
backend/
  main.py        FastAPI: endpoint /api/process/* + libreria + static SPA
  pdf_tools.py   tutta la logica PDF (PyMuPDF, con fallback)
  models.py      ProcessedFile (storico) — UUID portabile SQLite/Postgres
  database.py    engine SQLAlchemy (SQLite default, Postgres via DATABASE_URL)
frontend/src/app/
  features/dashboard  griglia strumenti
  features/tool       runner generico per gli strumenti "a form"
  features/editor     editor interattivo PDF.js
  layout/sidebar      libreria file recenti
  core/               api.service, tool-catalog, modelli, config PDF.js
```
