<?php
/**
 * Plugin Name:       Chatbot IA
 * Description:       Conecta tu sitio WordPress con tu asistente de ventas y atención con IA: botón de chat flotante, shortcode y bloque para incrustar el chat.
 * Version:           1.0.0
 * Requires at least: 6.0
 * Requires PHP:      7.4
 * Author:            Chatbot IA
 * License:           GPL-2.0-or-later
 * License URI:       https://www.gnu.org/licenses/gpl-2.0.html
 * Text Domain:       chatbot-ia
 *
 * @package ChatbotIA
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

define( 'CHATBOT_IA_VERSION', '1.0.0' );
define( 'CHATBOT_IA_OPTION', 'chatbot_ia_settings' );

/**
 * Valores por defecto de la configuración.
 *
 * @return array
 */
function chatbot_ia_defaults() {
	return array(
		'server_url'    => '',
		'public_key'    => '',
		'enabled'       => 1,
		'position'      => '',
		'color'         => '',
		'open_on_load'  => 0,
		'pass_username' => 0,
		'visibility'    => 'all',
		'page_ids'      => '',
		'hide_admins'   => 0,
	);
}

/**
 * Configuración guardada combinada con los valores por defecto.
 *
 * @return array
 */
function chatbot_ia_get_settings() {
	$saved = get_option( CHATBOT_IA_OPTION, array() );
	return wp_parse_args( is_array( $saved ) ? $saved : array(), chatbot_ia_defaults() );
}

/**
 * URL del servidor sin barra final.
 *
 * @return string
 */
function chatbot_ia_server_url() {
	$settings = chatbot_ia_get_settings();
	return untrailingslashit( esc_url_raw( $settings['server_url'] ) );
}

/**
 * Indica si el plugin tiene lo mínimo para funcionar.
 *
 * @return bool
 */
function chatbot_ia_is_configured() {
	$settings = chatbot_ia_get_settings();
	return '' !== chatbot_ia_server_url() && '' !== $settings['public_key'];
}

// ---------------------------------------------------------------------------
// Ajustes en el administrador.
// ---------------------------------------------------------------------------

add_action( 'admin_menu', 'chatbot_ia_admin_menu' );
/**
 * Registra la página de ajustes.
 */
function chatbot_ia_admin_menu() {
	add_options_page(
		__( 'Chatbot IA', 'chatbot-ia' ),
		__( 'Chatbot IA', 'chatbot-ia' ),
		'manage_options',
		'chatbot-ia',
		'chatbot_ia_render_settings_page'
	);
}

add_filter( 'plugin_action_links_' . plugin_basename( __FILE__ ), 'chatbot_ia_action_links' );
/**
 * Enlace "Ajustes" en la lista de plugins.
 *
 * @param array $links Enlaces existentes.
 * @return array
 */
function chatbot_ia_action_links( $links ) {
	$url = admin_url( 'options-general.php?page=chatbot-ia' );
	array_unshift( $links, '<a href="' . esc_url( $url ) . '">' . esc_html__( 'Ajustes', 'chatbot-ia' ) . '</a>' );
	return $links;
}

add_action( 'admin_init', 'chatbot_ia_register_settings' );
/**
 * Registra la opción con su función de saneamiento.
 */
function chatbot_ia_register_settings() {
	register_setting(
		'chatbot_ia',
		CHATBOT_IA_OPTION,
		array(
			'type'              => 'array',
			'sanitize_callback' => 'chatbot_ia_sanitize_settings',
			'default'           => chatbot_ia_defaults(),
		)
	);
}

/**
 * Sanea los valores enviados desde el formulario.
 *
 * @param array $input Datos del formulario.
 * @return array
 */
