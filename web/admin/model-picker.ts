import { api, button, clear, h, icon } from './lib.js';

type Obj = Record<string, unknown>;

export interface ModelOption {
  id: string;
  label: string;
  vision?: boolean;
  tools?: boolean;
}

export interface ModelListResponse {
  source: 'api' | 'fallback';
  models: ModelOption[];
  error?: string;
  provider: string | null;
}

export type ModelPurpose = 'chat' | 'transcription';

const OTHER = '__otro__';
const cache = new Map<string, Promise<ModelListResponse>>();

/** Clave de caché: lo que cambia la lista (proveedor, URL, claves escritas, servicio de transcripción). */
function cacheKey(purpose: ModelPurpose, draft: Obj): string {
  const t = (draft.transcription ?? {}) as Obj;
  return JSON.stringify([purpose, draft.provider, draft.baseUrl, draft.apiKey, draft.apiKeys, purpose === 'transcription' ? [t.provider, t.apiKey] : null]);
}

/** Pide al servidor los modelos disponibles; las llamadas iguales comparten la misma respuesta. */
export function fetchModels(purpose: ModelPurpose, draft: Obj, refresh = false): Promise<ModelListResponse> {
  const key = cacheKey(purpose, draft);
  if (!refresh && cache.has(key)) return cache.get(key)!;
  const p = api<ModelListResponse>('/api/admin/ai/models', { body: { purpose, draft, refresh } });
  cache.set(key, p);
  p.catch(() => cache.delete(key));
  return p;
}

export interface ModelPickerOptions {
  label: string;
  help?: string;
  purpose: ModelPurpose;
  /** Texto de la opción vacía (ej: "Por defecto: gpt-4.1-mini"). */
  emptyLabel: string;
  get: () => string;
  set: (value: string) => void;
  /** Formulario completo, para consultar con valores aún sin guardar. */
  draft: () => Obj;
  /** Se llama al elegir un modelo de la lista (o undefined si es uno escrito a mano). */
  onPick?: (model: ModelOption | undefined) => void;
  disabled?: boolean;
  full?: boolean;
}

export interface ModelPicker {
  el: HTMLElement;
  reload: (refresh?: boolean) => void;
}

/** Selector de modelo con la lista real del proveedor, búsqueda y opción para escribir otro. */
export function modelPicker(o: ModelPickerOptions): ModelPicker {
  const id = `mp${Math.random().toString(36).slice(2, 8)}`;
  const select = h('select', { id, disabled: o.disabled });
  const custom = h('input', { type: 'text', placeholder: 'Nombre exacto del modelo', disabled: o.disabled, style: { marginTop: '6px' } });
  const filter = h('input', { type: 'search', placeholder: 'Buscar modelo…', 'aria-label': `Buscar en ${o.label}`, style: { marginBottom: '6px' } });
  const status = h('div', { class: 'help' });
  const note = h('div', { class: 'help' });
  const refresh = button(null, { icon: 'refresh', size: 'sm', title: 'Actualizar lista de modelos', disabled: o.disabled });
  let models: ModelOption[] = [];
  let showFilter = false;
  // Solo cuenta la respuesta de la última consulta (si cambias la clave o la URL a mitad de una).
  let seq = 0;

  const describe = (m: ModelOption | undefined) => {
    clear(note);
    if (!m || o.purpose !== 'chat') return;
    const parts: string[] = [];
    if (m.vision === true) parts.push('acepta imágenes');
    if (m.vision === false) parts.push('no acepta imágenes');
    if (m.tools === false) parts.push('no admite herramientas: el bot no podrá buscar en el catálogo');
    if (parts.length) note.append(icon(m.tools === false ? 'alert-triangle' : 'info-circle', 14), ` Según la API, este modelo ${parts.join(' y ')}.`);
  };

  const fill = () => {
    const value = o.get();
    const term = filter.value.trim().toLowerCase();
    const visible = term ? models.filter((m) => m.id.toLowerCase().includes(term) || m.label.toLowerCase().includes(term)) : models;
    const known = models.some((m) => m.id === value);
    clear(select);
    select.append(h('option', { value: '', selected: !value }, o.emptyLabel));
    // El modelo elegido se muestra aunque el filtro lo oculte.
    if (known && !visible.some((m) => m.id === value)) {
      const m = models.find((x) => x.id === value)!;
      select.append(h('option', { value: m.id, selected: true }, m.label));
    }
    for (const m of visible) select.append(h('option', { value: m.id, selected: m.id === value }, m.label === m.id ? m.id : m.label));
    select.append(h('option', { value: OTHER, selected: !!value && !known }, 'Otro modelo (escribir el nombre)…'));
    custom.style.display = value && !known ? '' : 'none';
    if (value && !known) custom.value = value;
    filter.style.display = showFilter ? '' : 'none';
    describe(models.find((m) => m.id === value));
  };

  const load = (force = false) => {
    const mine = ++seq;
    clear(status);
    status.append(icon('loader-2', 14), ' Consultando modelos disponibles…');
    fetchModels(o.purpose, o.draft(), force)
      .then((r) => {
        if (mine !== seq) return;
        models = r.models;
        showFilter = models.length > 30;
        clear(status);
        if (r.source === 'api') status.append(icon('circle-check', 14), ` ${models.length} modelos disponibles en tu cuenta.`);
        else status.append(icon('alert-triangle', 14), ` ${r.error ?? 'No se pudo consultar la lista.'} Se muestran sugerencias.`);
        fill();
      })
      .catch(() => {
        if (mine !== seq) return;
        clear(status);
        status.append(icon('alert-triangle', 14), ' No se pudo consultar la lista de modelos.');
        fill();
      });
  };

  select.addEventListener('change', () => {
    if (select.value === OTHER) {
      custom.style.display = '';
      custom.focus();
      o.set(custom.value.trim());
      o.onPick?.(undefined);
      describe(undefined);
      return;
    }
    custom.style.display = 'none';
    o.set(select.value);
    const m = models.find((x) => x.id === select.value);
    describe(m);
    o.onPick?.(m);
  });
  custom.addEventListener('input', () => o.set(custom.value.trim()));
  filter.addEventListener('input', fill);
  refresh.addEventListener('click', () => load(true));

  fill();
  load();

  const el = h(
    'div',
    { class: `field ${o.full ? 'full' : ''}` },
    h('label', { for: id }, o.label),
    filter,
    h('div', { class: 'row', style: { flexWrap: 'nowrap', gap: '6px' } }, h('div', { style: { flex: '1', minWidth: '0' } }, select), refresh),
    custom,
    o.help ? h('div', { class: 'help' }, o.help) : null,
    status,
    note,
  );
  return { el, reload: (force = false) => load(force) };
}
