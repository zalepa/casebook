// Adds the "Add to topic" button to Google Scholar results and case pages.
(async function () {
  'use strict';

  const text = (node) => (node?.textContent || '').replace(/\s+/g, ' ').trim();

  function caseIdFrom(href) {
    try {
      const url = new URL(href, location.href);
      const id = url.searchParams.get('case');
      return url.pathname === '/scholar_case' && Core.isCaseId(id) ? id : null;
    } catch {
      return null;
    }
  }

  // "Supreme Court, 1969" or "Supreme Court 1969"
  function splitCourt(s) {
    const m = s.match(/^(.*?),?\s*\b((?:1[6-9]|20)\d\d)$/);
    return m ? { court: m[1], year: m[2] } : { court: s, year: '' };
  }

  // Result byline: "134 S. Ct. 2347, 573 US 208 - Supreme Court, 2014 - Google Scholar"
  function fromResult(row, link, id) {
    const parts = text(row.querySelector('.gs_a')).split(/\s+[-–]\s+/);
    if (/^google scholar$/i.test(parts[parts.length - 1])) parts.pop();
    const court = parts.length > 1 || !/^\d+ /.test(parts[0]) ? parts.pop() : '';
    return { id, title: text(link), cite: parts.join(' - '), ...splitCourt(court || '') };
  }

  // Citation line: "Powell v. McCormack, 395 US 486 - Supreme Court 1969"
  // The page title is the same text plus " - Google Scholar".
  function fromCasePage(id) {
    const line =
      text(document.querySelector('#gsl_reference, #gs_reference')) ||
      document.title.replace(/\s+-\s+Google Scholar\s*$/i, '').trim();
    const at = line.lastIndexOf(' - ');
    const name = (at < 0 ? line : line.slice(0, at)).split(/,\s+/);
    const cites = [];
    while (name.length > 1 && /^\d+ .*\d/.test(name[name.length - 1])) cites.unshift(name.pop());
    return {
      id,
      title: name.join(', ') || text(document.querySelector('#gsl_case_name')),
      cite: cites.join(', '),
      ...splitCourt(at < 0 ? '' : line.slice(at + 3)),
    };
  }

  let lib = await Core.load();
  const buttons = []; // { button, info }

  const shorten = (s) => (s.length > 32 ? `${s.slice(0, 31).trimEnd()}…` : s);

  function paint({ button, info }) {
    const c = lib.cases[info.id];
    const topics = c?.topics.filter((t) => Core.topic(lib, t)) || [];
    button.classList.toggle('cbk-saved', !!c);
    if (!c) button.textContent = 'Add to topic';
    else if (!topics.length) button.textContent = 'Unfiled';
    else button.textContent = topics.length === 1 ? shorten(Core.topic(lib, topics[0]).name) : `${topics.length} topics`;
    const where = topics.map((t) => Core.path(lib, t)).join('\n');
    button.title = !c ? 'Bookmark this case in Casebook' : where || 'Saved in Casebook without a topic';
    button.setAttribute('aria-label', c ? `Saved in ${where || 'Unfiled'}. Change topics` : `Add ${info.title} to a topic`);
  }

  function addButton(info, className) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `cbk-btn ${className}`;
    button.setAttribute('aria-haspopup', 'dialog');
    button.setAttribute('aria-expanded', 'false');
    button.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      Picker.open(button, info);
    });
    const entry = { button, info };
    buttons.push(entry);
    paint(entry);
    return button;
  }

  function scanResults() {
    for (const row of document.querySelectorAll('.gs_r[data-cid]:not([data-cbk])')) {
      const link = row.querySelector('.gs_rt a[href]');
      const id = link && caseIdFrom(link.href);
      if (!id) continue; // articles, books and citation-only results
      row.dataset.cbk = '1';
      const button = addButton(fromResult(row, link, id), 'cbk-result');
      // The "Save / Cite / Cited by" line; .gs_ggs is the PDF link beside the result.
      const actions = [...row.querySelectorAll('.gs_fl:not(.gs_ggs)')].filter((n) => !n.closest('.gs_ggs')).pop();
      if (actions) actions.append(button);
      else (row.querySelector('.gs_ri') || row).append(button);
    }
  }

  // Google's "unusual traffic" page keeps the case's address but has no case on it.
  const showsCase =
    document.querySelector('#gs_opinion, #gsl_reference, #gs_reference, #gsl_case_name') ||
    /\s-\s+Google Scholar\s*$/i.test(document.title);
  const pageCase = showsCase && caseIdFrom(location.href);
  if (pageCase) {
    const info = fromCasePage(pageCase);
    document.body.append(addButton(info, 'cbk-page'));
    const c = lib.cases[pageCase];
    // Saved from a results page with a shortened name? Fill in the full one.
    if (c && [c.title, c.cite, c.court].some((s) => !s || s.includes('…'))) {
      Core.send('updateDetails', { info }).catch(() => {});
    }
  }
  scanResults();

  // Results can be added later, e.g. by auto-paging extensions.
  let pending = 0;
  new MutationObserver(() => {
    pending ||= setTimeout(() => {
      pending = 0;
      scanResults();
    }, 200);
  }).observe(document.body, { childList: true, subtree: true });

  Core.onChange((next) => {
    lib = next;
    buttons.forEach(paint);
    Picker.update(next);
  });
})();
