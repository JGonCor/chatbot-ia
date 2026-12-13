# Funciones compartidas por los scripts de despliegue. No se ejecuta solo.
# shellcheck shell=bash

IMAGEN="chatbot-ia:latest"
RED="chatbots"

error() {
  echo "Error: $*" >&2
  exit 1
}

validar_nombre() {
  [[ "$1" =~ ^[a-z0-9][a-z0-9-]{1,30}$ ]] || error "nombre de cliente no válido: '$1'. Usa minúsculas, números y guiones (ej: tienda-ana)."
}

validar_dominio() {
  [[ "$1" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]] || error "dominio no válido: '$1' (ej: bot.cliente.com, sin https://)."
}

requisitos() {
  command -v docker >/dev/null || error "Docker no está instalado. Revisa el paso 2 de la guía."
  docker image inspect "$IMAGEN" >/dev/null 2>&1 || error "falta la imagen del bot. Ejecuta primero: ./actualizar.sh"
  docker network inspect "$RED" >/dev/null 2>&1 || error "el proxy HTTPS no está iniciado. Ejecuta primero: docker compose up -d (dentro de deploy/)"
}

# Crea compose.yml del cliente y su sitio en Caddy. Uso: escribir_cliente <nombre> <dominio>
escribir_cliente() {
  local nombre="$1" dominio="$2" dir="clientes/$1"
  mkdir -p "$dir" sites
  cat >"$dir/compose.yml" <<EOF
# Bot del cliente "$nombre". Generado por deploy/nuevo-cliente.sh.
name: bot-$nombre
services:
  bot:
    image: $IMAGEN
    container_name: bot-$nombre
    restart: unless-stopped
    env_file: .env
    environment:
      NODE_ENV: production
      DATA_DIR: /app/data
      TRUST_PROXY: "1"
    volumes:
      - data:/app/data
    # Memoria máxima del bot (el modo QR usa más por su navegador).
    mem_limit: \${MEMORIA:-768m}
    # Chromium (modo QR) necesita memoria compartida.
    shm_size: "512mb"
    networks: [$RED]
    logging:
      driver: json-file
      options:
        max-size: "10m"
        max-file: "3"
volumes:
  data:
networks:
  $RED:
    external: true
EOF
  cat >"sites/$nombre.caddy" <<EOF
$dominio {
	encode gzip
	reverse_proxy bot-$nombre:3000
}
EOF
}

recargar_proxy() {
  docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile >/dev/null \
    || error "no se pudo recargar el proxy. Revisa: docker compose logs caddy"
}
