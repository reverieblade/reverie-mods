// Item information windows. Every item or feature the page names (items.js: window.ITEM_INFO)
// becomes a button which opens a window in the style of the game's own "Show Info".
// A button written into the page with data-item="<key>" opens the same window.
{
  const info = window.ITEM_INFO || { items: {}, names: {} };
  const GLYPHS = {
    planet: '<svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="15" fill="none" stroke="currentColor" stroke-width="2"/><path d="M20 26c6 3 18 3 24 0M19 37c7 3 19 3 26 0" fill="none" stroke="currentColor" stroke-width="1.5" opacity=".6"/><ellipse cx="32" cy="32" rx="27" ry="8" fill="none" stroke="currentColor" stroke-width="1.5" transform="rotate(-18 32 32)" opacity=".8"/></svg>',
    system: '<svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="6" fill="currentColor"/><circle cx="32" cy="32" r="14" fill="none" stroke="currentColor" stroke-width="1.5" opacity=".7"/><circle cx="32" cy="32" r="24" fill="none" stroke="currentColor" stroke-width="1.5" opacity=".45"/><circle cx="46" cy="32" r="2.5" fill="currentColor"/><circle cx="15" cy="15" r="3" fill="currentColor" opacity=".8"/></svg>',
  };

  // ---- the window --------------------------------------------------------------------------
  const dialog = document.createElement('dialog');
  dialog.className = 'ii-window';
  dialog.setAttribute('aria-labelledby', 'ii-name');
  dialog.innerHTML =
    '<div class="ii-bar"><span>Information</span><button type="button" class="ii-close" aria-label="Close">✕</button></div>' +
    '<div class="ii-head"><div class="ii-icon"></div><div><div class="ii-name" id="ii-name"></div><div class="ii-group"></div></div></div>' +
    '<div class="ii-tabs" role="tablist"></div>' +
    '<div class="ii-body" role="tabpanel" tabindex="0" autofocus></div>';
  document.body.append(dialog);
  const $ = (selector) => dialog.querySelector(selector);

  function showTab(item, index) {
    [...$('.ii-tabs').children].forEach((tab, i) => tab.setAttribute('aria-selected', String(i === index)));
    const tab = item.tabs[index];
    const body = $('.ii-body');
    body.replaceChildren();
    body.scrollTop = 0;
    if (tab.p) {
      for (const text of tab.p) {
        const p = document.createElement('p');
        p.textContent = text;
        body.append(p);
      }
    } else {
      const list = document.createElement('dl');
      for (const [label, value] of tab.r) {
        const row = document.createElement('div');
        const dt = document.createElement('dt');
        const dd = document.createElement('dd');
        dt.textContent = label;
        dd.textContent = value;
        row.append(dt, dd);
        list.append(row);
      }
      body.append(list);
    }
  }

  function open(key) {
    const item = info.items[key];
    if (!item) return;
    $('.ii-name').textContent = item.n;
    $('.ii-group').textContent = item.s || '';
    const icon = $('.ii-icon');
    icon.replaceChildren();
    if (item.i) {
      const img = document.createElement('img');
      img.src = item.i;
      img.alt = '';
      img.width = 64;
      img.height = 64;
      icon.append(img);
    } else {
      icon.innerHTML = GLYPHS[item.g] || GLYPHS.planet;
    }
    const tabs = $('.ii-tabs');
    tabs.replaceChildren();
    item.tabs.forEach((tab, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('role', 'tab');
      button.textContent = tab.t;
      button.addEventListener('click', () => showTab(item, index));
      tabs.append(button);
    });
    showTab(item, 0);
    if (!dialog.open) dialog.showModal();
  }

  $('.ii-close').addEventListener('click', () => dialog.close());
  // A click on the dimmed page around the window closes it.
  dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });

  // ---- names in the page's text become buttons ---------------------------------------------
  const names = Object.keys(info.names).sort((a, b) => b.length - a.length);
  if (names.length) {
    const escape = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp('(^|[^\\w-])(' + names.map(escape).join('|') + ')(?![\\w-])', 'g');
    const SKIP = 'a, button, h1, h2, h3, th, figcaption, footer, script, style, dialog, [data-noinfo]';
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (node.nodeValue.trim() && !node.parentElement.closest(SKIP)) nodes.push(node);
    }
    for (const node of nodes) {
      const text = node.nodeValue;
      pattern.lastIndex = 0;
      let match;
      let last = 0;
      const parts = [];
      while ((match = pattern.exec(text))) {
        const start = match.index + match[1].length;
        if (start > last) parts.push(text.slice(last, start));
        const key = info.names[match[2]];
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'ii';
        button.dataset.item = key;
        // In the first column of a table the item's icon stands before its name.
        const cell = node.parentElement.closest('td');
        if (cell && cell.cellIndex === 0 && info.items[key].i) {
          const img = document.createElement('img');
          img.src = info.items[key].i;
          img.alt = '';
          img.width = 32;
          img.height = 32;
          img.loading = 'lazy';
          button.append(img);
          button.classList.add('ii-pic');
        }
        button.append(match[2]);
        parts.push(button);
        last = start + match[2].length;
      }
      if (!parts.length) continue;
      if (last < text.length) parts.push(text.slice(last));
      node.replaceWith(...parts);
    }
  }

  document.addEventListener('click', (event) => {
    const trigger = event.target.closest('[data-item]');
    if (trigger && !dialog.contains(trigger)) open(trigger.dataset.item);
  });
}
