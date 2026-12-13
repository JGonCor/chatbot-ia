#!/usr/bin/env bash
# Restaura un bot desde un archivo creado por respaldar.sh. Sirve para volver
# atrás en el mismo servidor o para mudar un cliente a otro VPS.
# Uso: ./restaurar.sh <nombre> <archivo.tar.gz> [dominio]
#      (el dominio solo hace falta si el cliente no existe en este servidor)
set -euo pipefail
cd "$(dirname "$0")"
source ./lib.sh

[ $# -ge 2 ] || error "uso: ./restaurar.sh <nombre> <archivo.tar.gz> [dominio]"
NOMBRE="$1"
ARCHIVO="$(realpath "$2")"
validar_nombre "$NOMBRE"
[ -f "$ARCHIVO" ] || error "no existe el archivo $2"
requisitos

if [ ! -d "clientes/$NOMBRE" ]; then
  [ $# -ge 3 ] || error "el cliente no existe en este servidor: indica también su dominio."
  DOMINIO="${3,,}"
  validar_dominio "$DOMINIO"
  escribir_cliente "$NOMBRE" "$DOMINIO"
  nuevo=1
else
  nuevo=0
  docker compose -f "clientes/$NOMBRE/compose.yml" down
fi

echo "Restaurando datos..."
docker volume create "bot-${NOMBRE}_data" >/dev/null
docker run --rm --user 0 --entrypoint sh \
  -v "bot-${NOMBRE}_data:/datos" \
  -v "$ARCHIVO:/respaldo.tar.gz:ro" \
  -v "$PWD/clientes/$NOMBRE:/cliente" \
  "$IMAGEN" -c '
    set -e
    find /datos -mindepth 1 -delete
    mkdir -p /tmp/r && tar xzf /respaldo.tar.gz -C /tmp/r
    cp -a /tmp/r/datos/. /datos/
    chown -R node:node /datos
    # El .env trae el APP_SECRET que descifra las claves de API guardadas.
    if [ -f /tmp/r/env/.env ]; then cp /tmp/r/env/.env /cliente/.env; chmod 600 /cliente/.env; fi
  '

docker compose -f "clientes/$NOMBRE/compose.yml" up -d
[ "$nuevo" = 1 ] && recargar_proxy
echo "Bot \"$NOMBRE\" restaurado."
