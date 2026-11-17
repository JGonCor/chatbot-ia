import { h, clear } from './lib.js';

type Obj = Record<string, unknown>;

interface Base {
  key: string;
  label: string;
  help?: string;
  full?: boolean;
  placeholder?: string;
}

export type FieldSpec =
  | (Base & { type: 'text' | 'email' | 'url' | 'password' | 'textarea' | 'color' | 'secret'; rows?: number; datalist?: () => string[] })
  | (Base & { type: 'number'; min?: number; max?: number; step?: number })
  | (Base & { type: 'toggle' })
  | (Base & { type: 'select'; options: { value: string; label: string }[] | (() => { value: string; label: string }[]); onChange?: (value: string) => void })
  | (Base & { type: 'list'; multiline?: boolean; addLabel?: string })
  | (Base & { type: 'repeater'; itemLabel: string; fields: FieldSpec[]; newItem: () => Obj })
  | { type: 'heading'; label: string; help?: string; key?: undefined; full?: boolean }
  | { type: 'custom'; render: () => Node; key?: undefined; full?: boolean; label?: string };

export const SECRET = '__secreto_guardado__';

export function getPath(obj: Obj, path: string): unknown {
  return path.split('.').reduce<unknown>((acc, k) => (acc && typeof acc === 'object' ? (acc as Obj)[k] : undefined), obj);
}

export function setPath(obj: Obj, path: string, value: unknown): void {
  const keys = path.split('.');
  let cur = obj;
  for (const k of keys.slice(0, -1)) {
    if (!cur[k] || typeof cur[k] !== 'object') cur[k] = {};
    cur = cur[k] as Obj;
  }
  cur[keys[keys.length - 1]!] = value;
}

let uid = 0;

function fieldWrap(spec: { label?: string; help?: string; full?: boolean }, id: string, control: Node, note?: Node | null): HTMLElement {
  return h(
    'div',
    { class: `field ${spec.full ? 'full' : ''}` },
    spec.label ? h('label', { for: id }, spec.label) : null,
    control,
    spec.help ? h('div', { class: 'help' }, spec.help) : null,
    note ?? null,
  );
}

