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
    const date = new Date((block.match(/\n\s*([A-Z][a-z]+ \d{1,2}, \d{4})\s*\n/) || [])[1] || Date.now());
    const stars = Number((block.match(/\n\s*([0-5](?:\.[0-9])?)\s*\n+\s*Overall Rating/) || [])[1]) || null;
    const like = between(block, /What do you like best about[^?]*\?/, [/Negative icon/, /What do you dislike/, /Continue reading/, /Review Source/]);
    const dislike = between(block, /What do you dislike about[^?]*\?/, [/Continue reading/, /What problem/, /Review Source/, /Positive icon/]);
    const base = { title: clean(title), date, replied: null, url, source: 'Capterra' };
    if (like && !(stars && stars <= 2)) positive.push({ ...base, id: `capterra-${i}-like`, rating: stars, text: like });
    if (dislike) negative.push({ ...base, id: `capterra-${i}-dislike`, rating: null, text: dislike });
  });
  return { rating, total, positive, negative };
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
  return { name: 'Capterra', app: '', url, evidence: `Capterra listing "${decodeURIComponent(hit[2])}": ${page?.metadata?.title || ''}. ${page?.metadata?.description || ''} Sample review: ${(parsed.positive[0] || parsed.negative[0] || {}).text || ''}`.slice(0, 500), ...parsed };
}
