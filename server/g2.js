import { firecrawl, firecrawlSearch } from './core.js';

const CONCERN = /\b(though|however|but|while noting|downside|issue|issues|miss|misses|expensive|pricing|cost|costly|slow|bug|bugs|limit|limited|wish|lacks?|difficult|confusing|uncertain)\b/i;
const compact = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const clean = (s) => String(s || '').replace(/Review collected by and hosted on G2\.com\.?/gi, '').replace(/Show More/gi, '').replace(/\s+/g, ' ').trim().slice(0, 600);

function section(chunk, label) {
  const m = chunk.match(new RegExp(`####\\s*What do you ${label}[^?]*\\?\\s*([\\s\\S]*?)(?=####|Show More\\s*Show More|$)`, 'i'));
  return m ? clean(m[1]) : '';
}

export function parseG2(markdown, slug) {
  const md = String(markdown || '');
  const rating = Number((md.match(/([0-9.]+) out of 5 stars/i) || [])[1]) || null;
  const total = Number(((md.match(/([0-9,]+) reviews/i) || [])[1] || '0').replace(/,/g, ''));
  const parts = md.split(/\[Report a Concern\]\(https:\/\/www\.g2\.com\/survey_responses\/(\d+)\/concerns\/new\)/);
  const positive = [];
  const negative = [];
  for (let i = 1; i < parts.length; i += 2) {
    const id = parts[i];
    const chunk = parts[i + 1] || '';
    let like = section(chunk, 'like best');
    let dislike = section(chunk, 'dislike');
    let summary = '';
    if (!like && !dislike) {
      const m = chunk.match(/^\s*([0-5](?:\.5)?)\/5\s*\n+([\s\S]*?)\n+\[View Full Review\]/);
      summary = m ? clean(m[2]) : '';
      if (!summary) continue;
    }
    const dates = (parts[i - 1].match(/\b(\d{1,2}\/\d{1,2}\/\d{4})\b/g) || []);
    const date = dates.length ? new Date(dates[dates.length - 1]) : null;
    const stars = Number((chunk.match(/\n\s*([0-5](?:\.5)?)\/5\s*\n/) || [])[1]) || null;
    const title = ((chunk.match(/"([^"\n]{4,160})"/) || [])[1] || '').trim();
    const base = { rating: stars, title, date, replied: null, url: `https://www.g2.com/products/${slug}/reviews/${slug}-review-${id}`, source: 'G2' };
    if (summary) {
      if (!stars || stars >= 4) like = summary;
      if ((stars && stars <= 3) || CONCERN.test(summary)) dislike = summary;
    }
    if (like) positive.push({ ...base, id: `${id}-like`, text: like });
    if (dislike) negative.push({ ...base, id: `${id}-${summary ? 'mixed' : 'dislike'}`, text: dislike });
  }
  return { rating, total, positive, negative };
}

export async function g2Reviews(name) {
  const results = await firecrawlSearch(`${name} reviews site:g2.com`, 5);
  const target = compact(name);
  const slug = results
    .map((r) => ({ slug: (r.url.match(/g2\.com\/products\/([a-z0-9-]+)/i) || [])[1], title: r.title }))
    .find((r) => r.slug && compact(r.slug).startsWith(target) && compact(r.title).includes(target))?.slug;
  if (!slug) return null;
  const page = await firecrawl(`https://www.g2.com/products/${slug}/reviews?order=most_recent`, ['markdown']);
  const parsed = parseG2(page?.markdown, slug);
  if (!parsed.total && !parsed.positive.length) return null;
  return { name: 'G2', app: '', url: `https://www.g2.com/products/${slug}/reviews`, evidence: `G2 listing "${slug}": ${page?.metadata?.title || ''}. ${page?.metadata?.description || ''} Sample review: ${(parsed.positive[0] || parsed.negative[0] || {}).text || ''}`.slice(0, 500), ...parsed };
}
