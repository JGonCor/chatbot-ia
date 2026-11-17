/* Bloque "Chatbot IA" para el editor de WordPress (sin compilación). */
( function ( blocks, element, components, blockEditor, i18n ) {
	var el = element.createElement;
	var __ = i18n.__;

	blocks.registerBlockType( 'chatbot-ia/chat', {
		apiVersion: 2,
		title: __( 'Chatbot IA', 'chatbot-ia' ),
		description: __( 'Muestra el chat del asistente dentro de la página.', 'chatbot-ia' ),
		icon: 'format-chat',
		category: 'widgets',
		attributes: { height: { type: 'number', default: 620 } },
		edit: function ( props ) {
			var blockProps = blockEditor.useBlockProps( {
				style: { border: '1px dashed #c3c4c7', borderRadius: '12px', padding: '24px', textAlign: 'center' },
			} );
			return el(
				element.Fragment,
				null,
				el(
					blockEditor.InspectorControls,
					null,
					el(
						components.PanelBody,
						{ title: __( 'Ajustes', 'chatbot-ia' ) },
						el( components.RangeControl, {
							label: __( 'Alto (px)', 'chatbot-ia' ),
							min: 320,
							max: 1000,
							value: props.attributes.height,
							onChange: function ( v ) {
								props.setAttributes( { height: v } );
							},
						} )
					)
				),
				el(
					'div',
					blockProps,
					el( 'strong', null, '💬 ' + __( 'Chatbot IA', 'chatbot-ia' ) ),
					el( 'p', null, __( 'El chat se mostrará aquí en la página publicada.', 'chatbot-ia' ) + ' (' + props.attributes.height + 'px)' )
				)
			);
		},
		save: function () {
			return null; // Renderizado en el servidor.
		},
	} );
} )( window.wp.blocks, window.wp.element, window.wp.components, window.wp.blockEditor, window.wp.i18n );