function chatbot_ia_sanitize_settings( $input ) {
	$input = is_array( $input ) ? $input : array();
	$out   = chatbot_ia_defaults();

	$url = isset( $input['server_url'] ) ? esc_url_raw( trim( wp_unslash( $input['server_url'] ) ), array( 'https', 'http' ) ) : '';
	if ( $url && 0 !== strpos( $url, 'https://' ) && false === strpos( $url, '://localhost' ) && false === strpos( $url, '://127.0.0.1' ) ) {
		add_settings_error( CHATBOT_IA_OPTION, 'chatbot_ia_https', __( 'La URL del servidor debería usar https:// para que el chat funcione en tu sitio.', 'chatbot-ia' ), 'warning' );
	}
	$out['server_url'] = untrailingslashit( $url );

	$key = isset( $input['public_key'] ) ? sanitize_text_field( wp_unslash( $input['public_key'] ) ) : '';
	if ( $key && ! preg_match( '/^pk_[A-Za-z0-9_-]{8,64}$/', $key ) ) {
		add_settings_error( CHATBOT_IA_OPTION, 'chatbot_ia_key', __( 'La clave pública no tiene el formato esperado (pk_…). Cópiala desde el panel del chatbot → Canales.', 'chatbot-ia' ) );
		$key = '';
	}
	$out['public_key'] = $key;

	$out['enabled']       = empty( $input['enabled'] ) ? 0 : 1;
	$out['open_on_load']  = empty( $input['open_on_load'] ) ? 0 : 1;
	$out['pass_username'] = empty( $input['pass_username'] ) ? 0 : 1;
	$out['hide_admins']   = empty( $input['hide_admins'] ) ? 0 : 1;
	$out['position']      = isset( $input['position'] ) && in_array( $input['position'], array( 'left', 'right' ), true ) ? $input['position'] : '';
	$color                = isset( $input['color'] ) ? sanitize_hex_color( wp_unslash( $input['color'] ) ) : '';
	$out['color']         = $color ? $color : '';
	$out['visibility']    = isset( $input['visibility'] ) && in_array( $input['visibility'], array( 'all', 'only', 'except' ), true ) ? $input['visibility'] : 'all';
	$ids                  = isset( $input['page_ids'] ) ? wp_unslash( $input['page_ids'] ) : '';
	$out['page_ids']      = implode( ',', array_filter( array_map( 'absint', explode( ',', (string) $ids ) ) ) );

	return $out;
}

/**
 * Pinta la página de ajustes.
 */
