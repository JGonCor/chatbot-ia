# Guía: desplegar los bots en un VPS de Hostinger

Esta guía instala uno o varios bots (un cliente por bot) en un solo VPS, cada uno con su propio dominio y HTTPS automático. No necesitas saber Docker: los scripts de esta carpeta hacen el trabajo.

```
Internet ──► Caddy (HTTPS, puertos 80/443)
               ├── bot.cliente1.com ──► bot-cliente1  (sus datos aparte)
               ├── bot.cliente2.com ──► bot-cliente2  (sus datos aparte)
               └── ...
```

Cada bot corre por separado: si uno falla o se reinicia, los demás siguen funcionando.

**Tiempo estimado:** 30–45 minutos la primera vez. Después, cada cliente nuevo toma unos 2 minutos.

---

## 1. Comprar el VPS

1. En Hostinger elige **VPS KVM 1** (4 GB de RAM). Alcanza para unos 10 bots con WhatsApp como dispositivo vinculado o 15–20 solo con API oficial y chat web. Si se llena, puedes subir a KVM 2 sin reinstalar.
2. **Sistema operativo:** elige **Ubuntu 24.04**. Si aparece la plantilla *Ubuntu 24.04 con Docker*, mejor: te ahorras el paso 3.2.
3. **Ubicación:** la más cercana a tus clientes (por ejemplo, Brasil o Estados Unidos para Colombia).
4. Define una **contraseña de root** fuerte (o agrega una llave SSH si sabes usarla).
5. Anota la **dirección IP** del VPS. La verás en el panel de Hostinger (hPanel → VPS).

## 2. Conectarte al VPS

Desde tu PC con Windows abre **PowerShell** y escribe (cambia la IP por la tuya):

```powershell
ssh root@123.45.67.89
```

La primera vez pregunta si confías en el servidor: escribe `yes`. Luego pide la contraseña de root (no se ve mientras escribes, es normal).

Todos los comandos siguientes se escriben **dentro del VPS**, salvo que se indique lo contrario.

## 3. Preparar el servidor (una sola vez)

### 3.1 Actualizar el sistema y la zona horaria

```bash
apt update && apt upgrade -y
timedatectl set-timezone America/Bogota
```

### 3.2 Instalar Docker (sáltalo si elegiste la plantilla con Docker)

```bash
curl -fsSL https://get.docker.com | sh
docker --version
```

### 3.3 Firewall: solo SSH y web

```bash
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443
ufw --force enable
```

Si además activas el firewall del hPanel, abre allí los mismos puertos: 22, 80 y 443.

### 3.4 Memoria de intercambio (recomendado)

Evita que un pico de memoria tumbe un bot:

```bash
fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
echo '/swapfile none swap sw 0 0' >> /etc/fstab
```

## 4. Subir el código al VPS

Elige **una** de las dos opciones.

### Opción A: con GitHub (recomendada: actualizar será un solo comando)

1. Sube el proyecto a un repositorio **privado** de GitHub (puedo ayudarte con esto).
2. En el VPS crea una llave para que el servidor pueda leer el repositorio:

   ```bash
   ssh-keygen -t ed25519 -f ~/.ssh/github -N ""
   cat ~/.ssh/github.pub
   ```

3. Copia el texto que aparece. En GitHub: repositorio → *Settings* → *Deploy keys* → *Add deploy key*, pégalo y guarda (**sin** marcar *Allow write access*).
4. De vuelta en el VPS (cambia `TU-USUARIO/TU-REPO`):

   ```bash
   printf 'Host github.com\n  IdentityFile ~/.ssh/github\n' >> ~/.ssh/config
   git clone git@github.com:TU-USUARIO/TU-REPO.git /opt/chatbot
   ```

### Opción B: sin GitHub (copiando un archivo)

En **tu PC**, en PowerShell, dentro de la carpeta del proyecto (solo incluye lo que esté guardado en un commit de git):

```powershell
git archive --format=tar.gz -o chatbot.tar.gz HEAD
scp chatbot.tar.gz root@123.45.67.89:/opt/
```

En el **VPS**:

```bash
mkdir -p /opt/chatbot && tar xzf /opt/chatbot.tar.gz -C /opt/chatbot && rm /opt/chatbot.tar.gz
```

Para actualizar más adelante repites estos mismos pasos y luego el paso 9.

## 5. Construir el bot e iniciar el proxy HTTPS (una sola vez)

```bash
cd /opt/chatbot/deploy
chmod +x *.sh
./actualizar.sh          # construye la imagen del bot (5–10 minutos la primera vez)
docker compose up -d     # inicia Caddy, el proxy HTTPS compartido
```