function renderField(data: Obj, spec: FieldSpec, envManaged: string[], onChange: () => void): HTMLElement {
  const id = `f${++uid}`;
  if (spec.type === 'heading') {
    return h('div', { class: 'full', style: { marginTop: '8px' } }, h('h3', null, spec.label), spec.help ? h('p', { class: 'muted small' }, spec.help) : null);
  }
  if (spec.type === 'custom') return h('div', { class: spec.full ? 'full' : '' }, spec.render());

  const value = getPath(data, spec.key);
  const set = (v: unknown) => {
    setPath(data, spec.key, v);
    onChange();
  };
  const envNote = envManaged.includes(spec.key) ? h('div', { class: 'env-note' }, 'Definido por variable de entorno. Lo que escribas aquí tendrá prioridad.') : null;

  switch (spec.type) {
    case 'textarea': {
      const el = h('textarea', { id, rows: spec.rows ?? 4, placeholder: spec.placeholder ?? '', value: String(value ?? '') });
      el.addEventListener('input', () => set(el.value));
      return fieldWrap({ ...spec, full: spec.full ?? true }, id, el, envNote);
    }
    case 'number': {
      const el = h('input', { id, type: 'number', min: spec.min, max: spec.max, step: spec.step ?? 1, value: value === undefined ? '' : String(value) });
      el.addEventListener('input', () => set(el.value === '' ? undefined : Number(el.value)));
      return fieldWrap(spec, id, el, envNote);
    }
    case 'toggle': {
      const el = h('input', { id, type: 'checkbox', checked: !!value });
      el.addEventListener('change', () => set(el.checked));
      return h('div', { class: `field ${spec.full ? 'full' : ''}` }, h('label', { class: 'toggle' }, el, h('span', null, spec.label)), spec.help ? h('div', { class: 'help' }, spec.help) : null);
    }
    case 'select': {
      const options = typeof spec.options === 'function' ? spec.options() : spec.options;
      const el = h('select', { id }, ...options.map((o) => h('option', { value: o.value, selected: o.value === value }, o.label)));
      el.addEventListener('change', () => {
        set(el.value);
        spec.onChange?.(el.value);
      });
      return fieldWrap(spec, id, el, envNote);
    }
    case 'secret': {
      const saved = value === SECRET;
      const el = h('input', { id, type: 'password', autocomplete: 'off', placeholder: saved ? '•••••••• (guardada, escribe para reemplazar)' : (spec.placeholder ?? ''), value: saved ? '' : String(value ?? '') });
      el.addEventListener('input', () => set(el.value === '' && saved ? SECRET : el.value));
      return fieldWrap(spec, id, el, envNote ?? (saved ? h('div', { class: 'help' }, '✔ Hay un valor guardado (cifrado).') : null));
    }
    case 'list': {
      const list = Array.isArray(value) ? (value as string[]) : [];
      setPath(data, spec.key, list);
      const box = h('div', { class: 'list-editor' });
      const render = () => {
        clear(box);
        list.forEach((item, i) => {
          const input = spec.multiline ? h('textarea', { rows: 2, value: item, placeholder: spec.placeholder ?? '' }) : h('input', { type: 'text', value: item, placeholder: spec.placeholder ?? '' });
          input.addEventListener('input', () => {
            list[i] = input.value;
            onChange();
          });
          box.appendChild(
            h('div', { class: 'item' }, input, h('button', { class: 'btn btn-sm btn-danger', type: 'button', title: 'Quitar', onclick: () => { list.splice(i, 1); onChange(); render(); } }, '✕')),
          );
        });
        box.appendChild(h('div', null, h('button', { class: 'btn btn-sm', type: 'button', onclick: () => { list.push(''); onChange(); render(); (box.querySelectorAll('input, textarea')[list.length - 1] as HTMLElement | undefined)?.focus(); } }, `+ ${spec.addLabel ?? 'Agregar'}`)));
      };
      render();
      return fieldWrap({ ...spec, full: spec.full ?? true }, id, box);
    }
    case 'repeater': {
      const list = Array.isArray(value) ? (value as Obj[]) : [];
      setPath(data, spec.key, list);
      const box = h('div');
      const render = () => {
        clear(box);
        list.forEach((item, i) => {
          box.appendChild(
            h(
              'div',
              { class: 'repeater-item' },
              h('div', { class: 'row', style: { marginBottom: '10px' } }, h('strong', null, `${spec.itemLabel} ${i + 1}`), h('span', { class: 'spacer' }), h('button', { class: 'btn btn-sm btn-danger', type: 'button', onclick: () => { list.splice(i, 1); onChange(); render(); } }, 'Quitar')),
              buildFormGrid(item, spec.fields, [], onChange),
            ),
          );
        });
        box.appendChild(h('div', { style: { marginTop: '10px' } }, h('button', { class: 'btn btn-sm', type: 'button', onclick: () => { list.push(spec.newItem()); onChange(); render(); } }, `+ Agregar ${spec.itemLabel.toLowerCase()}`)));
      };
      render();
      return h('div', { class: 'field full' }, h('div', { class: 'field-label' }, spec.label), spec.help ? h('div', { class: 'help' }, spec.help) : null, box);
    }
    default: {
      const listId = spec.datalist ? `${id}-dl` : undefined;
      const el = h('input', { id, type: spec.type === 'password' ? 'password' : spec.type === 'color' ? 'color' : spec.type, placeholder: spec.placeholder ?? '', value: String(value ?? ''), list: listId });
      el.addEventListener('input', () => set(el.value));
      const dl = spec.datalist ? h('datalist', { id: listId }, ...spec.datalist().map((v) => h('option', { value: v }))) : null;
      return fieldWrap(spec, id, h('div', null, el, dl), envNote);
    }
  }
}

export function buildFormGrid(data: Obj, fields: FieldSpec[], envManaged: string[] = [], onChange: () => void = () => undefined): HTMLElement {
  return h('div', { class: 'form-grid' }, ...fields.map((f) => renderField(data, f, envManaged, onChange)));
}
