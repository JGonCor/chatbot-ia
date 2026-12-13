#!/usr/bin/env bash
# Crea y arranca el bot de un cliente nuevo con su propio dominio y HTTPS.
# Uso: ./nuevo-cliente.sh <nombre> <dominio> [correo-admin]
# Ej:  ./nuevo-cliente.sh tienda-ana bot.tiendaana.com ana@tiendaana.com
set -euo pipefail
cd "$(dirname "$0")"
source ./lib.sh

[ $# -ge 2 ] || error "uso: ./nuevo-cliente.sh <nombre> <dominio> [correo-admin]"
NOMBRE="$1"
DOMINIO="${2,,}"
CORREO="${3:-admin@$DOMINIO}"
validar_nombre "$NOMBRE"
validar_dominio "$DOMINIO"
[ -e "clientes/$NOMBRE" ] && error "ya existe el cliente '$NOMBRE' (carpeta clientes/$NOMBRE)."
grep -qsF "$DOMINIO {" sites/*.caddy && error "el dominio $DOMINIO ya está asignado a otro cliente."
requisitos

SECRETO="$(openssl rand -hex 32)"
CLAVE="$(openssl rand -base64 24 | tr -dc 'A-Za-z0-9' | cut -c1-16)"

escribir_cliente "$NOMBRE" "$DOMINIO"
umask 077
cat >"clientes/$NOMBRE/.env" <<EOF
# Variables del bot "$NOMBRE". Guarda este archivo: APP_SECRET no se puede cambiar
# después sin perder las claves de API guardadas.
PUBLIC_URL=https://$DOMINIO
APP_SECRET=$SECRETO
ADMIN_EMAIL=$CORREO
ADMIN_PASSWORD=$CLAVE
SEED_DIR=config/seed
LOG_LEVEL=info
# La IA y WhatsApp se configuran desde el panel. También puedes ponerlos aquí:
# AI_PROVIDER=openai
# AI_API_KEY=
EOF

docker compose -f "clientes/$NOMBRE/compose.yml" up -d
recargar_proxy

cat <<EOF

Bot "$NOMBRE" creado.

  Panel:       https://$DOMINIO/admin
  Usuario:     $CORREO
  Contraseña:  $CLAVE   (cámbiala al entrar, en Cuenta y equipo)

El certificado HTTPS se emite solo cuando el dominio apunte a este servidor
(registro DNS tipo A). Si el panel no abre aún, revisa el DNS y espera unos minutos.
EOF
