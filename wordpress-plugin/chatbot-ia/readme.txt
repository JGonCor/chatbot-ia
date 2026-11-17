=== Chatbot IA ===
Contributors: chatbotia
Tags: chatbot, chat, inteligencia artificial, whatsapp, atención al cliente
Requires at least: 6.0
Tested up to: 6.8
Requires PHP: 7.4
Stable tag: 1.0.0
License: GPLv2 or later
License URI: https://www.gnu.org/licenses/gpl-2.0.html

Conecta tu sitio con tu asistente de ventas y atención con IA (el servidor Chatbot IA).

== Description ==

Este plugin muestra en tu sitio el chat del asistente que administras desde tu propio servidor Chatbot IA:

* Botón de chat flotante en todo el sitio o solo en algunas páginas.
* Shortcode `[chatbot_ia height="620"]` y bloque "Chatbot IA" para incrustar el chat dentro de una página.
* Opción para enviar al bot el nombre del usuario conectado.
* Botón para probar la conexión con el servidor.

El plugin no guarda conversaciones en WordPress: todo se gestiona desde el panel del chatbot (catálogo, guardarraíles, conversaciones y clientes potenciales).

== Installation ==

1. Comprime la carpeta `chatbot-ia` en un archivo .zip (o usa el .zip incluido).
2. En WordPress ve a Plugins → Añadir nuevo → Subir plugin, sube el .zip y actívalo.
3. Ve a Ajustes → Chatbot IA y pega la URL de tu servidor y la clave pública (panel del chatbot → Canales → Chat web).
4. En el panel del chatbot agrega el dominio de tu sitio en "Dominios autorizados".
5. Pulsa "Probar conexión".

== Frequently Asked Questions ==

= ¿Dónde se configura lo que responde el bot? =

En el panel de administración de tu servidor Chatbot IA (`https://tu-servidor/admin`).

= El chat no aparece =

Revisa que la URL use https, que la clave sea correcta y que el dominio esté autorizado en el panel. Si usas un plugin de caché, vacíala.

== Changelog ==

= 1.0.0 =
* Primera versión: botón flotante, shortcode, bloque y prueba de conexión.