Opcional: en `deploy/Caddyfile` puedes quitar el `#` de la línea `email` y poner tu correo para recibir avisos sobre los certificados.

## 6. Apuntar el dominio del cliente al VPS

En el lugar donde esté el dominio del cliente (hPanel → Dominios → DNS, Cloudflare, GoDaddy…), crea un registro:

| Tipo | Nombre | Valor | TTL |
|---|---|---|---|
| A | `bot` | la IP de tu VPS | 3600 (o el que venga) |

Eso hace que `bot.dominiodelcliente.com` llegue a tu VPS. Puede tardar desde minutos hasta unas horas. Para comprobarlo, en tu PC:

```powershell
nslookup bot.dominiodelcliente.com
```

Cuando responda con la IP de tu VPS, sigue al paso 7.

> Si el cliente no tiene dominio, puedes usar subdominios de uno tuyo: `cliente1.tudominio.com`, `cliente2.tudominio.com`…

## 7. Crear el bot de un cliente

```bash
cd /opt/chatbot/deploy
./nuevo-cliente.sh tienda-ana bot.tiendaana.com ana@tiendaana.com
```

- `tienda-ana`: nombre interno (minúsculas, números y guiones).
- `bot.tiendaana.com`: el dominio del paso 6, sin `https://`.
- El correo es el usuario del panel. Si lo omites se usa `admin@` + el dominio.

El script genera el secreto de cifrado y una contraseña, arranca el bot y obtiene el certificado HTTPS. Al final muestra la dirección del panel, el usuario y la contraseña: **anótala y cámbiala al entrar**.

Después entra a `https://bot.tiendaana.com/admin` y sigue los pasos de configuración del README («Cómo se configura un cliente nuevo»): IA, negocio, catálogo, guardarraíles y canales.

## 8. Conectar WhatsApp

Desde el panel del cliente → **Canales**:

- **Dispositivo vinculado:** elige ese modo, guarda y escanea el QR con el WhatsApp del negocio (*Dispositivos vinculados*). Si el teléfono está en otro lugar, escribe el número con el indicativo (ej: 573001234567), pulsa **Obtener código** y en el teléfono entra a *Dispositivos vinculados → Vincular dispositivo → Vincular con el número de teléfono* para escribir el código de 8 caracteres. La sesión queda guardada en `data/whatsapp` y sobrevive a reinicios.
- **API oficial o coexistencia:** el panel muestra la **URL del webhook** (`https://bot.tiendaana.com/webhook/whatsapp`) y el token de verificación para pegarlos en Meta. El paso a paso está en la sección «WhatsApp: los tres modos» del README.

## 9. Actualizar los bots cuando haya mejoras

```bash
cd /opt/chatbot/deploy
./actualizar.sh               # todos los clientes
./actualizar.sh tienda-ana    # solo uno (útil para probar primero)
```

Descarga el código nuevo (opción A), reconstruye la imagen y reinicia los bots. Los datos no se tocan. Cada bot queda fuera de línea unos segundos.

> **Actualización a Baileys (sin Chromium):** después de esta actualización, cada bot que usaba el modo QR debe vincular su WhatsApp otra vez desde *Canales* (QR o código). Las conversaciones se conservan.

## 10. Copias de seguridad

### Manual

```bash
cd /opt/chatbot/deploy
./respaldar.sh               # todos
./respaldar.sh tienda-ana    # solo uno
```

Cada copia incluye **todo** el bot: base de datos, conversaciones, imágenes, sesión de WhatsApp y su `.env` (con el secreto que descifra las claves de API). Se guardan en `deploy/respaldos/` y se borran solas después de 14 días. Cada bot se detiene unos segundos mientras se copia.

### Automática cada noche (3:00 a. m.)

```bash
crontab -e
```

Si pregunta qué editor usar, elige `1` (nano). Agrega esta línea al final, guarda con `Ctrl+O`, `Enter` y sal con `Ctrl+X`:

```
0 3 * * * /opt/chatbot/deploy/respaldar.sh >> /var/log/chatbot-respaldo.log 2>&1
```

### Guarda copias fuera del VPS

Si el VPS se daña, las copias que están dentro se pierden con él. Descárgalas de vez en cuando a tu PC (PowerShell):

```powershell
scp -r root@123.45.67.89:/opt/chatbot/deploy/respaldos C:\Respaldos-bots
```

Hostinger también ofrece copias automáticas del VPS completo en el hPanel; actívalas si tu plan las incluye.

