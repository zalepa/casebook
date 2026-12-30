// The library page: used as the side panel and as a full tab.
(async function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  };
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  let lib = await Core.load();
  const collapsed = new Set((await chrome.storage.local.get('collapsed')).collapsed || []);
  let drag = null; // { type: 'topic', id } or { type: 'case', id, from }

  // ---- outline ----

  function matcher() {
    const words = $('search').value.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return null;
    return (c, topicId) => {
      const hay = [c.title, c.cite, c.court, c.year, c.note, topicId ? Core.path(lib, topicId) : ''].join(' ').toLowerCase();
      return words.every((w) => hay.includes(w));
    };
  }

  function render() {
    // A re-render replaces the focused element; put focus back on its successor.
    const focusKey = document.activeElement?.dataset?.key;
    const match = matcher();
    const cases = Object.values(lib.cases).sort((a, b) => a.added - b.added);
    const inTopic = (id) => cases.filter((c) => c.topics.includes(id));
    const outline = $('outline');
    outline.replaceChildren();

    const renderLevel = (parent) => {
      const ul = el('ul');
      for (const t of Core.children(lib, parent)) {
        const below = renderLevel(t.id);
        const own = inTopic(t.id).filter((c) => !match || match(c, t.id));
        if (match && !own.length && !below.childElementCount) {
          // Still show a topic that matches by name but holds no cases.
          if (!match({}, t.id)) continue;
        }
        const ids = new Set(Core.subtree(lib, t.id));
        const count = match ? null : cases.filter((c) => c.topics.some((x) => ids.has(x))).length;
        const li = el('li');
        const hasContent = below.childElementCount + own.length > 0;
        const expanded = !!match || !collapsed.has(t.id);
        li.append(topicRow(t, count, hasContent, expanded));
        if (hasContent && expanded) {
          below.append(...own.map((c) => caseRow(c, t.id)));
          li.append(below);
        }
        ul.append(li);
      }
      return ul;
    };

    const tree = renderLevel(null);
    if (tree.childElementCount) outline.append(tree);

    const unfiled = cases.filter((c) => !c.topics.length && (!match || match(c, null)));
    if (unfiled.length) {
      const ul = el('ul');
      const li = el('li');
      const expanded = !!match || !collapsed.has('unfiled');
      const row = el('div', 'row topic');
      row.append(toggle('unfiled', 'Unfiled', match ? null : unfiled.length, true, expanded));
      li.append(row);
      if (expanded) {
        const inner = el('ul');
        inner.append(...unfiled.map((c) => caseRow(c, null)));
        li.append(inner);
      }
      ul.append(li);
      outline.append(ul);
    }

    if (!outline.childElementCount) {
      const box = el('div', 'empty');
      if (match) box.append(el('h2', '', 'Nothing matches'), el('p', '', 'Try a party name, citation, court or a word from your notes.'));
      else {
        box.append(
          el('h2', '', 'No topics yet'),
          el('p', '', 'Create your first topic here, or choose “Add to topic” on any case in Google Scholar.')
        );
      }
      outline.append(box);
    }
    if (focusKey) outline.querySelector(`[data-key="${CSS.escape(focusKey)}"]`)?.focus();
  }

  function toggle(id, name, count, hasContent, expanded) {
    const button = el('button', `toggle${hasContent ? '' : ' leaf'}`);
    button.dataset.key = `toggle ${id}`;
    const label = el('span', '', name);
    if (count !== null) label.append(' ', el('span', 'count', count));
    button.append(label);
    if (hasContent) button.setAttribute('aria-expanded', expanded);
    button.onclick = () => {
      if (!hasContent || matcher()) return;
      if (!collapsed.delete(id)) collapsed.add(id);
      chrome.storage.local.set({ collapsed: [...collapsed] });
      render();
    };
    return button;
  }

  function tools(...items) {
    const box = el('div', 'tools');
    for (const [text, label, onclick] of items) {
      const b = el('button', '', text);
      b.setAttribute('aria-label', label);
      b.onclick = () => onclick(b);
      box.append(b);
    }
    return box;
  }

  function topicRow(t, count, hasContent, expanded) {
    const row = el('div', 'row topic');
    row.append(
      toggle(t.id, t.name, count, hasContent, expanded),
      tools(
        ['Add subtopic', `Add subtopic under ${t.name}`, () => editTopic(null, t.id)],
        ['Edit', `Rename or move ${t.name}`, () => editTopic(t)],
        ['Delete', `Delete ${t.name}`, () => deleteTopic(t)]
      )
    );
    draggable(row, { type: 'topic', id: t.id });
    dropTarget(row, t);
    return row;
  }

  function caseRow(c, topicId) {
    const li = el('li');
    const row = el('div', 'row case');
    const body = el('div', 'body');
    const link = el('a', '', c.title);
    link.href = Core.caseUrl(c.id);
    link.target = '_blank';
    link.rel = 'noopener';
    link.draggable = false;
    link.dataset.key = `case ${c.id} ${topicId}`;
    body.append(link);
    const meta = [c.cite, [c.court, c.year].filter(Boolean).join(' ')].filter(Boolean).join(' · ');
    if (meta) body.append(el('div', 'meta', meta));
    if (c.note) body.append(el('div', 'note', c.note));
    row.append(
      body,
      tools(
        ['Edit', `Edit topics and note for ${c.title}`, () => Picker.open(link, c, {
          showLibraryLink: false,
          findAnchor: () => $('outline').querySelector(`[data-key^="case ${c.id} "]`),
        })],
        ['Remove', `Remove ${c.title}`, () => removeCase(c, topicId)]
      )
    );
    draggable(row, { type: 'case', id: c.id, from: topicId });
    li.append(row);
    return li;
  }

  // ---- drag and drop ----

  function draggable(row, what) {
    row.draggable = true;
    row.ondragstart = (e) => {
      drag = what;
      e.dataTransfer.effectAllowed = 'copyMove';
      e.dataTransfer.setData('text/plain', what.type === 'case' ? Core.caseUrl(what.id) : Core.path(lib, what.id));
      row.classList.add('dragging');
    };
    row.ondragend = () => {
      drag = null;
      row.classList.remove('dragging');
    };
  }

  function dropTarget(row, t) {
    const clear = () => row.classList.remove('drop-in', 'drop-before', 'drop-after');
    const zone = (e) => {
      if (drag.type === 'case') return 'in';
      const r = row.getBoundingClientRect();
      const y = (e.clientY - r.top) / r.height;
      return y < 0.28 ? 'before' : y > 0.72 ? 'after' : 'in';
    };
    row.ondragover = (e) => {
      if (!drag || (drag.type === 'topic' && Core.subtree(lib, drag.id).includes(t.id))) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = e.ctrlKey || e.altKey ? 'copy' : 'move';
      clear();
      row.classList.add(`drop-${zone(e)}`);
    };
    row.ondragleave = clear;
    row.ondrop = (e) => {
      if (!drag) return;
      e.preventDefault();
      clear();
      const where = zone(e);
      if (drag.type === 'case') {
        if (drag.from !== t.id) send('moveCase', { id: drag.id, from: drag.from, to: t.id, copy: e.ctrlKey || e.altKey });
      } else if (where === 'in') {
        send('moveTopic', { id: drag.id, parent: t.id });
      } else {
        const siblings = Core.children(lib, t.parent).filter((s) => s.id !== drag.id);
        const next = siblings[siblings.findIndex((s) => s.id === t.id) + (where === 'after' ? 1 : 0)];
        send('moveTopic', { id: drag.id, parent: t.parent, before: next?.id ?? null });
      }
    };
  }

  // ---- actions ----

  let toastTimer = 0;
  function toast(text, undo) {
    const box = $('toast');
    box.querySelector('span').textContent = text;
    const button = box.querySelector('button');
    button.hidden = !undo;
    button.onclick = () => {
      box.hidden = true;
      undo();
    };
    box.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (box.hidden = true), undo ? 8000 : 5000);
  }

  async function send(op, args) {
    try {
      return await Core.send(op, args);
    } catch (e) {
      toast(e.message);
    }
  }

  // Removes from this topic only when the case is also filed elsewhere.
  async function removeCase(c, topicId) {
    const saved = structuredClone(c);
    if (c.topics.length > 1) {
      await send('setCaseTopic', { info: c, topicId, on: false });
      toast(`Removed from ${Core.topic(lib, topicId)?.name}`, () => send('setCaseTopic', { info: saved, topicId, on: true }));
    } else {
      await send('removeCase', { id: c.id });
      toast('Bookmark removed', () => send('restoreCase', { saved }));
    }
  }

  function editTopic(t, parent = t?.parent ?? null) {
    const dialog = $('topic-dialog');
    const select = $('topic-parent');
    $('topic-heading').textContent = t ? 'Edit topic' : 'New topic';
    $('topic-save').textContent = t ? 'Save' : 'Create topic';
    $('topic-name').value = t?.name || '';
    $('topic-error').textContent = '';
    const banned = new Set(t ? Core.subtree(lib, t.id) : []);
    const top = new Option('Top level', '');
    select.replaceChildren(
      top,
      ...Core.flatten(lib)
        .filter((x) => !banned.has(x.id))
        .map((x) => new Option('\u2003'.repeat(x.depth) + x.name, x.id))
    );
    select.value = parent || '';
    dialog.querySelector('form').onsubmit = async (e) => {
      e.preventDefault();
      const name = $('topic-name').value.trim();
      const to = select.value || null;
      try {
        if (!name) throw new Error('Enter a topic name.');
        if (t) await Core.send('editTopic', { id: t.id, name, parent: to });
        else {
          if (Core.children(lib, to).some((x) => x.name.toLowerCase() === name.toLowerCase())) {
            throw new Error(`There is already a topic called “${name}” there.`);
          }
          await Core.send('addTopic', { names: [name], parent: to });
          if (to && collapsed.delete(to)) {
            chrome.storage.local.set({ collapsed: [...collapsed] });
            render();
          }
        }
        dialog.close();
      } catch (err) {
        $('topic-error').textContent = err.message;
      }
    };
    dialog.showModal();
    $('topic-name').select();
  }

  function deleteTopic(t) {
    const dialog = $('delete-dialog');
    const ids = new Set(Core.subtree(lib, t.id));
    const stranded = Object.values(lib.cases).filter((c) => c.topics.length && c.topics.every((x) => ids.has(x))).length;
    $('delete-heading').textContent = `Delete “${t.name}”?`;
    const parts = [];
    if (ids.size > 1) parts.push(`This also deletes ${plural(ids.size - 1, 'subtopic')}.`);
    parts.push(stranded ? `${plural(stranded, 'case')} filed only here will move to Unfiled.` : 'No cases will be lost.');
    $('delete-text').textContent = parts.join(' ');
    dialog.returnValue = '';
    dialog.onclose = () => dialog.returnValue === 'delete' && send('deleteTopic', { id: t.id });
    dialog.showModal();
  }

  for (const b of document.querySelectorAll('[data-close]')) b.onclick = () => b.closest('dialog').close('');

  $('new-topic').onclick = () => editTopic(null);
  $('search').oninput = render;

  $('export').onclick = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(lib, null, 2)], { type: 'application/json' }));
    const a = el('a');
    a.href = url;
    a.download = `casebook-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  };
  $('import').onclick = () => $('file').click();
  $('file').onchange = async () => {
    const file = $('file').files[0];
    $('file').value = '';
    if (!file) return;
    let data;
    try {
      data = JSON.parse(await file.text());
    } catch {
      return toast('That file isn’t a Casebook backup.');
    }
    const added = await send('importLibrary', { data });
    if (added) toast(`Added ${plural(added.topics, 'topic')} and ${plural(added.cases, 'case')}`);
  };

  // getCurrent() finds a tab only when this page is one, not in the side panel.
  chrome.tabs.getCurrent().then((tab) => ($('open-tab').hidden = !!tab));
  $('open-tab').onclick = () => send('openLibrary');

  Core.onChange((next) => {
    lib = next;
    render();
    Picker.update(next);
  });
  render();
})();
