import { firecrawl, firecrawlSearch } from './core.js';

const compact = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 600);

function between(block, start, ends) {
  const i = block.search(start);
  if (i < 0) return '';
  const rest = block.slice(i).replace(start, '');
  const cut = Math.min(...ends.map((e) => { const j = rest.search(e); return j < 0 ? rest.length : j; }));
  return clean(rest.slice(0, cut));
}

export function parseCapterra(markdown, url) {
  const md = String(markdown || '');
  const head = md.match(/\n\s*([0-5]\.[0-9])\s*\(([0-9,]+)\)\s*\n/);
  const rating = head ? Number(head[1]) : null;
  const total = head ? Number(head[2].replace(/,/g, '')) : 0;
  const positive = [];
  const negative = [];
  const blocks = md.split(/\n###\s+"/).slice(1);
  blocks.forEach((block, i) => {
    const title = (block.match(/^([^"\n]{2,200})"/) || [])[1] || '';
    const posted = block.match(/\n\s*([A-Z][a-z]+ \d{1,2}, \d{4})\s*\n+(?:\s*([0-5]\.[0-9])\s*\n)?/) || [];
    const date = posted[1] ? new Date(posted[1]) : null;
    const stars = Number(posted[2] || (block.match(/\n\s*([0-5](?:\.[0-9])?)\s*\n+\s*Overall Rating/) || [])[1]) || null;
    const like = between(block, /What do you like best about[^?]*\?/, [/Negative icon/, /What do you dislike/, /Continue reading/, /Review Source/]);
    const dislike = between(block, /What do you dislike about[^?]*\?/, [/Continue reading/, /What problem/, /Review Source/, /Positive icon/]);
    const base = { title: clean(title), date, replied: null, url, source: 'Capterra' };
    if (like && !(stars && stars < 3)) positive.push({ ...base, id: `capterra-${i}-like`, rating: stars, text: like });
    if (dislike) negative.push({ ...base, id: `capterra-${i}-dislike`, rating: stars, text: dislike });
  });
  return { rating, total, positive, negative };
}

export function lowStars(markdown) {
  const filter = (String(markdown || '').split('Filter by rating')[1] || '').slice(0, 400);
  const counts = Object.fromEntries([...filter.matchAll(/(?:^|\n)\s*([1-5])\s*\(([0-9,]+)\)/g)].map((m) => [m[1], Number(m[2].replace(/,/g, ''))]));
  const present = (stars) => stars.filter((n) => counts[n] > 0);
  return (counts[1] || 0) + (counts[2] || 0) >= 5 ? present([1, 2]) : present([1, 2, 3]);
}

async function lowRated(url, stars) {
  const ticks = stars.flatMap((n) => [{ type: 'click', selector: `label[for="rating-${n}.0"]` }, { type: 'wait', milliseconds: 1500 }]);
  const page = await firecrawl(url, ['markdown'], [{ type: 'wait', milliseconds: 2000 }, ...ticks, { type: 'wait', milliseconds: 1500 }]);
  return parseCapterra(page?.markdown, url).negative.filter((r) => r.rating && r.rating < 4);
}

export async function capterraReviews(name) {
  const results = await firecrawlSearch(`${name} reviews site:capterra.com`, 5);
  const target = compact(name);
  const hit = results
    .map((r) => r.url.match(/capterra\.com\/p\/(\d+)\/([^/?#]+)/i))
    .find((m) => m && compact(decodeURIComponent(m[2])).startsWith(target));
  if (!hit) return null;
  const url = `https://www.capterra.com/p/${hit[1]}/${hit[2]}/reviews/`;
  const page = await firecrawl(url, ['markdown']);
  const parsed = parseCapterra(page?.markdown, url);
  if (!parsed.total && !parsed.positive.length) return null;
  const stars = lowStars(page?.markdown);
  const low = stars.length ? await lowRated(url, stars).catch(() => []) : [];
  const seen = new Set(low.map((r) => r.text));
  parsed.negative = [...low.map((r) => ({ ...r, id: `${r.id}-low` })), ...parsed.negative.filter((r) => !seen.has(r.text))];
  return { name: 'Capterra', app: '', url, evidence: `Capterra listing "${decodeURIComponent(hit[2])}": ${page?.metadata?.title || ''}. ${page?.metadata?.description || ''} Sample review: ${(parsed.positive[0] || parsed.negative[0] || {}).text || ''}`.slice(0, 500), ...parsed };
}
