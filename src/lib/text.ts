/** Normaliza texto: minúsculas, sin tildes y sin signos. */
export function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9+.\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const STOPWORDS = new Set([
  'de', 'la', 'el', 'los', 'las', 'un', 'una', 'unos', 'unas', 'y', 'o', 'en', 'con', 'para', 'por', 'del', 'al',
  'que', 'me', 'mi', 'tu', 'su', 'es', 'se', 'lo', 'le', 'a', 'hay', 'tienen', 'tiene', 'quiero', 'busco', 'necesito',
  'precio', 'cuanto', 'vale', 'cuesta', 'the', 'and', 'for', 'of',
]);

export function tokenize(text: string): string[] {
  return normalize(text)
    .split(' ')
    .map((t) => t.replace(/^\.+|\.+$/g, ''))
    .filter((t) => t.length > 0 && !STOPWORDS.has(t));
}

/** Variantes simples singular/plural en español para mejorar coincidencias. */
function variants(token: string): string[] {
  const out = [token];
  if (token.length > 4 && token.endsWith('es')) out.push(token.slice(0, -2));
  if (token.length > 3 && token.endsWith('s')) out.push(token.slice(0, -1));
  return out;
}

export interface WeightedField {
  text: string | null | undefined;
  weight: number;
}

/**
 * Puntúa qué tanto coincide una consulta con varios campos ponderados.
 * Devuelve 0 si no hay coincidencias.
 */
export function scoreMatch(query: string, fields: WeightedField[]): number {
  const qTokens = tokenize(query);
  if (qTokens.length === 0) return 0;
  const prepared = fields.map((f) => ({
    tokens: [...new Set(tokenize(f.text ?? ''))],
    norm: normalize(f.text ?? ''),
    weight: f.weight,
  }));
  let score = 0;
  let matched = 0;
  for (const q of qTokens) {
    let best = 0;
    for (const f of prepared) {
      for (const v of variants(q)) {
        if (f.tokens.includes(v)) best = Math.max(best, f.weight * 2);
        else if (v.length >= 3 && f.tokens.some((t) => t.startsWith(v) || (t.length >= 4 && v.startsWith(t)))) {
          best = Math.max(best, f.weight);
        }
      }
    }
    if (best > 0) matched++;
    score += best;
  }
  if (matched === 0) return 0;
  // Bonus si todas las palabras coinciden y si la frase completa aparece.
  if (matched === qTokens.length) score *= 1.5;
  const qNorm = normalize(query);
  if (qNorm.length > 3 && prepared.some((f) => f.norm.includes(qNorm))) score += 5;
  return score;
}

/** Similitud entre dos textos por tokens (Jaccard), útil para emparejar imágenes con productos. */
export function tokenSimilarity(a: string, b: string): number {
  const ta = new Set(tokenize(a));
  const tb = new Set(tokenize(b));
  if (ta.size === 0 || tb.size === 0) return 0;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter++;
  return inter / (ta.size + tb.size - inter);
}

export function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return text.slice(0, Math.max(0, max - 1)).trimEnd() + '…';
}