function chatbot_ia_render_settings_page() {
	if ( ! current_user_can( 'manage_options' ) ) {
		return;
	}
	$s    = chatbot_ia_get_settings();
	$name = CHATBOT_IA_OPTION;
	?>
	<div class="wrap">
		<h1><?php esc_html_e( 'Chatbot IA', 'chatbot-ia' ); ?></h1>
		<p><?php esc_html_e( 'Conecta este sitio con tu asistente. Encontrarás la URL del servidor y la clave pública en el panel del chatbot → Canales → Chat web.', 'chatbot-ia' ); ?></p>
		<?php settings_errors( CHATBOT_IA_OPTION ); ?>
		<form method="post" action="options.php">
			<?php settings_fields( 'chatbot_ia' ); ?>
			<table class="form-table" role="presentation">
				<tr>
					<th scope="row"><label for="chatbot-ia-url"><?php esc_html_e( 'URL del servidor', 'chatbot-ia' ); ?></label></th>
					<td>
						<input type="url" id="chatbot-ia-url" class="regular-text" name="<?php echo esc_attr( $name ); ?>[server_url]" value="<?php echo esc_attr( $s['server_url'] ); ?>" placeholder="https://bot.midominio.com" required>
					</td>
				</tr>
				<tr>
					<th scope="row"><label for="chatbot-ia-key"><?php esc_html_e( 'Clave pública', 'chatbot-ia' ); ?></label></th>
					<td>
						<input type="text" id="chatbot-ia-key" class="regular-text code" name="<?php echo esc_attr( $name ); ?>[public_key]" value="<?php echo esc_attr( $s['public_key'] ); ?>" placeholder="pk_…" autocomplete="off">
						<p class="description"><?php esc_html_e( 'Es pública: identifica tu chat, no da acceso al panel.', 'chatbot-ia' ); ?></p>
					</td>
				</tr>
				<tr>
					<th scope="row"><?php esc_html_e( 'Botón flotante', 'chatbot-ia' ); ?></th>
					<td>
						<label><input type="checkbox" name="<?php echo esc_attr( $name ); ?>[enabled]" value="1" <?php checked( $s['enabled'], 1 ); ?>> <?php esc_html_e( 'Mostrar el botón de chat en el sitio', 'chatbot-ia' ); ?></label><br>
						<label><input type="checkbox" name="<?php echo esc_attr( $name ); ?>[open_on_load]" value="1" <?php checked( $s['open_on_load'], 1 ); ?>> <?php esc_html_e( 'Abrir el chat automáticamente', 'chatbot-ia' ); ?></label><br>
						<label><input type="checkbox" name="<?php echo esc_attr( $name ); ?>[pass_username]" value="1" <?php checked( $s['pass_username'], 1 ); ?>> <?php esc_html_e( 'Enviar el nombre del usuario conectado al bot', 'chatbot-ia' ); ?></label><br>
						<label><input type="checkbox" name="<?php echo esc_attr( $name ); ?>[hide_admins]" value="1" <?php checked( $s['hide_admins'], 1 ); ?>> <?php esc_html_e( 'Ocultar para administradores', 'chatbot-ia' ); ?></label>
					</td>
				</tr>
				<tr>
					<th scope="row"><label for="chatbot-ia-position"><?php esc_html_e( 'Posición', 'chatbot-ia' ); ?></label></th>
					<td>
						<select id="chatbot-ia-position" name="<?php echo esc_attr( $name ); ?>[position]">
							<option value="" <?php selected( $s['position'], '' ); ?>><?php esc_html_e( 'La configurada en el panel', 'chatbot-ia' ); ?></option>
							<option value="right" <?php selected( $s['position'], 'right' ); ?>><?php esc_html_e( 'Abajo a la derecha', 'chatbot-ia' ); ?></option>
							<option value="left" <?php selected( $s['position'], 'left' ); ?>><?php esc_html_e( 'Abajo a la izquierda', 'chatbot-ia' ); ?></option>
						</select>
					</td>
				</tr>
				<tr>
					<th scope="row"><label for="chatbot-ia-color"><?php esc_html_e( 'Color (opcional)', 'chatbot-ia' ); ?></label></th>
					<td><input type="text" id="chatbot-ia-color" name="<?php echo esc_attr( $name ); ?>[color]" value="<?php echo esc_attr( $s['color'] ); ?>" placeholder="#4f46e5" pattern="#[0-9a-fA-F]{6}"></td>
				</tr>
				<tr>
					<th scope="row"><label for="chatbot-ia-visibility"><?php esc_html_e( 'Dónde mostrarlo', 'chatbot-ia' ); ?></label></th>
					<td>
						<select id="chatbot-ia-visibility" name="<?php echo esc_attr( $name ); ?>[visibility]">
							<option value="all" <?php selected( $s['visibility'], 'all' ); ?>><?php esc_html_e( 'En todo el sitio', 'chatbot-ia' ); ?></option>
							<option value="only" <?php selected( $s['visibility'], 'only' ); ?>><?php esc_html_e( 'Solo en estas páginas', 'chatbot-ia' ); ?></option>
							<option value="except" <?php selected( $s['visibility'], 'except' ); ?>><?php esc_html_e( 'En todas excepto estas páginas', 'chatbot-ia' ); ?></option>
						</select>
						<p><input type="text" class="regular-text" name="<?php echo esc_attr( $name ); ?>[page_ids]" value="<?php echo esc_attr( $s['page_ids'] ); ?>" placeholder="12, 45, 78"></p>
						<p class="description"><?php esc_html_e( 'IDs de páginas o entradas separados por coma.', 'chatbot-ia' ); ?></p>
					</td>
				</tr>
			</table>
			<?php submit_button(); ?>
		</form>

		<hr>
		<h2><?php esc_html_e( 'Probar conexión', 'chatbot-ia' ); ?></h2>
		<p>
			<button type="button" class="button" id="chatbot-ia-test"><?php esc_html_e( 'Probar conexión con el servidor', 'chatbot-ia' ); ?></button>
			<span id="chatbot-ia-test-result" style="margin-left:8px"></span>
		</p>

		<h2><?php esc_html_e( 'Incrustar el chat en una página', 'chatbot-ia' ); ?></h2>
		<p><?php esc_html_e( 'Usa el bloque "Chatbot IA" o este shortcode en cualquier página o entrada:', 'chatbot-ia' ); ?></p>
		<p><code>[chatbot_ia height="620"]</code></p>
	</div>
	<script>
	( function () {
		var btn = document.getElementById( 'chatbot-ia-test' );
		var out = document.getElementById( 'chatbot-ia-test-result' );
		btn.addEventListener( 'click', function () {
			out.textContent = <?php echo wp_json_encode( __( 'Probando…', 'chatbot-ia' ) ); ?>;
			var body = new FormData();
			body.append( 'action', 'chatbot_ia_test' );
			body.append( '_ajax_nonce', <?php echo wp_json_encode( wp_create_nonce( 'chatbot_ia_test' ) ); ?> );
			fetch( ajaxurl, { method: 'POST', body: body, credentials: 'same-origin' } )
				.then( function ( r ) { return r.json(); } )
				.then( function ( r ) { out.textContent = r.data && r.data.message ? r.data.message : ( r.success ? 'OK' : 'Error' ); out.style.color = r.success ? '#008a20' : '#d63638'; } )
				.catch( function () { out.textContent = 'Error'; out.style.color = '#d63638'; } );
		} );
	} )();
	</script>
	<?php
}

