// The "choose topics" popover, shared by Scholar pages and the library page.
// It lives in a shadow root so Scholar's styles and ours can't affect each other.
(function () {
  'use strict';

  const CSS = `
    :host { all: initial; position: fixed; z-index: 2147483000; }
    * { box-sizing: border-box; }
    .box { width: 340px; max-width: calc(100vw - 16px); max-height: inherit; display: flex; flex-direction: column;
      font: 13px/1.4 Arial, Helvetica, sans-serif; color: #202124; background: #fff;
      border: 1px solid #c9cdd2; border-radius: 8px; box-shadow: 0 6px 24px rgba(0,0,0,.2); overflow: hidden; }
    header { padding: 12px 12px 8px; }
    .title { font-weight: bold; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .meta { color: #5f6368; font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    input, textarea { width: 100%; font: inherit; color: inherit; background: #fff; border: 1px solid #9aa0a6; border-radius: 5px; padding: 7px 9px; }
    input:focus, textarea:focus { outline: 2px solid #1f6f54; outline-offset: -1px; border-color: #1f6f54; }
    .find { padding: 0 12px 8px; }
    .list { overflow-y: auto; min-height: 60px; max-height: 280px; border-block: 1px solid #e3e5e8; padding: 4px 0; }
    .label { padding: 6px 12px 2px; font-size: 11px; color: #5f6368; }
    .row { display: flex; align-items: center; min-height: 30px; padding-right: 6px; cursor: pointer; }
    .row.active { background: #e9f2ee; }
    .check { flex: none; width: 16px; height: 16px; margin-right: 8px; border: 1.5px solid #80868b; border-radius: 3px; display: grid; place-items: center; }
    .on .check { background: #1f6f54; border-color: #1f6f54; }
    .on .check::after { content: ''; width: 4px; height: 8px; border: solid #fff; border-width: 0 2px 2px 0; transform: translateY(-1px) rotate(45deg); }
    .name { flex: 1; min-width: 0; overflow-wrap: anywhere; padding: 5px 0; }
    .trail { color: #5f6368; }
    button { font: inherit; color: #1f6f54; background: none; border: 0; border-radius: 4px; padding: 4px 6px; cursor: pointer; }
    button:hover { background: #e9f2ee; }
    button:focus-visible { outline: 2px solid #1f6f54; }
    .sub { flex: none; font-size: 12px; opacity: 0; }
    .row:hover .sub, .row.active .sub, .sub:focus-visible { opacity: 1; }
    .row .sub:hover { background: #d3e6dd; }
    .new { padding: 3px 12px 3px 0; }
    .hint { padding: 12px; color: #5f6368; }
    .note { padding: 8px 12px 0; }
    textarea { display: block; resize: vertical; min-height: 52px; max-height: 160px; }
    .error { margin: 8px 12px 0; color: #a50e0e; }
    footer { display: flex; justify-content: space-between; padding: 6px; }
    .remove { color: #a50e0e; } .remove:hover { background: #fceeee; }
    [hidden] { display: none !important; }
  `;

  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  };

  let current = null; // only one picker is open at a time

  // findAnchor: how to find the anchor again if the page redraws it.
  async function open(anchor, info, { showLibraryLink = true, findAnchor } = {}) {
    if (current) {
      const wasSame = current.anchor === anchor;
      current.close();
      if (wasSame) return;
    }

    let lib = null;
    let query = '';
    let active = 0;
    let addingUnder = null; // topic whose "add subtopic" field is showing
    let addingText = '';
    let rows = [];
    let noteTimer = 0;
    let removed = null; // the bookmark just removed, for Undo

    const host = el('div');
    const shadow = host.attachShadow({ mode: 'open' });
    const style = el('style');
    style.textContent = CSS;
    const box = el('div', 'box');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', 'Choose topics');

    const header = el('header');
    header.append(
      el('div', 'title', info.title),
      el('div', 'meta', [info.cite, [info.court, info.year].filter(Boolean).join(' ')].filter(Boolean).join(' · '))
    );
    const find = el('div', 'find');
    const input = el('input');
    input.placeholder = 'Find or create a topic';
    input.setAttribute('aria-label', 'Find or create a topic');
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-expanded', 'true');
    input.setAttribute('aria-controls', 'list');
    input.maxLength = 300;
    find.append(input);
    const list = el('div', 'list');
    list.id = 'list';
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-multiselectable', 'true');
    const error = el('div', 'error');
    error.setAttribute('role', 'alert');
    error.hidden = true;
    const noteWrap = el('div', 'note');
    const note = el('textarea');
    note.placeholder = 'Add a note';
    note.setAttribute('aria-label', 'Note');
    noteWrap.append(note);
    const footer = el('footer');
    const remove = el('button', 'remove', 'Remove bookmark');
    const library = el('button', '', 'Open library');
    library.hidden = !showLibraryLink;
    footer.append(remove, library);
    box.append(header, find, list, error, noteWrap, footer);
    shadow.append(style, box);

    const send = async (op, args) => {
      try {
        error.hidden = true;
        return await Core.send(op, args);
      } catch (e) {
        error.textContent = e.message;
        error.hidden = false;
        place();
        return undefined;
      }
    };
    const saved = () => lib.cases[info.id];
    const isOn = (id) => !!saved()?.topics.includes(id);
    const setTopic = (topicId, on) => send('setCaseTopic', { info, topicId, on });

    async function createAndSave(names, parent) {
      const id = await send('addTopic', { names, parent });
      if (id) await setTopic(id, true);
      return id;
    }

    // ---- topic list ----

    function buildRows() {
      const all = Core.flatten(lib);
      const names = Core.parsePath(query);
      if (!names.length) {
        const recent = all.length > 6 ? lib.recent.filter((id) => Core.topic(lib, id)) : [];
        return [
          ...recent.map((id, i) => ({ id, full: true, label: i === 0 && 'Recent' })),
          ...all.map((t, i) => ({ id: t.id, depth: t.depth, label: i === 0 && recent.length > 0 && 'All topics' })),
        ];
      }
      const wanted = names.join(Core.SEPARATOR).toLowerCase();
      const paths = all.map((t) => ({ id: t.id, full: true, path: Core.path(lib, t.id).toLowerCase() }));
      const words = wanted.split(/[\s›]+/).filter(Boolean);
      const last = names[names.length - 1].toLowerCase();
      const hits = paths
        .filter((p) => words.every((w) => p.path.includes(w)))
        // Topics whose own name matches come before those that match through a parent.
        .map((p) => ({ ...p, own: p.path.split(Core.SEPARATOR).pop().includes(last) }))
        .sort((a, b) => b.own - a.own);
      if (!paths.some((p) => p.path === wanted)) hits.push({ create: names });
      return hits;
    }

    function renderList() {
      const scroll = list.scrollTop;
      const keepAdding = shadow.activeElement?.closest?.('.new');
      rows = buildRows();
      active = Math.max(0, Math.min(active, rows.length - 1));
      list.replaceChildren();
      if (!rows.length) {
        list.append(el('div', 'hint', 'No topics yet. Type a name above to create the first one. Use > for levels, like Patents > Eligibility.'));
      }
      rows.forEach((r, i) => {
        if (r.label) list.append(el('div', 'label', r.label));
        const row = el('div', 'row');
        row.id = `row${i}`;
        row.setAttribute('role', 'option');
        row.style.paddingLeft = `${12 + (r.depth || 0) * 18}px`;
        if (r.create) {
          row.append(el('span', 'name', `Create “${r.create.join(Core.SEPARATOR)}”`));
        } else {
          const on = isOn(r.id);
          row.classList.toggle('on', on);
          row.setAttribute('aria-selected', on);
          const parts = r.full ? Core.path(lib, r.id).split(Core.SEPARATOR) : [Core.topic(lib, r.id).name];
          const name = el('span', 'name');
          const leaf = parts.pop();
          if (parts.length) name.append(el('span', 'trail', parts.join(Core.SEPARATOR) + Core.SEPARATOR));
          name.append(leaf);
          const sub = el('button', 'sub', '+ Subtopic');
          sub.setAttribute('aria-label', `Add subtopic under ${leaf}`);
          sub.onclick = (e) => {
            e.stopPropagation();
            addingUnder = r;
            addingText = '';
            active = i;
            renderList();
            shadow.querySelector('.new input').focus();
          };
          row.append(el('span', 'check'), name, sub);
        }
        row.onclick = () => choose(i);
        row.onmousemove = () => active !== i && setActive(i);
        list.append(row);
        if (addingUnder && addingUnder.id === r.id && !!addingUnder.full === !!r.full) list.append(newField(r));
      });
      list.scrollTop = scroll;
      setActive(active);
      if (keepAdding) shadow.querySelector('.new input')?.focus();
    }

    function newField(r) {
      const wrap = el('div', 'new');
      wrap.style.paddingLeft = `${36 + (r.depth || 0) * 18}px`;
      const field = el('input');
      field.placeholder = `New topic under ${Core.topic(lib, r.id).name}`;
      field.setAttribute('aria-label', field.placeholder);
      field.maxLength = 120;
      field.value = addingText;
      field.oninput = () => (addingText = field.value);
      field.onkeydown = async (e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          addingUnder = null;
          input.focus();
          renderList();
        } else if (e.key === 'Enter' && field.value.trim() && !e.isComposing) {
          const id = await createAndSave([field.value], r.id);
          if (!id) return;
          addingUnder = null;
          input.focus();
          renderList();
        }
      };
      wrap.append(field);
      return wrap;
    }

    function setActive(i) {
      active = i;
      list.querySelectorAll('.row').forEach((n, j) => n.classList.toggle('active', j === i));
      if (rows.length) input.setAttribute('aria-activedescendant', `row${i}`);
      else input.removeAttribute('aria-activedescendant');
    }

    async function choose(i) {
      const r = rows[i];
      if (!r) return;
      if (r.create) {
        if (!(await createAndSave(r.create, null))) return;
      } else {
        await setTopic(r.id, !isOn(r.id));
      }
      if (query) {
        input.value = query = '';
        active = 0;
        renderList();
      }
      input.focus();
    }

    // ---- note ----

    function saveNote() {
      clearTimeout(noteTimer);
      noteTimer = 0;
      if (saved() && note.value.trim() !== saved().note) return send('setNote', { id: info.id, note: note.value });
    }
    note.oninput = () => {
      clearTimeout(noteTimer);
      noteTimer = setTimeout(saveNote, 500);
    };

    // ---- lifecycle ----

    function render() {
      renderList();
      const c = saved();
      noteWrap.hidden = !c;
      if (c) removed = null;
      remove.style.visibility = c || removed ? '' : 'hidden';
      remove.textContent = removed ? 'Undo remove' : 'Remove bookmark';
      // Don't replace text while it is being typed.
      if (shadow.activeElement !== note && !noteTimer) note.value = c?.note || '';
      place();
    }

    function place() {
      if (!anchor.isConnected) anchor = findAnchor?.() || anchor;
      if (!anchor.isConnected) return; // stay where we are
      const a = anchor.getBoundingClientRect();
      const gap = 6;
      const below = innerHeight - a.bottom - gap - 8;
      const above = a.top - gap - 8;
      const up = below < Math.min(box.scrollHeight, 420) && above > below;
      host.style.maxHeight = `${Math.max(200, up ? above : below)}px`;
      const width = box.offsetWidth;
      host.style.left = `${Math.max(8, Math.min(a.left, document.documentElement.clientWidth - width - 8))}px`;
      host.style.top = up ? 'auto' : `${a.bottom + gap}px`;
      host.style.bottom = up ? `${innerHeight - a.top + gap}px` : 'auto';
    }

    const outside = (e) => {
      const p = e.composedPath();
      if (!p.includes(host) && !p.includes(anchor)) close();
    };

    function close() {
      if (current !== self) return;
      if (noteTimer) saveNote();
      const hadFocus = document.activeElement === host;
      current = null;
      host.remove();
      document.removeEventListener('pointerdown', outside, true);
      removeEventListener('scroll', place, true);
      removeEventListener('resize', place);
      anchor.setAttribute('aria-expanded', 'false');
      if (hadFocus && anchor.isConnected) anchor.focus({ preventScroll: true });
    }

    input.oninput = () => {
      query = input.value;
      active = 0;
      addingUnder = null;
      renderList();
      list.scrollTop = 0;
      place();
    };
    input.onkeydown = (e) => {
      if (e.isComposing) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!rows.length) return;
        setActive((active + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length);
        list.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'Enter') {
        e.preventDefault();
        choose(active);
      }
    };
    shadow.addEventListener('keydown', (e) => e.key === 'Escape' && close());
    // Keep typing here from triggering the page's own shortcuts.
    for (const type of ['keydown', 'keypress', 'keyup']) host.addEventListener(type, (e) => e.stopPropagation());
    remove.onclick = async () => {
      clearTimeout(noteTimer);
      noteTimer = 0;
      if (removed) {
        await send('restoreCase', { saved: removed });
      } else {
        removed = { ...structuredClone(saved()), note: note.value.trim() };
        note.value = '';
        await send('removeCase', { id: info.id });
      }
      input.focus();
    };
    library.onclick = () => send('openLibrary');

    const self = (current = { anchor, close, update: (next) => { lib = next; render(); } });
    lib = await Core.load().catch(() => null);
    if (current !== self) return;
    if (!lib) {
      lib = Core.empty();
      error.textContent = 'Casebook was updated. Reload this page to keep saving.';
      error.hidden = false;
    }
    document.body.append(host);
    anchor.setAttribute('aria-expanded', 'true');
    render();
    input.focus({ preventScroll: true });
    document.addEventListener('pointerdown', outside, true);
    addEventListener('scroll', place, true);
    addEventListener('resize', place);
  }

  globalThis.Picker = { open, update: (lib) => current?.update(lib) };
})();
