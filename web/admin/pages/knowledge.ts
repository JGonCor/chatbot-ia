import { buildFormGrid } from '../forms.js';
import { api, clear, confirmDialog, h, modal, pageHead, toast } from '../lib.js';
import { isAdmin } from '../state.js';

interface Entry {
  id: number;
  title: string;
  content: string;
  active: boolean;
  updated_at: string;
}

export async function knowledgePage(): Promise<HTMLElement> {
  const box = h('div');

  const load = async () => {
    const items = await api<Entry[]>('/api/admin/knowledge');
    clear(box);
    if (items.length === 0) box.appendChild(h('div', { class: 'empty' }, 'Agrega preguntas frecuentes, políticas de garantía, devoluciones, financiación, horarios especiales…'));
    for (const k of items) {
      box.appendChild(
        h(
          'div',
          { class: 'card' },
          h(
            'div',
            { class: 'card-head', style: { marginBottom: '6px' } },
            h('div', { class: 'row' }, h('h2', null, k.title), k.active ? null : h('span', { class: 'badge' }, 'Inactiva')),
            isAdmin()
              ? h(
                  'div',
                  { class: 'row' },
                  h('button', { class: 'btn btn-sm', type: 'button', onclick: () => edit(k) }, 'Editar'),
                  h('button', {
                    class: 'btn btn-sm btn-danger',
                    type: 'button',
                    onclick: async () => {
                      if (!(await confirmDialog(`Se eliminará "${k.title}".`, 'Eliminar'))) return;
                      await api(`/api/admin/knowledge/${k.id}`, { method: 'DELETE' });
                      await load();
                    },
                  }, 'Eliminar'),
                )
              : null,
          ),
          h('p', { class: 'muted', style: { whiteSpace: 'pre-wrap' } }, k.content),
        ),
      );
    }
  };

  const edit = (k?: Entry) => {
    const data: Record<string, unknown> = k ? { ...k } : { title: '', content: '', active: true };
    modal(
      k ? 'Editar información' : 'Nueva información',
      buildFormGrid(data, [
        { type: 'text', key: 'title', label: 'Título o pregunta', full: true, placeholder: 'Ej: ¿Hacen envíos a otras ciudades?' },
        { type: 'textarea', key: 'content', label: 'Respuesta / contenido', rows: 8, help: 'Escribe la información tal como quieres que el bot la use. Puedes incluir enlaces.' },
        { type: 'toggle', key: 'active', label: 'Activa' },
      ]),
      [
        {
          label: 'Guardar',
          kind: 'primary',
          onClick: async (close) => {
            await api(k ? `/api/admin/knowledge/${k.id}` : '/api/admin/knowledge', { method: k ? 'PUT' : 'POST', body: data });
            toast('Guardado');
            close();
            await load();
          },
        },
      ],
    );
  };

  await load();
  return h(
    'div',
    null,
    pageHead('Base de conocimiento', 'Preguntas frecuentes y políticas que el bot consulta para responder con exactitud.', isAdmin() ? h('button', { class: 'btn btn-primary', type: 'button', onclick: () => edit() }, '+ Agregar') : null),
    box,
  );
}
