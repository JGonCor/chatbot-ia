import { catalog } from '../catalog/repository.js';
import { productImageFile, productImageAbsoluteUrl, productImagePath } from '../catalog/images.js';
import { knowledge } from '../knowledge/repository.js';
import { leads, type Conversation } from '../conversations/repository.js';
import { settings } from '../settings/store.js';
import { truncate } from '../lib/text.js';
import type { ToolDefinition } from '../ai/types.js';
import { handoffToHuman } from './handoff.js';

/** Elementos que el bot envía al cliente además del texto de la IA. */
export type OutgoingItem =
  | { type: 'text'; text: string; quickReplies?: string[] }
  | { type: 'image'; caption?: string; filePath: string | null; url: string | null; publicPath: string | null }
  /** Nota de voz del bot; `text` es lo que dice (queda en el historial). */
  | { type: 'audio'; text: string; filePath: string; publicPath: string; mimeType: string };

export interface ToolContext {
  conversation: Conversation;
  /** Mensajes a enviar después del texto principal (imágenes, mensaje de derivación…). */
  outbox: OutgoingItem[];
  sentImages: Set<number>;
  handedOff: boolean;
}

interface ToolImpl {
  definition: ToolDefinition;
  enabled: () => boolean;
  run: (args: Record<string, unknown>, ctx: ToolContext) => Promise<string> | string;
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');

const TOOLS: ToolImpl[] = [
  {
    definition: {
      name: 'buscar_productos',
      description:
        'Busca productos en el catálogo del negocio. Úsala SIEMPRE antes de hablar de un producto, precio o disponibilidad. Devuelve hasta 6 coincidencias.',
      parameters: {
        type: 'object',
        properties: {
          consulta: { type: 'string', description: 'Qué busca el cliente (ej: "nevera no frost", "samsung a15", "freidora de aire").' },
          categoria: { type: 'string', description: 'Opcional: categoría exacta para filtrar.' },
        },
        required: ['consulta'],
      },
    },
    enabled: () => true,
    run: (args) => {
      const showPrices = settings.get('bot').showPrices;
      const currency = settings.get('business').currency;
      let results = catalog.search(str(args.consulta), { category: str(args.categoria) || undefined, limit: 6 });
      if (results.length === 0 && args.categoria) results = catalog.search(str(args.consulta), { limit: 6 });
      if (results.length === 0) {
        const cats = catalog.categories().map((c) => c.category);
        return JSON.stringify({ resultados: [], nota: 'No se encontraron productos con esa búsqueda. No inventes productos.', categorias_disponibles: cats });
      }
      return JSON.stringify({
        resultados: results.map((p) => ({
          id: p.id,
          nombre: p.name,
          categoria: p.category,
          marca: p.brand ?? undefined,
          precio: showPrices && p.price !== null ? `${p.price.toLocaleString('es-CO')} ${p.currency || currency}` : undefined,
          disponible: p.available,
          descripcion: p.description ? truncate(p.description, 300) : undefined,
          tiene_imagen: !!productImagePath(p),
          enlace: p.url ?? undefined,
        })),
      });
    },
  },
  {
    definition: {
      name: 'enviar_imagen_producto',
      description: 'Envía al cliente la foto de un producto del catálogo. Úsala cuando el cliente quiera ver un producto o al recomendar uno concreto.',
      parameters: {
        type: 'object',
        properties: { producto_id: { type: 'number', description: 'ID del producto devuelto por buscar_productos.' } },
        required: ['producto_id'],
      },
    },
    enabled: () => true,
    run: (args, ctx) => {
      const id = Number(args.producto_id);
      const p = Number.isFinite(id) ? catalog.get(id) : undefined;
      if (!p || !p.active) return 'Producto no encontrado.';
      if (ctx.sentImages.has(p.id)) return 'La imagen de este producto ya se envió en esta respuesta.';
      const filePath = productImageFile(p);
      const url = productImageAbsoluteUrl(p);
      if (!filePath && !url) return 'Este producto no tiene imagen disponible. Descríbelo con texto.';
      if (ctx.sentImages.size >= 4) return 'Ya se enviaron suficientes imágenes en esta respuesta.';
      ctx.sentImages.add(p.id);
      ctx.outbox.push({ type: 'image', caption: p.name, filePath, url, publicPath: productImagePath(p) });
      return `Imagen de "${p.name}" programada para enviarse junto a tu respuesta. No pegues la URL de la imagen.`;
    },
  },
  {
    definition: {
      name: 'buscar_informacion',
      description: 'Busca en la base de conocimiento del negocio (preguntas frecuentes, políticas, garantías, procesos, financiación).',
      parameters: {
        type: 'object',
        properties: { consulta: { type: 'string', description: 'Tema o pregunta a buscar.' } },
        required: ['consulta'],
      },
    },
    enabled: () => knowledge.totalChars() > 0,
    run: (args) => {
      const results = knowledge.search(str(args.consulta), 4);
      if (results.length === 0) return JSON.stringify({ resultados: [], nota: 'Sin información sobre ese tema. No inventes; ofrece un asesor.' });
      return JSON.stringify({ resultados: results.map((k) => ({ titulo: k.title, contenido: truncate(k.content, 1500) })) });
    },
  },
  {
    definition: {
      name: 'derivar_a_asesor',
      description:
        'Transfiere al cliente con un asesor humano. Úsala cuando lo pida, cuando quiera comprar ya, necesite cotización/crédito, tenga un reclamo o no puedas resolver su caso.',
      parameters: {
        type: 'object',
        properties: { motivo: { type: 'string', description: 'Resumen breve de lo que necesita el cliente (producto, forma de pago, caso).' } },
        required: ['motivo'],
      },
    },
    enabled: () => settings.get('bot').handoff.enabled,
    run: (args, ctx) => {
      if (ctx.handedOff) return 'El cliente ya fue derivado en esta respuesta.';
      const result = handoffToHuman(ctx.conversation, str(args.motivo));
      ctx.handedOff = true;
      ctx.outbox.push({ type: 'text', text: result.message });
      return `Derivación realizada${result.advisor ? ` con ${result.advisor}` : ''}. El mensaje con los datos de contacto ya se enviará automáticamente: NO repitas enlaces ni números. Solo despídete brevemente o confirma que pronto lo atenderán.`;
    },
  },
  {
    definition: {
      name: 'registrar_cliente_potencial',
      description: 'Guarda los datos de un cliente interesado (nombre, teléfono, correo, producto de interés) para que el equipo comercial le haga seguimiento.',
      parameters: {
        type: 'object',
        properties: {
          nombre: { type: 'string', description: 'Nombre del cliente.' },
          telefono: { type: 'string', description: 'Teléfono del cliente.' },
          correo: { type: 'string', description: 'Correo electrónico.' },
          interes: { type: 'string', description: 'Producto o servicio de interés.' },
          notas: { type: 'string', description: 'Detalles útiles (forma de pago, ciudad, urgencia…).' },
        },
        required: ['interes'],
      },
    },
    enabled: () => settings.get('bot').captureLeads,
    run: (args, ctx) => {
      leads.upsertForConversation(ctx.conversation.id, {
        name: str(args.nombre) || ctx.conversation.name,
        phone: str(args.telefono) || ctx.conversation.phone,
        email: str(args.correo) || null,
        interest: str(args.interes) || null,
        notes: str(args.notas) || null,
      });
      return 'Datos guardados. No le digas al cliente que lo registraste en un sistema; continúa la conversación con naturalidad.';
    },
  },
];

export function availableTools(): ToolDefinition[] {
  return TOOLS.filter((t) => t.enabled()).map((t) => t.definition);
}

export async function runTool(name: string, args: Record<string, unknown>, ctx: ToolContext): Promise<string> {
  const tool = TOOLS.find((t) => t.definition.name === name && t.enabled());
  if (!tool) return `Herramienta desconocida: ${name}`;
  try {
    return await tool.run(args, ctx);
  } catch (err) {
    return `Error al ejecutar ${name}: ${err instanceof Error ? err.message : String(err)}`;
  }
}