add_action( 'wp_ajax_chatbot_ia_test', 'chatbot_ia_ajax_test' );
/**
 * Prueba la conexión desde el servidor de WordPress (evita problemas de CORS).
 */
function chatbot_ia_ajax_test() {
	check_ajax_referer( 'chatbot_ia_test' );
	if ( ! current_user_can( 'manage_options' ) ) {
		wp_send_json_error( array( 'message' => __( 'Sin permisos.', 'chatbot-ia' ) ), 403 );
	}
	if ( ! chatbot_ia_is_configured() ) {
		wp_send_json_error( array( 'message' => __( 'Guarda primero la URL del servidor y la clave pública.', 'chatbot-ia' ) ) );
	}
	$settings = chatbot_ia_get_settings();
	$url      = add_query_arg( 'key', rawurlencode( $settings['public_key'] ), chatbot_ia_server_url() . '/api/widget/config' );
	$response = wp_remote_get(
		$url,
		array(
			'timeout' => 10,
			'headers' => array( 'Origin' => home_url() ),
		)
	);
	if ( is_wp_error( $response ) ) {
		wp_send_json_error( array( 'message' => sprintf( /* translators: %s: error */ __( 'No se pudo conectar: %s', 'chatbot-ia' ), $response->get_error_message() ) ) );
	}
	$code = wp_remote_retrieve_response_code( $response );
	$data = json_decode( wp_remote_retrieve_body( $response ), true );
	if ( 200 === $code && is_array( $data ) ) {
		/* translators: %s: chat title */
		wp_send_json_success( array( 'message' => sprintf( __( '✓ Conectado con "%s".', 'chatbot-ia' ), isset( $data['title'] ) ? sanitize_text_field( $data['title'] ) : '' ) ) );
	}
	$error = is_array( $data ) && isset( $data['error'] ) ? sanitize_text_field( $data['error'] ) : 'HTTP ' . $code;
	if ( 403 === $code ) {
		$error .= ' ' . __( 'Agrega este dominio en el panel → Canales → Dominios autorizados.', 'chatbot-ia' );
	}
	wp_send_json_error( array( 'message' => $error ) );
}

add_action( 'admin_notices', 'chatbot_ia_admin_notice' );
/**
 * Aviso si falta configurar el plugin.
 */
function chatbot_ia_admin_notice() {
	if ( chatbot_ia_is_configured() || ! current_user_can( 'manage_options' ) ) {
		return;
	}
	$screen = get_current_screen();
	if ( $screen && 'settings_page_chatbot-ia' === $screen->id ) {
		return;
	}
	printf(
		'<div class="notice notice-warning"><p>%s <a href="%s">%s</a></p></div>',
		esc_html__( 'Chatbot IA necesita la URL del servidor y la clave pública para mostrarse.', 'chatbot-ia' ),
		esc_url( admin_url( 'options-general.php?page=chatbot-ia' ) ),
		esc_html__( 'Configurar ahora', 'chatbot-ia' )
	);
}

// ---------------------------------------------------------------------------
// Sitio público: botón flotante.
// ---------------------------------------------------------------------------

/**
 * Decide si se muestra el botón flotante en la página actual.
 *
 * @return bool
 */
function chatbot_ia_should_render() {
	$s = chatbot_ia_get_settings();
	if ( ! $s['enabled'] || ! chatbot_ia_is_configured() || is_admin() ) {
		return false;
	}
	if ( $s['hide_admins'] && current_user_can( 'manage_options' ) ) {
		return false;
	}
	if ( 'all' !== $s['visibility'] && '' !== $s['page_ids'] ) {
		$ids     = array_map( 'absint', explode( ',', $s['page_ids'] ) );
		$current = get_queried_object_id();
		$listed  = $current && in_array( $current, $ids, true );
		if ( ( 'only' === $s['visibility'] && ! $listed ) || ( 'except' === $s['visibility'] && $listed ) ) {
			return false;
		}
	}
	return (bool) apply_filters( 'chatbot_ia_should_render', true );
}

