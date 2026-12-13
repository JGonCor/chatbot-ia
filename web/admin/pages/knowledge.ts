import { buildFormGrid } from '../forms.js';
import { api, button, clear, confirmDialog, emptyState, h, icon, modal, pageHead, toast } from '../lib.js';
import { isAdmin } from '../state.js';

interface Entry {
  id: number;
  title: string;
  content: string;
  active: boolean;
  updated_at: string;
}

export async function knowledgePage(): Promise<HTMLElement> {
  const box = h('div', { class: 'kb-list' });

  const load = async () => {
    const items = await api<Entry[]>('/api/admin/knowledge');
    clear(box);
    if (items.length === 0) {
      box.appendChild(
        h(
          'div',
          { class: 'card' },
          emptyState('books', 'La base de conocimiento está vacía', 'Agrega preguntas frecuentes, garantías, devoluciones, financiación u horarios especiales.', isAdmin() ? button('Agregar información', { icon: 'plus', kind: 'primary', onClick: () => edit() }) : null),
        ),
      );
    }
    for (const k of items) {
      box.appendChild(
        h(
          'div',
          { class: `card kb-item ${k.active ? '' : 'inactive'}` },
          h('div', { class: 'kb-icon' }, icon('file-text', 18)),
          h('div', { class: 'kb-body' }, h('div', { class: 'row' }, h('h2', null, k.title), k.active ? null : h('span', { class: 'badge' }, 'Inactiva')), h('p', null, k.content)),
          isAdmin()
            ? h(
                'div',
                { class: 'row', style: { flexWrap: 'nowrap' } },
                button('Editar', { icon: 'pencil', size: 'sm', onClick: () => edit(k) }),
                button(null, {
                  icon: 'trash',
                  size: 'sm',
                  kind: 'danger',
                  title: 'Eliminar',
                  onClick: async () => {
                    if (!(await confirmDialog(`Se eliminará "${k.title}".`, 'Eliminar'))) return;
                    await api(`/api/admin/knowledge/${k.id}`, { method: 'DELETE' });
                    await load();
                  },
                }),
              )
            : null,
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
        { type: 'textarea', key: 'content', label: 'Respuesta o contenido', rows: 8, help: 'Escribe la información tal como quieres que el bot la use. Puedes incluir enlaces.' },
        { type: 'toggle', key: 'active', label: 'Activa' },
      ]),
      [
        {
          label: 'Guardar',
          kind: 'primary',
          onClick: async (close) => {
            await api(k ? `/api/admin/knowledge/${k.id}` : '/api/admin/knowledge', { method: k ? 'PUT' : 'POST', body: data });
            toast('Información guardada');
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
    pageHead('Base de conocimiento', 'Preguntas frecuentes y políticas que el bot consulta para responder con exactitud.', isAdmin() ? button('Agregar', { icon: 'plus', kind: 'primary', onClick: () => edit() }) : null),
    box,
  );
}
