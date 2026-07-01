# Stage 1: Build the Angular Frontend
FROM node:20-alpine AS frontend-build
WORKDIR /app/frontend

# Copiamo prima i file di lock per sfruttare la cache di Docker
COPY frontend/package.json frontend/package-lock.json* ./
RUN npm install

# Copiamo il resto dei sorgenti del frontend e compiliamo
COPY frontend/ ./
RUN npm run build -- --configuration production

# Stage 2: Build the FastAPI Backend con tutte le dipendenze
FROM python:3.11-slim

# Installazione dipendenze di sistema richieste da OpenCV, Tesseract, Ghostscript e LibreOffice
RUN apt-get update && apt-get install -y \
    libreoffice \
    tesseract-ocr \
    tesseract-ocr-ita \
    tesseract-ocr-eng \
    ghostscript \
    libgl1 \
    libsm6 \
    libxext6 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Copia e installazione dipendenze Python
COPY backend/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Copia applicazione FastAPI
COPY backend/ ./backend/

# Copia build Angular dal primo stage nella cartella static del backend
RUN mkdir -p /app/backend/static
COPY --from=frontend-build /app/frontend/dist/frontend/browser /app/backend/static

# Creazione cartelle per i dati in input e output
RUN mkdir -p /data/input /data/output

# Esposizione della porta 8080 definita nelle specifiche
EXPOSE 8080

# Comando di avvio per FastAPI
CMD ["uvicorn", "backend.main:app", "--host", "0.0.0.0", "--port", "8080"]
