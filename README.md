# Chatbot IA — plantilla de asistente de ventas y atención

Asistente con IA para negocios, listo para usar con cualquier cliente: solo hay que **poner la API key del modelo de IA** y llenar los datos del negocio desde el panel.

- **Cualquier modelo de IA:** OpenAI, Anthropic Claude, Google Gemini, OpenRouter, Groq, DeepSeek, Mistral, xAI, Ollama (local) o cualquier servicio compatible con OpenAI.
- **Canales:** WhatsApp como **dispositivo vinculado** (QR o código de 8 caracteres, sin navegador), **API oficial (Cloud API)** o **coexistencia oficial** (API + app WhatsApp Business en el mismo número), **widget web** para cualquier sitio, **página de chat** compartible y **plugin de WordPress**.
- **Panel de administración** con usuarios: conversaciones en tiempo real (el equipo puede responder y tomar el control), catálogo con importación desde Excel/CSV e imágenes, base de conocimiento, clientes potenciales, consola de pruebas, registro de eventos y respaldos.
- **Guardarraíles** para que el bot no responda temas ajenos al negocio: modo estricto, filtro previo con IA, protección contra manipulación (*prompt injection*), palabras bloqueadas, enlaces solo a dominios autorizados y límites de mensajes por contacto.
- **Notas de voz, imágenes y archivos:** transcribe audios, entiende fotos y lee PDF, Word (.docx), Excel (.xlsx) y texto que envía el cliente, por WhatsApp, el chat web y la consola de pruebas. El contenido de los archivos pasa por los mismos filtros que los mensajes.
- **Respuesta con voz (opcional):** si el cliente envía una nota de voz, el bot puede responder con otra nota de voz usando OpenAI, Gemini o ElevenLabs. Si el negocio no tiene un servicio de voz, responde en texto. Se activa en *Comportamiento* y el servicio se elige en *Inteligencia artificial*. Con Gemini el audio se convierte con ffmpeg (incluido en la imagen de Docker).
- **Sin inventar:** el bot busca en el catálogo y la base de conocimiento antes de responder, y puede enviar la foto del producto.

---

## Inicio rápido (local)

Requisitos: **Node.js 22.13 o superior** (recomendado 24).

```bash
npm install
cp .env.example .env        # en Windows: copy .env.example .env
# Edita .env: como mínimo ADMIN_EMAIL, ADMIN_PASSWORD y AI_API_KEY
npm run build
npm start
```

Abre `http://localhost:3000/admin`, entra con el usuario de `.env` y sigue la lista de **Configuración inicial** de la pantalla de inicio.

> Si no defines `ADMIN_PASSWORD`, en el primer arranque se crea una contraseña temporal y se muestra en la consola.

Para desarrollar con recarga automática: `npm run dev`.

## Puesta en línea

### ¿Necesito contratar una base de datos? ¿Sirve Vercel?

**No necesitas contratar una base de datos aparte.** El proyecto ya trae la suya (SQLite): es un archivo (`data/chatbot.db`) que vive dentro del mismo servidor, junto con las fotos del catálogo y la sesión de WhatsApp. Lo único que exige es un servidor **encendido todo el tiempo** y con **disco que no se borre** entre reinicios.

**Vercel no sirve tal como está**, porque funciona distinto: no tiene un servidor encendido, sino funciones que se crean con cada visita y se apagan a los segundos, y su disco se borra. En Vercel:

- la base de datos y las fotos se perderían en cada despliegue o reinicio;
- el modo **dispositivo vinculado de WhatsApp es imposible** (necesita una conexión abierta las 24 horas);
- las respuestas en tiempo real del panel y la espera para agrupar mensajes seguidos dejan de funcionar bien.

Para usar Vercel habría que reescribir partes: base de datos externa (Turso, Supabase o Neon), almacenamiento de archivos externo (Vercel Blob) y renunciar al modo dispositivo vinculado. No vale la pena para este tipo de bot.

**Recomendado:**

