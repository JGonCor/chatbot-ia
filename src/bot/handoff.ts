import { conversations, events, type Conversation } from '../conversations/repository.js';
import { settings } from '../settings/store.js';

let rrIndex = 0;

export interface HandoffResult {
  message: string;
  advisor: string | null;
  paused: boolean;
}

/** Elige un asesor activo según la estrategia configurada. */
export function pickAdvisor(): { name: string; phone: string } | null {
  const advisors = settings.get('business').advisors.filter((a) => a.active);
  if (advisors.length === 0) return null;
  const strategy = settings.get('bot').handoff.strategy;
  const idx = strategy === 'random' ? Math.floor(Math.random() * advisors.length) : rrIndex++ % advisors.length;
  const a = advisors[idx]!;
  return { name: a.name, phone: a.phone };
}

/**
 * Pasa la conversación a un humano.
 * - Modo "link": comparte el WhatsApp del asesor; el bot sigue activo en este chat.
 * - Modo "inbox" (o sin asesores con número): pausa el bot y el equipo responde en este mismo chat.
 */
export function handoffToHuman(conv: Conversation, reason: string): HandoffResult {
  const bot = settings.get('bot');
  const business = settings.get('business');
  const advisor = pickAdvisor();
  events.log('handoff', { reason, advisor: advisor?.name ?? null, mode: bot.handoff.mode }, conv.id);

  if (bot.handoff.mode === 'link' && advisor?.phone) {
    conversations.setStatus(conv.id, conv.status === 'closed' ? 'bot' : conv.status, { advisor: advisor.name, pausedUntil: conv.paused_until });
    const greeting = `Hola ${advisor.name}, vengo del asistente virtual de ${business.name}.${reason ? ` Motivo: ${reason}` : ''}`;
    const link = `https://wa.me/${advisor.phone}?text=${encodeURIComponent(greeting)}`;
    return { message: bot.handoff.message.replaceAll('{advisor}', advisor.name).replaceAll('{link}', link), advisor: advisor.name, paused: false };
  }

  const pausedUntil = bot.handoff.pauseHours > 0 ? new Date(Date.now() + bot.handoff.pauseHours * 3600_000).toISOString() : null;
  conversations.setStatus(conv.id, 'human', { pausedUntil, advisor: advisor?.name ?? null });
  return { message: bot.handoff.noAdvisorsMessage, advisor: advisor?.name ?? null, paused: true };
}
