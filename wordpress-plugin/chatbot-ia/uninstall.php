<?php
/**
 * Limpieza al desinstalar el plugin.
 *
 * @package ChatbotIA
 */

if ( ! defined( 'WP_UNINSTALL_PLUGIN' ) ) {
	exit;
}

delete_option( 'chatbot_ia_settings' );
