// Data model and every operation on it. No DOM or chrome.* use, so it runs in
// the service worker, in pages, in content scripts and in Node tests.
//
// library = {
//   version: 1,
//   topics: [{ id, name, parent }],   // array order is the order of siblings
//   cases:  { [caseId]: { id, title, cite, court, year, note, added, topics: [topicId] } },
//   recent: [topicId]                 // most recently used first
// }
(function (root) {
  'use strict';

  const SEPARATOR = ' › ';
  const MAX_RECENT = 3;
  const empty = () => ({ version: 1, topics: [], cases: {}, recent: [] });
  const clean = (s, max = 500) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
  const same = (a, b) => a.toLowerCase() === b.toLowerCase();
  const isCaseId = (id) => typeof id === 'string' && /^\d{1,20}$/.test(id);
  const caseUrl = (id) => `https://scholar.google.com/scholar_case?case=${id}`;

  const topic = (lib, id) => lib.topics.find((t) => t.id === id);
  const children = (lib, parent) => lib.topics.filter((t) => t.parent === parent);

  function path(lib, id) {
    const names = [];
    for (let t = topic(lib, id); t; t = topic(lib, t.parent)) names.unshift(t.name);
    return names.join(SEPARATOR);
  }

  // The topic and everything below it.
  function subtree(lib, id) {
    const ids = [id];
    for (let i = 0; i < ids.length; i++) ids.push(...children(lib, ids[i]).map((t) => t.id));
    return ids;
  }

  // Topics in display order, with their depth.
  function flatten(lib, parent = null, depth = 0) {
    return children(lib, parent).flatMap((t) => [{ ...t, depth }, ...flatten(lib, t.id, depth + 1)]);
  }

  const parsePath = (text) => text.split(/[>›]/).map((s) => clean(s, 120)).filter(Boolean);

  function requireTopic(lib, id) {
    const t = topic(lib, id);
    if (!t) throw new Error('That topic no longer exists.');
    return t;
  }

  function requireUnique(lib, name, parent, exceptId) {
    if (children(lib, parent).some((t) => t.id !== exceptId && same(t.name, name))) {
      throw new Error(`There is already a topic called “${name}” there.`);
    }
  }

  function cleanCase(info) {
    if (!isCaseId(info?.id)) throw new Error('This page has no Google Scholar case number.');
    return {
      id: info.id,
      title: clean(info.title) || `Case ${info.id}`,
      cite: clean(info.cite),
      court: clean(info.court),
      year: clean(info.year, 4),
    };
  }

  // Search results shorten long names with "…"; the case page has the full one.
  function mergeDetails(saved, fresh) {
    for (const key of ['title', 'cite', 'court', 'year']) {
      const worse = !saved[key] || (saved[key].includes('…') && !fresh[key].includes('…'));
      if (fresh[key] && worse) saved[key] = fresh[key];
    }
  }

  const ops = {
    // Creates whatever part of the path is missing; returns the last topic's id.
    addTopic(lib, { names, parent = null }) {
      if (parent !== null) requireTopic(lib, parent);
      names = names.map((n) => clean(n, 120)).filter(Boolean);
      if (!names.length) throw new Error('Enter a topic name.');
      for (const name of names) {
        let t = children(lib, parent).find((c) => same(c.name, name));
        if (!t) {
          t = { id: crypto.randomUUID(), name, parent };
          lib.topics.push(t);
        }
        parent = t.id;
      }
      return parent;
    },

    editTopic(lib, { id, name, parent }) {
      const t = requireTopic(lib, id);
      name = clean(name, 120);
      if (!name) throw new Error('Enter a topic name.');
      if (parent !== t.parent) ops.moveTopic(lib, { id, parent, name });
      else requireUnique(lib, name, parent, id);
      t.name = name;
    },

    // `before` is the sibling to land in front of; omit it to go last.
    moveTopic(lib, { id, parent, before = null, name }) {
      const t = requireTopic(lib, id);
      if (parent !== null) requireTopic(lib, parent);
      if (subtree(lib, id).includes(parent)) throw new Error('A topic can’t go inside itself.');
      if (before === id) return;
      requireUnique(lib, name ?? t.name, parent, id);
      lib.topics.splice(lib.topics.indexOf(t), 1);
      t.parent = parent;
      const at = before === null ? -1 : lib.topics.findIndex((x) => x.id === before);
      lib.topics.splice(at < 0 ? lib.topics.length : at, 0, t);
    },

    // Cases are kept: any left without a topic show up under Unfiled.
    deleteTopic(lib, { id }) {
      const gone = new Set(subtree(lib, id));
      lib.topics = lib.topics.filter((t) => !gone.has(t.id));
      lib.recent = lib.recent.filter((t) => !gone.has(t));
      for (const c of Object.values(lib.cases)) c.topics = c.topics.filter((t) => !gone.has(t));
    },

    setCaseTopic(lib, { info, topicId, on }) {
      const fresh = cleanCase(info);
      let c = lib.cases[fresh.id];
      if (on) {
        requireTopic(lib, topicId);
        if (c) mergeDetails(c, fresh);
        else c = lib.cases[fresh.id] = { ...fresh, note: '', added: Date.now(), topics: [] };
        if (!c.topics.includes(topicId)) c.topics.push(topicId);
        lib.recent = [topicId, ...lib.recent.filter((t) => t !== topicId)].slice(0, MAX_RECENT);
      } else if (c) {
        c.topics = c.topics.filter((t) => t !== topicId);
        // A note is work worth keeping, so a noted case becomes Unfiled instead.
        if (!c.topics.length && !c.note) delete lib.cases[c.id];
      }
    },

    moveCase(lib, { id, from, to, copy }) {
      const c = lib.cases[id];
      if (!c) return;
      requireTopic(lib, to);
      if (!copy) c.topics = c.topics.filter((t) => t !== from);
      if (!c.topics.includes(to)) c.topics.push(to);
    },

    updateDetails(lib, { info }) {
      const c = lib.cases[info.id];
      if (c) mergeDetails(c, cleanCase(info));
    },

    setNote(lib, { id, note }) {
      if (lib.cases[id]) lib.cases[id].note = String(note).trim().slice(0, 20000);
    },

    removeCase(lib, { id }) {
      delete lib.cases[id];
    },

    // Undo for removeCase.
    restoreCase(lib, { saved }) {
      if (lib.cases[saved.id]) return;
      lib.cases[saved.id] = { ...saved, topics: saved.topics.filter((t) => topic(lib, t)) };
    },

    // Merges a backup in. Existing topics, cases and notes are never overwritten.
    importLibrary(lib, { data }) {
      if (data?.version !== 1 || !Array.isArray(data.topics) || typeof data.cases !== 'object' || !data.cases) {
        throw new Error('That file isn’t a Casebook backup.');
      }
      const added = { topics: 0, cases: 0 };
      const incoming = data.topics.filter((t) => t && typeof t.id === 'string' && clean(t.name));
      const idMap = new Map();
      // Parents first. Topics in a loop are never reached, so they are dropped.
      const walk = (fileParent, parent) => {
        for (const t of incoming.filter((x) => (x.parent ?? null) === fileParent)) {
          if (idMap.has(t.id)) continue;
          const name = clean(t.name, 120);
          let mine = topic(lib, t.id) || children(lib, parent).find((x) => same(x.name, name));
          if (!mine) {
            mine = { id: t.id, name, parent };
            lib.topics.push(mine);
            added.topics++;
          }
          idMap.set(t.id, mine.id);
          walk(t.id, mine.id);
        }
      };
      walk(null, null);
      for (const raw of Object.values(data.cases)) {
        if (!isCaseId(raw?.id)) continue;
        const fresh = cleanCase(raw);
        const note = typeof raw.note === 'string' ? raw.note.slice(0, 20000) : '';
        const topics = (Array.isArray(raw.topics) ? raw.topics : []).map((t) => idMap.get(t)).filter(Boolean);
        let c = lib.cases[fresh.id];
        if (!c) {
          c = lib.cases[fresh.id] = { ...fresh, note: '', added: Number(raw.added) || Date.now(), topics: [] };
          added.cases++;
        }
        mergeDetails(c, fresh);
        c.note ||= note;
        c.topics = [...new Set([...c.topics, ...topics])];
      }
      return added;
    },
  };

  const Core = { SEPARATOR, empty, caseUrl, isCaseId, topic, children, path, subtree, flatten, parsePath, ops };

  // Page-side helpers. Reads go straight to storage; writes go through the
  // service worker, which queues them so two tabs can't overwrite each other.
  Core.load = async () => (await chrome.storage.local.get('library')).library || empty();
  Core.onChange = (fn) =>
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes.library) fn(changes.library.newValue || empty());
    });
  Core.send = async (op, args = {}) => {
    // After an update, scripts in tabs that were already open lose their link.
    if (!chrome.runtime?.id) throw new Error('Casebook was updated. Reload this page to keep saving.');
    const reply = await chrome.runtime.sendMessage({ op, args });
    if (!reply) throw new Error('Casebook didn’t respond. Reload this page and try again.');
    if (reply.error) throw new Error(reply.error);
    return reply.result;
  };

  root.Core = Core;
  if (typeof module !== 'undefined') module.exports = Core;
})(globalThis);