| Opción | Para quién | Costo aproximado |
|---|---|---|
| **Railway** o **Render** con disco persistente | La más fácil: conectas el repositorio y listo. | Desde unos 5–7 USD/mes |
| **VPS** (Hostinger VPS, DigitalOcean, Contabo…) con Docker | Más control y varios clientes en un mismo servidor. | Desde unos 5 USD/mes |

Ambas sirven para los tres modos de WhatsApp, el widget y el panel. En Railway o Render va un bot por servicio; en un VPS caben varios clientes, cada uno con su propio bot y sus datos aparte (ver [deploy/GUIA-VPS.md](deploy/GUIA-VPS.md)).

### Con Docker (recomendado: VPS, Hostinger VPS, DigitalOcean, AWS, etc.)

**Guía paso a paso para un VPS con varios clientes, HTTPS automático y respaldos: [deploy/GUIA-VPS.md](deploy/GUIA-VPS.md).** Lo de abajo es la versión mínima para un solo bot.

```bash
cp .env.example .env   # completa PUBLIC_URL, APP_SECRET, ADMIN_*, AI_*
docker compose up -d --build
```

- Los datos (base de datos, imágenes, sesión de WhatsApp) quedan en el volumen `chatbot-data`.
- Pon delante un proxy con HTTPS (Caddy, Nginx, Traefik o el del proveedor) apuntando al puerto 3000. **WhatsApp Cloud API y el widget requieren HTTPS.**

### En plataformas tipo Railway, Render o Fly.io

Comando de compilación `npm ci && npm run build`, comando de inicio `npm start`, y un **disco persistente** montado en `DATA_DIR` (por ejemplo `/app/data`). Sin disco persistente se pierden la base de datos y las imágenes en cada despliegue.

### Variables importantes

| Variable | Para qué sirve |
|---|---|
| `PUBLIC_URL` | URL pública https. Necesaria para el webhook de WhatsApp y para enviar imágenes. |
| `APP_SECRET` | Cifra las API keys guardadas. Genera uno largo y **no lo cambies** después (si no lo defines se crea `data/.secret`). |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | Primer administrador del panel. |
| `AI_PROVIDER` / `AI_API_KEY` / `AI_MODEL` | Modelo de IA (también configurable desde el panel). `AI_API_KEY` es la clave de `AI_PROVIDER`; si en el panel eliges otro proveedor o guardas una clave, manda el panel. |
| `SEED_DIR` | Plantilla que se carga en el primer arranque (`config/seed` o `examples/agencia-marketing`). |
| `TRUST_PROXY` | Cantidad de proxies delante del bot: `1` con solo Nginx o Caddy, `2` si además pasa por el proxy de Cloudflare. Así los límites por IP cuentan por visitante. |

Todas las opciones están comentadas en [`.env.example`](.env.example).

---

## Cómo se configura un cliente nuevo

1. **Inteligencia artificial:** elige el proveedor, pega la API key y pulsa *Probar conexión*.
2. **Negocio:** nombre, descripción, sedes, horarios, medios de pago, envíos, **reglas del negocio** (crédito, garantías, qué no prometer) y asesores con su WhatsApp.
3. **Catálogo:** importa un Excel/CSV (columnas: `nombre`, `categoria`, `marca`, `precio`, `moneda`, `descripcion`, `etiquetas`, `imagen`, `url`, `sku`, `disponible`, `activo`). Luego usa **Subir imágenes** para cargar muchas fotos a la vez: se asignan solas al producto cuyo nombre se parezca al nombre del archivo.
4. **Base de conocimiento:** preguntas frecuentes, políticas y procesos.
5. **Asistente:** nombre, tono, bienvenida, opciones del menú y cómo derivar a un asesor.
6. **Guardarraíles:** nivel de restricción, temas permitidos o prohibidos y límites.
7. **Probar el bot:** conversa como si fueras el cliente y revisa qué hizo en cada paso.
8. **Canales:** conecta WhatsApp y/o publica el widget.

