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
**Sicurezza:** Sblocca · Proteggi (password) · Confronta · Censura (redaction reale) · Censura Massiva (stesse zone su tutte le pagine, modalità "mostra solo", verifica automatica degli importi residui, modelli riutilizzabili)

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

In alternativa si può usare `./start.sh`, che avvia lo stack allo stesso modo ma
controlla prima se la porta 8080 (o quella indicata in `WEB_PORT`) è già occupata:
in tal caso sceglie automaticamente la prima porta libera successiva.

```bash
./start.sh
```

## Modalità watch (sviluppo con live reload)

Per vedere le modifiche in tempo reale senza ricostruire l'immagine Docker:

```bash
./dev.sh
```

Lo script avvia:

- il **backend** in Docker con i sorgenti di `backend/` montati nel container e
  `uvicorn --reload`: ogni modifica Python riavvia automaticamente il server
  (l'immagine viene costruita solo la prima volta);
- il **frontend** con il dev-server Angular su <http://localhost:4210>, con
  live reload a ogni modifica dei sorgenti. Le chiamate `/api` vengono proxate
  al backend (`frontend/proxy.conf.mjs`), quindi niente CORS né porte cablate.

In questa modalità si lavora su <http://localhost:4210>; la porta del backend
viene scelta automaticamente come in `start.sh` (default 8080). Con `Ctrl+C`
lo script ferma anche i container. La rebuild completa (`./start.sh`) resta
necessaria solo quando cambiano le dipendenze (`requirements.txt`, `package.json`)
o il `Dockerfile`.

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
npm start          # ng serve su http://localhost:4210
```

In sviluppo il frontend usa URL relativi e il dev-server proxa `/api` verso il
backend (porta `WEB_PORT`, default 8080 — vedi `frontend/proxy.conf.mjs`); nel
monolite Docker usa URL relativi sulla stessa origine.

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