> Los respaldos contienen datos de clientes y claves: guárdalos en un lugar privado.

### Restaurar

```bash
./restaurar.sh tienda-ana respaldos/tienda-ana-2026-11-17_0300.tar.gz
```

Reemplaza los datos actuales del bot por los del respaldo.

## 11. Mudar un cliente a otro VPS

1. En el VPS viejo: `./respaldar.sh tienda-ana`.
2. Copia el archivo al VPS nuevo (ya preparado con los pasos 3 a 5):
   `scp respaldos/tienda-ana-FECHA.tar.gz root@IP-NUEVA:/root/`
3. En el VPS nuevo:
   `./restaurar.sh tienda-ana /root/tienda-ana-FECHA.tar.gz bot.tiendaana.com`
4. Cambia el registro DNS del dominio a la IP nueva (paso 6).
5. Cuando funcione en el nuevo, apaga el bot en el viejo:
   `docker compose -f clientes/tienda-ana/compose.yml down`.

---

## Comandos útiles

Todos se ejecutan dentro de `/opt/chatbot/deploy`.

| Para… | Comando |
|---|---|
| Ver los bots y su estado | `docker ps` |
| Ver la memoria que usa cada bot | `docker stats --no-stream` |
| Ver el registro de un bot en vivo | `docker logs -f --tail 100 bot-tienda-ana` (sal con `Ctrl+C`) |
| Reiniciar un bot | `docker restart bot-tienda-ana` |
| Recuperar la contraseña del panel | `docker exec bot-tienda-ana node dist/cli/reset-password.js correo@x.com NuevaClave123` |
| Ver las variables de un bot | `cat clientes/tienda-ana/.env` |
| Aplicar un cambio en el `.env` | `docker compose -f clientes/tienda-ana/compose.yml up -d` |
| Dar más memoria a un bot | agrega `MEMORIA=1g` a su `.env` y aplica el cambio (por defecto 512m) |
| Apagar un bot sin borrar sus datos | `docker compose -f clientes/tienda-ana/compose.yml down` |
| Volver a encenderlo | `docker compose -f clientes/tienda-ana/compose.yml up -d` |

### Eliminar un cliente por completo

Haz antes un respaldo. Esto **borra sus datos para siempre**:

```bash
./respaldar.sh tienda-ana
docker compose -f clientes/tienda-ana/compose.yml down -v
rm -r clientes/tienda-ana sites/tienda-ana.caddy
docker compose exec caddy caddy reload --config /etc/caddy/Caddyfile
```

## Problemas frecuentes

| Síntoma | Causa probable y solución |
|---|---|
| El navegador dice que la conexión no es segura o no abre | El DNS aún no apunta al VPS (revisa con `nslookup`) o los puertos 80/443 están cerrados en el firewall. Caddy reintenta solo; revisa con `docker compose logs caddy`. |
| Error 502 | El bot está arrancando o se cayó. Mira `docker logs --tail 50 bot-tienda-ana`. |
| WhatsApp se desconecta o el bot se reinicia solo | Revisa *Canales*: si dice que el código venció, pulsa *Reiniciar conexión*; si la sesión se cerró desde el teléfono, vincula de nuevo. Si no, puede faltar memoria. Revisa `docker stats --no-stream`; si está cerca del límite, sube `MEMORIA` en su `.env`. Si todo el VPS está lleno, pasa a un plan con más RAM. |
| Meta no verifica el webhook | Confirma que `https://dominio/admin` abre, que el token de verificación coincide y que el App Secret está en el panel. |
| Olvidaste la contraseña | Usa el comando «Recuperar la contraseña» de la tabla anterior. |
| Cambiaste `APP_SECRET` y las claves de API dejaron de funcionar | Vuelve a poner el valor anterior (está en los respaldos) o escribe de nuevo las claves en el panel. **No cambies `APP_SECRET` después de crear el bot.** |

## Qué hay en esta carpeta

| Archivo | Para qué sirve |
|---|---|
| `compose.yml`, `Caddyfile` | El proxy HTTPS compartido. |
| `nuevo-cliente.sh` | Crea y arranca el bot de un cliente. |
| `actualizar.sh` | Actualiza el código y reinicia los bots. |
| `respaldar.sh`, `restaurar.sh` | Copias de seguridad y restauración. |
| `clientes/<nombre>/` | Se crea en el servidor: `.env` y `compose.yml` de cada cliente. **No se sube a git** (tiene secretos). |
| `sites/<nombre>.caddy` | Se crea en el servidor: el dominio de cada cliente. |
