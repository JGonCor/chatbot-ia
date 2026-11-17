export class HttpError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly body?: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Reintenta con espera exponencial en errores de red, 429 y 5xx. */
export async function withRetry<T>(fn: () => Promise<T>, opts: { retries?: number; baseMs?: number } = {}): Promise<T> {
  const retries = opts.retries ?? 3;
  const baseMs = opts.baseMs ?? 800;
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const retriable = !(err instanceof HttpError) || err.status === 429 || err.status >= 500;
      if (!retriable || attempt === retries) break;
      await sleep(baseMs * 2 ** attempt + Math.random() * 250);
    }
  }
  throw lastError;
}

/** fetch que lanza HttpError si la respuesta no es 2xx y aplica un timeout. */
export async function fetchJson<T = unknown>(url: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<T> {
  const { timeoutMs = 60_000, ...rest } = init;
  const res = await fetch(url, { ...rest, signal: AbortSignal.timeout(timeoutMs) });
  const text = await res.text();
  if (!res.ok) throw new HttpError(`HTTP ${res.status} en ${new URL(url).host}: ${text.slice(0, 300)}`, res.status, text.slice(0, 2000));
  return (text ? JSON.parse(text) : {}) as T;
}
