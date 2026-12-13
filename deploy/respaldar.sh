#!/usr/bin/env bash
# Copia de seguridad completa de cada bot: base de datos, imágenes, sesión de
# WhatsApp y su archivo .env. Detiene cada bot unos segundos para copiar la base
# de datos sin errores.
# Uso: ./respaldar.sh            (todos los clientes)
#      ./respaldar.sh tienda-ana (solo ese cliente)
# Variables opcionales: RESPALDOS_DIR (por defecto deploy/respaldos), DIAS (14).
set -euo pipefail
cd "$(dirname "$0")"
source ./lib.sh

DESTINO="${RESPALDOS_DIR:-$PWD/respaldos}"
DIAS="${DIAS:-14}"
FECHA="$(date +%Y-%m-%d_%H%M)"
mkdir -p "$DESTINO"
chmod 700 "$DESTINO"

if [ $# -ge 1 ]; then
  validar_nombre "$1"
  [ -d "clientes/$1" ] || error "no existe el cliente '$1'."
  nombres=("$1")
else
  nombres=()
  for d in clientes/*/; do [ -d "$d" ] && nombres+=("$(basename "$d")"); done
fi

fallos=0
for n in "${nombres[@]}"; do
  archivo="$DESTINO/$n-$FECHA.tar.gz"
  echo "Respaldando $n..."
  docker compose -f "clientes/$n/compose.yml" stop >/dev/null
  if docker run --rm --user 0 --entrypoint tar \
    -v "bot-${n}_data:/datos:ro" \
    -v "$PWD/clientes/$n/.env:/env/.env:ro" \
    -v "$DESTINO:/respaldo" \
    "$IMAGEN" czf "/respaldo/$(basename "$archivo")" -C / datos env; then
    chmod 600 "$archivo" || true
    echo "  $archivo"
  else
    echo "  ERROR al respaldar $n" >&2
    fallos=1
  fi
  docker compose -f "clientes/$n/compose.yml" start >/dev/null || { echo "  ERROR: no se pudo volver a iniciar $n" >&2; fallos=1; }
done

find "$DESTINO" -name '*.tar.gz' -mtime "+$DIAS" -delete
exit "$fallos"
