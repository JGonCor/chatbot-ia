#!/usr/bin/env bash
# Descarga la última versión del código, reconstruye la imagen y reinicia los bots.
# Uso: ./actualizar.sh            (todos los clientes)
#      ./actualizar.sh tienda-ana (solo ese cliente)
set -euo pipefail
cd "$(dirname "$0")"
source ./lib.sh

if git -C .. rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  echo "Descargando cambios..."
  git -C .. pull --ff-only
fi

echo "Construyendo la imagen (tarda unos minutos la primera vez)..."
docker build -t "$IMAGEN" ..

if [ $# -ge 1 ]; then
  validar_nombre "$1"
  [ -f "clientes/$1/compose.yml" ] || error "no existe el cliente '$1'."
  archivos=("clientes/$1/compose.yml")
else
  shopt -s nullglob
  archivos=(clientes/*/compose.yml)
fi

for f in "${archivos[@]}"; do
  echo "Reiniciando $(basename "$(dirname "$f")")..."
  docker compose -f "$f" up -d
done

docker image prune -f >/dev/null
echo "Listo."
