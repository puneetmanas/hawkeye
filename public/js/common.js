export const CONFIG = {
  appName: 'Hawkeye',
  apiBase: '/api',
  sampleId: 'kitepay'
};

export function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export async function getJSON(url) {
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`Request failed: ${res.status}`);
  return res.json();
}

export function normaliseSite(input) {
  const raw = String(input || '').trim();
  if (!raw) return null;
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  try {
    const url = new URL(withScheme);
    if (!url.hostname.includes('.') || url.hostname.endsWith('.')) return null;
    return { href: `${url.protocol}//${url.hostname}`, host: url.hostname.replace(/^www\./, '') };
  } catch {
    return null;
  }
}

export function barsHTML(items, { tone = 'series', key = 'count', suffix = '', max, wide = false, label } = {}) {
  const top = max ?? Math.max(1, ...items.map((i) => Number(i[key]) || 0));
  const rows = items.map((item, i) => {
    const value = Number(item[key]) || 0;
    const width = Math.max(0, Math.min(100, (value / top) * 100));
    return `<li class="bar">
      <span class="bar__label" title="${esc(item.label)}">${esc(item.label)}</span>
      <span class="bar__track" aria-hidden="true"><span class="bar__fill bar__fill--${tone}" style="width:${width.toFixed(1)}%;--i:${i}"></span></span>
      <span class="bar__value">${esc(value)}${esc(suffix)}</span>
    </li>`;
  }).join('');
  const aria = label ? ` aria-label="${esc(label)}"` : '';
  return `<ul class="bars${wide ? ' bars--wide' : ''}"${aria}>${rows}</ul>`;
}

export function keepLastWords(root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node.textContent.trim().split(/\s+/).length >= 4) node.textContent = node.textContent.replace(/\s+(\S{1,18})(\s*)$/, '\u00a0$1$2');
  }
}

export const logoSVG = `<svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true"><circle cx="13" cy="13" r="12" fill="none" stroke="#45e0b4" stroke-width="1.5"/><circle cx="13" cy="13" r="6.5" fill="none" stroke="#45e0b4" stroke-width="1.5" opacity="0.55"/><circle cx="13" cy="13" r="2.5" fill="#45e0b4"/></svg>`;

const stroke = (paths, size = 22) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;

export const icons = {
  company: stroke('<path d="M4 21V5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v16"/><path d="M15 9h4a1 1 0 0 1 1 1v11"/><path d="M3 21h18"/><path d="M8 8h3M8 12h3M8 16h3"/>'),
  hiring: stroke('<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/><path d="M3 13h18"/>'),
  reviews: stroke('<path d="M12 3.5l2.6 5.3 5.8.8-4.2 4.1 1 5.8L12 16.8l-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z"/>'),
  conversations: stroke('<path d="M4 5h16v11H9l-5 4z"/>'),
  keywords: stroke('<path d="M9 4L7 20M17 4l-2 16M4 9h16M3 15h16"/>'),
  news: stroke('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 8h10M7 12h10M7 16h6"/>'),
  radar: stroke('<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><path d="M12 12l6.5-6.5"/><circle cx="12" cy="12" r="1"/>'),
  gaps: stroke('<path d="M12 3l8 3v6c0 4.5-3.4 8.2-8 9-4.6-.8-8-4.5-8-9V6z"/><path d="M9 12.5l2 2 4-4.5"/>'),
  info: stroke('<circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><path d="M12 8h.01"/>', 20),
  check: stroke('<circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.7 2.7L16.5 9.5"/>', 24),
  wait: stroke('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>', 24)
};

export const externalIcon = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 5h5v5"/><path d="M19 5l-8 8"/><path d="M18 14v4a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h4"/></svg>';

export function sourceLink(url, label = 'View source') {
  if (!url || !/^https?:\/\//i.test(url)) return '';
  return `<a class="source-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label)}${externalIcon}<span class="sr-only"> (opens in a new tab)</span></a>`;
}

export function mountLogo() {
  document.querySelectorAll('[data-logo]').forEach((node) => { node.innerHTML = logoSVG; });
}