add_action( 'wp_enqueue_scripts', 'chatbot_ia_enqueue' );
/**
 * Encola el script del widget.
 */
function chatbot_ia_enqueue() {
	if ( ! chatbot_ia_should_render() ) {
		return;
	}
	wp_enqueue_script(
		'chatbot-ia-widget',
		chatbot_ia_server_url() . '/widget.js',
		array(),
		null, // El servidor controla la versión y la caché.
		array(
			'in_footer' => true,
			'strategy'  => 'async',
		)
	);
}

add_filter( 'script_loader_tag', 'chatbot_ia_script_attributes', 10, 2 );
/**
 * Agrega los atributos data-* que necesita el widget.
 *
 * @param string $tag    Etiqueta <script>.
 * @param string $handle Identificador del script.
 * @return string
 */
function chatbot_ia_script_attributes( $tag, $handle ) {
	if ( 'chatbot-ia-widget' !== $handle ) {
		return $tag;
	}
	$s     = chatbot_ia_get_settings();
	$attrs = array( 'data-key' => $s['public_key'] );
	if ( $s['position'] ) {
		$attrs['data-position'] = $s['position'];
	}
	if ( $s['color'] ) {
		$attrs['data-color'] = $s['color'];
	}
	if ( $s['open_on_load'] ) {
		$attrs['data-open'] = 'true';
	}
	if ( $s['pass_username'] && is_user_logged_in() ) {
		$attrs['data-name'] = wp_get_current_user()->display_name;
	}
	$html = '';
	foreach ( $attrs as $attr => $value ) {
		$html .= sprintf( ' %s="%s"', esc_attr( $attr ), esc_attr( $value ) );
	}
	return str_replace( ' src=', $html . ' src=', $tag );
}

// ---------------------------------------------------------------------------
// Shortcode y bloque: chat incrustado (iframe aislado).
// ---------------------------------------------------------------------------

/**
 * HTML del chat incrustado.
 *
 * @param array $atts Atributos (height, width).
 * @return string
 */
function chatbot_ia_embed_html( $atts ) {
	if ( ! chatbot_ia_is_configured() ) {
		return current_user_can( 'manage_options' ) ? '<p><em>' . esc_html__( 'Chatbot IA: configura el plugin en Ajustes → Chatbot IA.', 'chatbot-ia' ) . '</em></p>' : '';
	}
	$atts   = shortcode_atts(
		array(
			'height' => '620',
			'width'  => '100%',
		),
		$atts,
		'chatbot_ia'
	);
	$height = max( 320, absint( $atts['height'] ) );
	$width  = preg_match( '/^\d+(px|%)?$/', (string) $atts['width'] ) ? $atts['width'] : '100%';
	$src    = chatbot_ia_server_url() . '/chat?embed=1';
	return sprintf(
		'<div class="chatbot-ia-embed" style="max-width:%1$s"><iframe src="%2$s" title="%3$s" loading="lazy" style="width:100%%;height:%4$dpx;border:0;border-radius:16px;box-shadow:0 4px 24px rgba(0,0,0,.08)" allow="clipboard-write"></iframe></div>',
		esc_attr( $width ),
		esc_url( $src ),
		esc_attr__( 'Chat con el asistente', 'chatbot-ia' ),
		$height
	);
}

add_shortcode( 'chatbot_ia', 'chatbot_ia_embed_html' );

add_action( 'init', 'chatbot_ia_register_block' );
/**
 * Bloque dinámico sencillo para el editor (sin compilación).
 */
function chatbot_ia_register_block() {
	if ( ! function_exists( 'register_block_type' ) ) {
		return;
	}
	wp_register_script(
		'chatbot-ia-block',
		plugins_url( 'block.js', __FILE__ ),
		array( 'wp-blocks', 'wp-element', 'wp-components', 'wp-block-editor', 'wp-i18n' ),
		CHATBOT_IA_VERSION,
		true
	);
	register_block_type(
		'chatbot-ia/chat',
		array(
			'editor_script'   => 'chatbot-ia-block',
			'render_callback' => 'chatbot_ia_embed_html',
			'attributes'      => array(
				'height' => array(
					'type'    => 'number',
					'default' => 620,
				),
			),
		)
	);
}