**Clonar para otro cliente:** en *Cuenta y equipo → Respaldo* descarga un archivo con toda la configuración, el catálogo y la base de conocimiento (sin API keys) y restáuralo en otra instalación. También puedes crear una carpeta como `examples/agencia-marketing` (`config.json`, `catalog.csv`, `knowledge.json`, `images/`) y arrancar con `SEED_DIR` apuntando a ella. Guarda las plantillas de clientes reales en `clientes/`: esa carpeta está en `.gitignore` y no se sube al repositorio.

## Proveedores de IA

| Proveedor | Ejemplos de modelo | Notas |
|---|---|---|
| OpenAI | `gpt-4.1-mini`, `gpt-4o-mini` | Transcribe audios. |
| Anthropic (Claude) | `claude-haiku-5-5`, `claude-sonnet-5-5` | Para audios configura OpenAI, Groq o Gemini en *Transcripción*. |
| Google Gemini | `gemini-2.5-flash` | Transcribe audios. |
| OpenRouter | `openai/gpt-4.1-mini`, `anthropic/claude-haiku-5-5`… | Cientos de modelos con una sola key. |
| Groq | `llama-3.3-70b-versatile` | Muy rápido; transcripción Whisper económica. |
| DeepSeek, Mistral, xAI | `deepseek-chat`, `mistral-small-latest`, `grok-3-mini` | |
| Ollama | `llama3.1`, `qwen2.5` | Modelos locales, sin API key (`AI_BASE_URL=http://host:11434/v1`). |
| Compatible con OpenAI | — | Cualquier servidor con `/v1/chat/completions` y herramientas. |

En el panel, el selector de modelo consulta la lista real de tu cuenta con la API key guardada (se actualiza cada hora o con el botón de actualizar). Si la consulta falla, muestra estas sugerencias y siempre puedes escribir otro nombre. Cada proveedor guarda su propia clave, así que puedes cambiar de uno a otro sin volver a pegarlas. El modelo debe soportar **herramientas (function calling)**: en OpenRouter los que no las admiten aparecen marcados.

## WhatsApp: los tres modos

