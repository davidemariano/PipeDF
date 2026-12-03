#!/usr/bin/env bash
# Modalità sviluppo "watch": backend in Docker con hot-reload (uvicorn --reload
# sui sorgenti montati) e frontend con il dev-server Angular (live reload).
# Le modifiche a backend/ e frontend/src/ sono visibili subito, senza rebuild
# dell'immagine Docker.
set -euo pipefail

cd "$(dirname "$0")"

DEFAULT_PORT="${WEB_PORT:-8080}"

is_port_free() {
  ! lsof -iTCP -sTCP:LISTEN -nP 2>/dev/null | grep -q ":$1 "
}

port="$DEFAULT_PORT"
while ! is_port_free "$port"; do
  echo "Porta $port occupata, provo con $((port + 1))..."
  port=$((port + 1))
done
export WEB_PORT="$port"

compose() {
  docker-compose -f docker-compose.yml -f docker-compose.dev.yml "$@"
}

# "up" builda l'immagine solo la prima volta: i sorgenti del backend sono
# montati nel container, quindi le modifiche Python non richiedono rebuild.
echo "Backend (hot-reload) su http://localhost:${WEB_PORT}"
compose up -d

trap 'compose stop' EXIT

cd frontend
[ -d node_modules ] || npm install
echo "Frontend (live reload) su http://localhost:4210"
npm start
