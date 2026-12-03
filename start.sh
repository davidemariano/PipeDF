#!/usr/bin/env bash
# Avvia lo stack Docker Compose scegliendo automaticamente una porta libera
# per il servizio "web" se quella di default (o quella indicata in WEB_PORT)
# risulta già occupata da un altro processo.
set -euo pipefail

DEFAULT_PORT="${WEB_PORT:-8080}"

is_port_free() {
  ! lsof -iTCP -sTCP:LISTEN -nP 2>/dev/null | grep -q ":$1 "
}

port="$DEFAULT_PORT"
while ! is_port_free "$port"; do
  echo "Porta $port occupata, provo con $((port + 1))..."
  port=$((port + 1))
done

if [ "$port" != "$DEFAULT_PORT" ]; then
  echo "Uso la porta $port al posto di $DEFAULT_PORT (occupata)."
fi

export WEB_PORT="$port"
echo "Avvio dell'app su http://localhost:${WEB_PORT}"
exec docker-compose up --build "$@"