| Modo | Cuándo usarlo | Qué necesitas |
|---|---|---|
| **Dispositivo vinculado** | Para empezar rápido o con poco volumen. No es oficial: WhatsApp puede bloquear números con uso abusivo. | En *Canales*, escanear el QR o pedir un código de 8 caracteres con el número del negocio y escribirlo en el teléfono (*Dispositivos vinculados → Vincular con el número de teléfono*). Usa [Baileys](https://github.com/WhiskeySockets/Baileys): no abre ningún navegador. |
| **API oficial (Cloud API)** | Volumen alto, estabilidad, botones interactivos. El número queda dedicado a la API. | App de Meta con WhatsApp, Phone Number ID, token permanente, App Secret y webhook. |
| **Coexistencia oficial** | El negocio quiere seguir usando la app **WhatsApp Business** en el celular y además tener el bot en el mismo número. | Igual que la API oficial, conectando el número existente mediante *Embedded Signup*. Suscribe el webhook a `messages` y `smb_message_echoes`. |

**Configurar el webhook en Meta** (modos API y coexistencia):

1. En *Canales* copia la **URL del webhook** (`https://TU-DOMINIO/webhook/whatsapp`) y el **token de verificación**.
2. En developers.facebook.com → tu app → WhatsApp → Configuración → Webhook, pégalos y verifica.
3. Suscríbete a `messages` (y a `smb_message_echoes` si usas coexistencia).
4. Pega el **App Secret** en el panel: con él se rechazan los webhooks que no vienen de Meta.

**Atención humana:** cuando alguien del equipo responde desde el panel, desde el teléfono vinculado o desde la app WhatsApp Business (coexistencia), el bot se pausa en esa conversación durante las horas configuradas. Desde *Conversaciones* puedes pausarlo o reactivarlo cuando quieras.

## Widget web y WordPress

- **Cualquier sitio:** pega antes de `</body>` el código que aparece en *Canales*:
  ```html
  <script src="https://TU-DOMINIO/widget.js" data-key="pk_..." async></script>
  ```
  Opciones: `data-position="left"`, `data-color="#ff0066"`, `data-open="true"`, `data-name="Nombre del cliente"`, `data-mode="inline" data-target="#contenedor"`. También puedes controlarlo desde JavaScript: `ChatbotIA.open()`, `ChatbotIA.send('Hola')`.
- **Página de chat:** `https://TU-DOMINIO/chat` (para redes, correos o un QR) o en un iframe con `/chat?embed=1`.
- **WordPress:** comprime la carpeta [`wordpress-plugin/chatbot-ia`](wordpress-plugin/chatbot-ia) en un .zip, súbelo en *Plugins → Añadir nuevo* y configúralo en *Ajustes → Chatbot IA*. Incluye botón flotante, shortcode `[chatbot_ia]`, bloque para el editor, opciones de visibilidad por página y prueba de conexión.
- **Seguridad:** en *Canales → Dominios autorizados* limita qué sitios pueden usar tu widget.

## Estructura del proyecto

```
src/
  ai/              Proveedores de IA (OpenAI y compatibles, Anthropic, Gemini) y transcripción
  bot/             Motor de conversación, agente con herramientas, prompt y guardarraíles
  catalog/         Catálogo, importación Excel/CSV e imágenes
  channels/        WhatsApp (Baileys), Cloud API / coexistencia y gestor de canales
  conversations/   Conversaciones, mensajes, clientes potenciales y registro
  knowledge/       Base de conocimiento
  server/          API HTTP, autenticación y rutas del panel, widget y webhook
  settings/        Esquemas de configuración, almacenamiento cifrado, respaldos y plantillas
web/
  admin/           Panel de administración (TypeScript, sin frameworks)
  widget/          Widget incrustable
  chat/            Página de chat pública
config/seed/       Plantilla genérica que se carga en el primer arranque
examples/          Plantillas de ejemplo (ej: agencia de marketing y publicidad)
wordpress-plugin/  Plugin de WordPress
tests/             Pruebas automáticas (unitarias y de extremo a extremo con IA simulada)
```

## Comandos

| Comando | Qué hace |
|---|---|
| `npm run dev` | Desarrollo con recarga automática. |
| `npm run build` | Compila servidor, panel y widget en `dist/`. |
| `npm start` | Inicia en producción. |
| `npm test` | Ejecuta las pruebas (no gasta créditos de IA: usa un modelo simulado). |
| `npm run typecheck` | Revisa los tipos de TypeScript. |
| `npm run admin:reset-password -- correo@x.com NuevaClave` | Recupera o crea un administrador (en producción: `node dist/cli/reset-password.js correo@x.com NuevaClave`). |

## Seguridad y privacidad

- Las API keys y tokens se guardan **cifrados** (AES-256-GCM) y nunca se devuelven al panel.
- Contraseñas con *scrypt*, sesiones con cookie `httpOnly`, protección CSRF y límite de intentos de inicio de sesión.
- Los webhooks de Meta se verifican con la firma `X-Hub-Signature-256`.
- Los archivos que envían los clientes (audios, fotos, documentos) solo se ven desde el panel con sesión iniciada. En el chat web se aceptan hasta 10 MB por archivo y 8 archivos por minuto.
- Las conversaciones contienen datos personales: informa a los usuarios según la ley de protección de datos de tu país (en Colombia, Ley 1581 de 2012) y protege el acceso al servidor.

## Limitaciones conocidas

- Pensado para **una instancia por negocio** (SQLite). Para varios negocios, despliega una instancia por cliente.
- El modo dispositivo vinculado usa el mismo protocolo que WhatsApp Web; si WhatsApp lo cambia, puede fallar hasta que se actualice `baileys` (`npm update baileys`).
- Al pasar de la versión con Chromium a Baileys, cada número vinculado debe vincularse otra vez (QR o código). El historial de conversaciones se conserva.
- No lee archivos .doc, .xls, PowerPoint ni PDF escaneados (sin texto): el bot pide que lo envíen en otro formato o como foto. Los videos no se analizan.
