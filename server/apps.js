import { fetchText, fetchJSON, decodeEntities } from './core.js';

const CC = { India: 'in', 'United States': 'us', 'United Kingdom': 'gb', Singapore: 'sg', 'United Arab Emirates': 'ae', Germany: 'de', France: 'fr', Canada: 'ca', Australia: 'au', Netherlands: 'nl', Ireland: 'ie', Indonesia: 'id', Malaysia: 'my', Japan: 'jp', Brazil: 'br' };
const PER_SIDE = 20;
const compact = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const root = (host) => String(host || '').toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0];

function domainMatch(app, host) {
  const site = root(app.sellerUrl);
  const domain = root(host);
  if (site && (site === domain || site.endsWith(`.${domain}`) || domain.endsWith(`.${site}`))) return true;
  return String(app.description || '').toLowerCase().includes(domain);
}

function belongs(app, name, host) {
  if (domainMatch(app, host)) return true;
  return compact(app.sellerName).startsWith(compact(name)) && compact(app.trackName).includes(compact(name));
}

async function appStore(name, host, cc) {
  const found = await fetchJSON(`https://itunes.apple.com/search?term=${encodeURIComponent(name)}&entity=software&country=${cc}&limit=10`);
  const app = (found?.results || []).filter((a) => belongs(a, name, host)).sort((a, b) => (b.userRatingCount || 0) - (a.userRatingCount || 0))[0];
  if (!app) return null;
  const pages = await Promise.all([1, 2].map((n) => fetchJSON(`https://itunes.apple.com/${cc}/rss/customerreviews/page=${n}/id=${app.trackId}/sortby=mostrecent/json`)));
  const url = app.trackViewUrl ? app.trackViewUrl.split('?')[0] : `https://apps.apple.com/${cc}/app/id${app.trackId}`;
  const reviews = pages.flatMap((p) => p?.feed?.entry || []).filter((e) => e['im:rating']).map((e) => ({
    id: e.id?.label || '',
    rating: Number(e['im:rating'].label),
    title: e.title?.label || '',
    text: String(e.content?.label || '').slice(0, 600),
    date: new Date(e.updated?.label),
    replied: null,
    url,
    source: 'App Store'
  })).filter((r) => !Number.isNaN(r.date.getTime())).sort((a, b) => b.date - a.date);
  return {
    name: 'App Store',
    verified: domainMatch(app, host),
    evidence: `App "${app.trackName}" by ${app.sellerName}${app.sellerUrl ? ` (${app.sellerUrl})` : ''}: ${String(app.description || '').replace(/\s+/g, ' ').slice(0, 300)}`,
    app: app.trackName,
    rating: app.averageUserRating ?? null,
    total: app.userRatingCount || 0,
    url,
    positive: reviews.filter((r) => r.rating === 5).slice(0, PER_SIDE),
    negative: reviews.filter((r) => r.rating <= 2).slice(0, PER_SIDE)
  };
}

const PLAY_HEADERS = { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' };

async function playReviews(id, cc, stars) {
  const req = [[['oCPfdb', JSON.stringify([null, [2, 2, [PER_SIDE, null, null], null, [null, stars]], [id, 7]]), null, 'generic']]];
  const res = await fetch(`https://play.google.com/_/PlayStoreUi/data/batchexecute?hl=en&gl=${cc.toUpperCase()}`, { method: 'POST', headers: PLAY_HEADERS, body: `f.req=${encodeURIComponent(JSON.stringify(req))}` });
  if (!res.ok) return [];
  try {
    const outer = JSON.parse((await res.text()).split('\n').slice(2).join('\n'));
    return (JSON.parse(outer[0][2])[0] || []).map((x) => ({
      id: x[0],
      rating: Number(x[2]),
      title: '',
      text: String(x[4] || '').slice(0, 600),
      date: new Date((x[5]?.[0] || 0) * 1000),
      replied: Boolean(x[7]),
      url: `https://play.google.com/store/apps/details?id=${id}&reviewId=${encodeURIComponent(x[0])}`,
      source: 'Google Play'
    }));
  } catch {
    return [];
  }
}

const parseCount = (s) => {
  const m = String(s || '').replace(/,/g, '').match(/([0-9.]+)\s*([KMB]?)/i);
  if (!m) return 0;
  return Math.round(Number(m[1]) * ({ K: 1e3, M: 1e6, B: 1e9 }[m[2].toUpperCase()] || 1));
};

async function googlePlay(name, host, cc) {
  const search = await fetchText(`https://play.google.com/store/search?q=${encodeURIComponent(name)}&c=apps&hl=en&gl=${cc.toUpperCase()}`);
  const ids = [...new Set(search.text.match(/\/store\/apps\/details\?id=[A-Za-z0-9._]+/g) || [])].map((x) => x.split('id=')[1]).slice(0, 3);
  for (const id of ids) {
    const url = `https://play.google.com/store/apps/details?id=${id}`;
    const page = await fetchText(`${url}&hl=en&gl=${cc.toUpperCase()}`);
    if (!page.ok || !page.text.includes(root(host))) continue;
    const [five, one, two] = await Promise.all([5, 1, 2].map((s) => playReviews(id, cc, s)));
    return {
      name: 'Google Play',
      verified: true,
      evidence: `Google Play app ${id}, whose page lists ${root(host)}`,
      app: decodeEntities((page.text.match(/<title[^>]*>([^<]*?)\s*-\s*Apps on Google Play/i) || [])[1] || name),
      rating: Number((page.text.match(/aria-label="Rated ([0-9.]+) stars/) || [])[1]) || null,
      total: parseCount((page.text.match(/>([0-9.,]+[KMB]?)\s*reviews</i) || [])[1]),
      url,
      positive: five.sort((a, b) => b.date - a.date).slice(0, PER_SIDE),
      negative: [...one, ...two].sort((a, b) => b.date - a.date).slice(0, PER_SIDE)
    };
  }
  return null;
}

export async function appReviews(name, host, country) {
  const cc = CC[country] || 'us';
  const [apple, play] = await Promise.all([
    appStore(name, host, cc).catch(() => null),
    googlePlay(name, host, cc).catch(() => null)
  ]);
  return [apple, play].filter((s) => s && (s.positive.length || s.negative.length || s.total));
}
