import { buildFormGrid, type FieldSpec } from '../forms.js';
import { add, api, clear, confirmDialog, h, modal, pageHead, toast, withBusy } from '../lib.js';
import { isAdmin } from '../state.js';

interface Product {
  id: number;
  sku: string | null;
  name: string;
  category: string;
  brand: string | null;
  price: number | null;
  currency: string | null;
  description: string | null;
  tags: string | null;
  image: string | null;
  imageUrl: string | null;
  url: string | null;
  available: boolean;
  active: boolean;
}

interface ListResponse {
  items: Product[];
  total: number;
  page: number;
  limit: number;
  categories: { category: string; count: number }[];
}

const productFields = (categories: string[]): FieldSpec[] => [
  { type: 'text', key: 'name', label: 'Nombre *', full: true, placeholder: 'Ej: Televisor Samsung 50" 4K' },
  { type: 'text', key: 'category', label: 'Categoría', datalist: () => categories, placeholder: 'Ej: Televisores' },
  { type: 'text', key: 'brand', label: 'Marca' },
  { type: 'number', key: 'price', label: 'Precio', min: 0, step: 0.01 },
  { type: 'text', key: 'currency', label: 'Moneda', placeholder: 'Vacío = moneda del negocio' },
  { type: 'text', key: 'sku', label: 'SKU / Referencia' },
  { type: 'url', key: 'url', label: 'Enlace del producto', placeholder: 'https://…' },
  { type: 'textarea', key: 'description', label: 'Descripción y características', rows: 4, help: 'El bot usa este texto para responder preguntas sobre el producto.' },
  { type: 'text', key: 'tags', label: 'Palabras clave / sinónimos', full: true, help: 'Separadas por coma. Ayudan a encontrar el producto (ej: "nevera, refrigerador, nevecón").' },
  { type: 'url', key: 'image', label: 'Imagen (URL externa)', full: true, help: 'Opcional. También puedes subir una foto desde la tabla.' },
  { type: 'toggle', key: 'available', label: 'Disponible (en stock)' },
  { type: 'toggle', key: 'active', label: 'Visible para el bot' },
];

export async function catalogPage(): Promise<HTMLElement> {
  let q = '';
  let category = '';
  let page = 1;
  let categories: string[] = [];
  const tableBox = h('div');
  const pager = h('div', { class: 'row', style: { marginTop: '12px' } });
  const catSelect = h('select', { 'aria-label': 'Categoría' }, h('option', { value: '' }, 'Todas las categorías'));

  const load = async () => {
    const qs = new URLSearchParams({ page: String(page), limit: '50' });
    if (q) qs.set('q', q);
    if (category) qs.set('category', category);
    const data = await api<ListResponse>(`/api/admin/products?${qs}`);
    categories = data.categories.map((c) => c.category);
    const current = catSelect.value;
    clear(catSelect);
    catSelect.appendChild(h('option', { value: '' }, 'Todas las categorías'));
    data.categories.forEach((c) => catSelect.appendChild(h('option', { value: c.category, selected: c.category === current }, `${c.category} (${c.count})`)));

    clear(tableBox);
    if (data.items.length === 0) {
      tableBox.appendChild(h('div', { class: 'empty' }, q || category ? 'Sin resultados.' : 'Aún no hay productos. Agrégalos uno por uno o importa un Excel/CSV.'));
    } else {
      tableBox.appendChild(
        h(
          'div',
          { class: 'table-wrap' },
          h(
            'table',
            null,
            h('thead', null, h('tr', null, h('th', null, 'Foto'), h('th', null, 'Producto'), h('th', null, 'Categoría'), h('th', null, 'Precio'), h('th', null, 'Estado'), h('th', null, ''))),
            h('tbody', null, ...data.items.map((p) => row(p))),
          ),
        ),
      );
    }
    clear(pager);
    const pages = Math.max(1, Math.ceil(data.total / data.limit));
    add(pager, 
      h('span', { class: 'muted small' }, `${data.total} productos · página ${data.page} de ${pages}`),
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn btn-sm', type: 'button', disabled: page <= 1, onclick: () => { page--; void load(); } }, '← Anterior'),
      h('button', { class: 'btn btn-sm', type: 'button', disabled: page >= pages, onclick: () => { page++; void load(); } }, 'Siguiente →'),
    );
  };

  const uploadImage = (p: Product) => {
    const input = h('input', { type: 'file', accept: 'image/*' });
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      if (!file) return;
      const form = new FormData();
      form.append('image', file);
      try {
        await api(`/api/admin/products/${p.id}/image`, { form });
        toast('Imagen actualizada');
        await load();
      } catch (err) {
        toast(String((err as Error).message), 'error');
      }
    });
    input.click();
  };

  const row = (p: Product) =>
    h(
      'tr',
      null,
      h('td', null, p.imageUrl ? h('img', { class: 'thumb', src: p.imageUrl, alt: '', loading: 'lazy' }) : h('div', { class: 'thumb', title: 'Sin imagen' })),
      h('td', null, h('strong', null, p.name), h('div', { class: 'muted small' }, [p.brand, p.sku].filter(Boolean).join(' · '))),
      h('td', null, p.category),
      h('td', null, p.price !== null ? `${p.price.toLocaleString('es')} ${p.currency ?? ''}` : h('span', { class: 'muted' }, '—')),
      h('td', null, !p.active ? h('span', { class: 'badge' }, 'Oculto') : p.available ? h('span', { class: 'badge badge-success' }, 'Disponible') : h('span', { class: 'badge badge-warning' }, 'Agotado')),
      h(
        'td',
        { style: { whiteSpace: 'nowrap', textAlign: 'right' } },
        isAdmin() ? h('button', { class: 'btn btn-sm', type: 'button', onclick: () => uploadImage(p) }, '📷') : null,
        isAdmin() ? h('button', { class: 'btn btn-sm', type: 'button', onclick: () => edit(p) }, 'Editar') : null,
        isAdmin()
          ? h('button', {
              class: 'btn btn-sm btn-danger',
              type: 'button',
              onclick: async () => {
                if (!(await confirmDialog(`Se eliminará "${p.name}".`, 'Eliminar'))) return;
                await api(`/api/admin/products/${p.id}`, { method: 'DELETE' });
                toast('Producto eliminado');
                await load();
              },
            }, '✕')
          : null,
      ),
    );

  const edit = (p?: Product) => {
    const data: Record<string, unknown> = p ? { ...p } : { name: '', category: '', available: true, active: true };
    modal(p ? 'Editar producto' : 'Nuevo producto', buildFormGrid(data, productFields(categories)), [
      {
        label: 'Guardar',
        kind: 'primary',
        onClick: async (close) => {
          await api(p ? `/api/admin/products/${p.id}` : '/api/admin/products', { method: p ? 'PUT' : 'POST', body: data });
          toast('Producto guardado');
          close();
          await load();
        },
      },
    ]);
  };

  const importDialog = () => {
    const file = h('input', { type: 'file', accept: '.xlsx,.csv,.json' });
    const mode = h(
      'select',
      null,
      h('option', { value: 'upsert' }, 'Actualizar existentes y agregar nuevos (recomendado)'),
      h('option', { value: 'append' }, 'Solo agregar'),
      h('option', { value: 'replace' }, 'Reemplazar todo el catálogo'),
    );
    const result = h('div');
    modal(
      'Importar catálogo',
      h(
        'div',
        { class: 'stack' },
        h('p', { class: 'muted' }, 'Sube un Excel (.xlsx) o CSV con una fila de encabezados. Columnas reconocidas: nombre (obligatoria), categoria, marca, precio, moneda, descripcion, etiquetas, imagen, url, sku, disponible, activo.'),
        h('div', null, h('a', { href: '/api/admin/products/export' }, 'Descargar el catálogo actual como plantilla CSV')),
        h('div', { class: 'field' }, h('label', null, 'Archivo'), file),
        h('div', { class: 'field' }, h('label', null, 'Modo'), mode),
        result,
      ),
      [
        {
          label: 'Importar',
          kind: 'primary',
          onClick: async () => {
            const f = file.files?.[0];
            if (!f) throw new Error('Selecciona un archivo');
            const form = new FormData();
            form.append('file', f);
            form.append('mode', mode.value);
            const r = await api<{ inserted: number; updated: number; errors: string[]; unknownHeaders: string[] }>('/api/admin/products/import', { form });
            clear(result);
            add(result, 
              h('div', { class: 'alert alert-info' }, `✓ ${r.inserted} agregados, ${r.updated} actualizados.`),
              r.unknownHeaders.length ? h('div', { class: 'alert alert-warning', style: { marginTop: '8px' } }, `Columnas ignoradas: ${r.unknownHeaders.join(', ')}`) : null,
              r.errors.length ? h('div', { class: 'alert alert-danger', style: { marginTop: '8px' } }, r.errors.slice(0, 10).join(' · ')) : null,
            );
            await load();
          },
        },
      ],
    );
  };

  const bulkImagesDialog = () => {
    const files = h('input', { type: 'file', accept: 'image/*', multiple: true });
    const overwrite = h('input', { type: 'checkbox' });
    const result = h('div');
    modal(
      'Subir imágenes en lote',
      h(
        'div',
        { class: 'stack' },
        h('p', { class: 'muted' }, 'Selecciona muchas fotos a la vez. Se asignan automáticamente al producto cuyo nombre se parezca más al nombre del archivo (ej: "tv samsung 50.png" → "Televisor Samsung 50"").'),
        files,
        h('label', { class: 'toggle' }, overwrite, h('span', null, 'Reemplazar imágenes existentes')),
        result,
      ),
      [
        {
          label: 'Subir y asignar',
          kind: 'primary',
          onClick: async () => {
            if (!files.files?.length) throw new Error('Selecciona al menos una imagen');
            const form = new FormData();
            for (const f of Array.from(files.files)) form.append('images', f);
            form.append('overwrite', String(overwrite.checked));
            const r = await api<{ results: { file: string; productName: string | null; score: number }[] }>('/api/admin/products/images/bulk', { form });
            const ok = r.results.filter((x) => x.productName);
            clear(result);
            add(result, 
              h('div', { class: 'alert alert-info' }, `✓ ${ok.length} de ${r.results.length} imágenes asignadas.`),
              h(
                'div',
                { class: 'table-wrap', style: { maxHeight: '240px', overflowY: 'auto', marginTop: '8px' } },
                h('table', null, h('tbody', null, ...r.results.map((x) => h('tr', null, h('td', { class: 'small' }, x.file), h('td', { class: 'small' }, x.productName ?? h('span', { class: 'badge badge-warning' }, 'Sin coincidencia')))))),
              ),
            );
            await load();
          },
        },
      ],
    );
  };

  const search = h('input', { type: 'search', placeholder: 'Buscar productos…', 'aria-label': 'Buscar', style: { maxWidth: '320px' } });
  let t: number | undefined;
  search.addEventListener('input', () => {
    clearTimeout(t);
    t = window.setTimeout(() => {
      q = search.value.trim();
      page = 1;
      void load();
    }, 300);
  });
  catSelect.addEventListener('change', () => {
    category = catSelect.value;
    page = 1;
    void load();
  });

  await load();

  const removeAll = h('button', { class: 'btn btn-danger', type: 'button' }, 'Vaciar catálogo');
  removeAll.addEventListener('click', () =>
    void withBusy(removeAll, async () => {
      if (!(await confirmDialog('Se eliminarán TODOS los productos del catálogo.', 'Vaciar'))) return;
      await api('/api/admin/products', { method: 'DELETE' });
      await load();
    }),
  );

  return h(
    'div',
    null,
    pageHead(
      'Catálogo',
      'Productos o servicios que el bot puede recomendar. El bot nunca inventa productos: solo usa lo que está aquí.',
      isAdmin() ? h('button', { class: 'btn btn-primary', type: 'button', onclick: () => edit() }, '+ Nuevo producto') : null,
      isAdmin() ? h('button', { class: 'btn', type: 'button', onclick: importDialog }, 'Importar Excel/CSV') : null,
      isAdmin() ? h('button', { class: 'btn', type: 'button', onclick: bulkImagesDialog }, 'Subir imágenes') : null,
      h('a', { class: 'btn', href: '/api/admin/products/export' }, 'Exportar'),
    ),
    h('div', { class: 'card' }, h('div', { class: 'row', style: { marginBottom: '12px' } }, search, catSelect, h('span', { class: 'spacer' }), isAdmin() ? removeAll : null), tableBox, pager),
  );
}
