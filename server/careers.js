import { fetchText, fetchJSON, firecrawl, firecrawlSearch, runActor, decodeEntities, toDate, onHost } from './core.js';
import { extractJobs } from './analyse.js';

const DAY = 86400000;
const MAX_ROLES = 200;

const SKIP_SLUGS = /^(embed|api|v\d|js|jobs|job_board|careers|static|assets|www|en|search)$/i;

const PATTERNS = [
  ['greenhouse', /greenhouse\.io\/(?:embed\/)?job_board(?:\/js)?\?for=([A-Za-z0-9_-]+)/i],
  ['greenhouse', /(?:boards|job-boards)(?:\.eu)?\.greenhouse\.io\/([A-Za-z0-9_-]+)/i],
  ['greenhouse', /boards-api\.greenhouse\.io\/v1\/boards\/([A-Za-z0-9_-]+)/i],
  ['lever', /jobs\.(?:eu\.)?lever\.co\/([A-Za-z0-9_-]+)/i],
  ['ashby', /jobs\.ashbyhq\.com\/([A-Za-z0-9_.%-]+)/i],
  ['workable', /apply\.workable\.com\/([A-Za-z0-9_-]+)/i],
  ['smartrecruiters', /(?:jobs|careers)\.smartrecruiters\.com\/([A-Za-z0-9_-]+)/i],
  ['recruitee', /\/\/([A-Za-z0-9-]+)\.recruitee\.com/i],
  ['workday', /\/\/([a-z0-9-]+\.wd\d+\.myworkdayjobs\.com\/(?:[a-z]{2}-[A-Z]{2}\/)?[A-Za-z0-9_-]+)/i]
];

const EXTERNAL_CAREERS = /pyjamahr\.com|keka\.com\/careers|darwinbox|zohorecruit|freshteam\.com|bamboohr\.com\/careers|breezy\.hr|teamtailor\.com|personio\.(de|com)|jobvite\.com|icims\.com|hire\.trakstar|jobs\.jobvite|careers\.hireology|recruitcrm|turbohire|superset/i;

function findBoard(text) {
  for (const [board, re] of PATTERNS) {
    for (const hit of String(text).match(new RegExp(re.source, 'gi')) || []) {
      const slug = (hit.match(re) || [])[1];
      if (slug && !SKIP_SLUGS.test(slug)) return { board, slug: decodeURIComponent(slug) };
    }
  }
  return null;
}

const FEEDS = {
  async greenhouse(slug) {
    const data = await fetchJSON(`https://boards-api.greenhouse.io/v1/boards/${slug}/jobs`);
    return (data?.jobs || []).map((j) => ({ title: j.title, location: j.location?.name || '', team: '', date: toDate(j.first_published || j.updated_at), url: j.absolute_url }));
  },
  async lever(slug) {
    let data = await fetchJSON(`https://api.lever.co/v0/postings/${slug}?mode=json`);
    if (!Array.isArray(data)) data = await fetchJSON(`https://api.eu.lever.co/v0/postings/${slug}?mode=json`);
    return (Array.isArray(data) ? data : []).map((j) => ({ title: j.text, location: j.categories?.location || '', team: j.categories?.team || j.categories?.department || '', date: toDate(j.createdAt), url: j.hostedUrl }));
  },
  async ashby(slug) {
    const data = await fetchJSON(`https://api.ashbyhq.com/posting-api/job-board/${slug}`);
    return (data?.jobs || []).filter((j) => j.isListed !== false).map((j) => ({ title: j.title, location: j.location || '', team: j.department || j.team || '', date: toDate(j.publishedAt), url: j.jobUrl }));
  },
  async workable(slug) {
    const data = await fetchJSON(`https://apply.workable.com/api/v1/widget/accounts/${slug}`);
    return (data?.jobs || []).map((j) => ({ title: j.title, location: [j.city, j.country].filter(Boolean).join(', '), team: j.department || '', date: toDate(j.published_on || j.created_at), url: j.url || j.shortlink }));
  },
  async smartrecruiters(slug) {
    const data = await fetchJSON(`https://api.smartrecruiters.com/v1/companies/${slug}/postings?limit=100`);
    const list = (data?.content || []).map((j) => ({ title: j.name, location: [j.location?.city, j.location?.country?.toUpperCase()].filter(Boolean).join(', '), team: j.department?.label || '', date: toDate(j.releasedDate), url: `https://jobs.smartrecruiters.com/${slug}/${j.id}` }));
    return Object.assign(list, { total: Number(data?.totalFound) || 0 });
  },
  async workday(slug) {
    const m = slug.match(/^([a-z0-9-]+)\.(wd\d+)\.myworkdayjobs\.com\/(?:[a-z]{2}-[A-Z]{2}\/)?([A-Za-z0-9_-]+)/i);
    if (!m) return [];
    const [, tenant, wd, siteName] = m;
    const base = `https://${tenant}.${wd}.myworkdayjobs.com`;
    const ago = (text) => {
      const t = String(text || '').toLowerCase();
      if (/today/.test(t)) return 0;
      if (/yesterday/.test(t)) return 1;
      if (/30\+/.test(t)) return 99;
      const n = Number((t.match(/(\d+)/) || [])[1]);
      return Number.isFinite(n) ? n : 99;
    };
    const out = [];
    let total = 0;
    for (let offset = 0; offset < 200; offset += 20) {
      const res = await fetch(`${base}/wday/cxs/${tenant}/${siteName}/jobs`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ appliedFacets: {}, limit: 20, offset, searchText: '' }) }).catch(() => null);
      if (!res || !res.ok) break;
      const data = await res.json().catch(() => ({}));
      const list = data.jobPostings || [];
      total = Math.max(total, Number(data.total) || 0);
      for (const j of list) {
        const days = ago(j.postedOn);
        out.push({ title: j.title, location: j.locationsText || '', team: '', date: days >= 99 ? new Date(Date.now() - 40 * DAY) : new Date(Date.now() - days * DAY), url: `${base}/${siteName}${j.externalPath || ''}` });
      }
      if (list.length < 20) break;
    }
    return Object.assign(out, { total });
  },
  async recruitee(slug) {
    const data = await fetchJSON(`https://${slug}.recruitee.com/api/offers/`);
    return (data?.offers || []).map((j) => ({ title: j.title, location: j.location || '', team: j.department || '', date: toDate(j.published_at || j.created_at), url: j.careers_url }));
  }
};

const compact = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const bareName = (s) => compact(String(s || '').replace(/\b(inc|llc|ltd|limited|pvt|private|technologies|technology|tech|labs|corp|corporation|co|gmbh|hq|careers|jobs)\b\.?/gi, ''));

const CAREERS_PATH = /\/(careers?|jobs|join(-us)?|work-with-us|hiring|open-(positions|roles|jobs)|openings|vacancies)\/?$/i;

function isCareersPage(link, host) {
  try {
    const u = new URL(link);
    return onHost(u.hostname, host) && (/^(careers|jobs)\./i.test(u.hostname) || CAREERS_PATH.test(u.pathname));
  } catch { return false; }
}

const linksIn = (page) => [...page.text.matchAll(/href=["']([^"'#]+)["']/gi)].map((m) => { try { return new URL(decodeEntities(m[1]), page.url).href; } catch { return ''; } }).filter(Boolean);

const pageKey = (link) => link.replace(/^https?:\/\/(www\.)?/i, '').replace(/[?#].*$/, '').replace(/\/$/, '').toLowerCase();

export async function careersBoard(name, site, links) {
  const host = site.host.replace(/^www\./, '');
  let found = findBoard(links.join(' '));
  let careersUrl = '';
  let markdown = '';
  if (!found) {
    const seen = new Set();
    const fresh = (list) => list.filter((l) => { const k = pageKey(l); if (seen.has(k)) return false; seen.add(k); return true; });
    const own = fresh(links.filter((l) => isCareersPage(l, host))).slice(0, 3);
    const urls = own.length ? own : fresh(links.filter((l) => EXTERNAL_CAREERS.test(l))).slice(0, 1);
    const pages = await Promise.all(urls.map((u) => fetchText(u)));
    found = pages.map((p) => findBoard(p.text)).find(Boolean) || null;
    if (!found) {
      const deeper = fresh(pages.flatMap(linksIn).filter((l) => isCareersPage(l, host))).slice(0, 3);
      const more = await Promise.all(deeper.map((u) => fetchText(u)));
      found = more.map((p) => findBoard(p.text)).find(Boolean) || null;
    }
    const blocked = pages.findIndex((p) => !p.ok);
    careersUrl = urls[Math.max(blocked, 0)] || '';
    if (!found && careersUrl) {
      const fc = await firecrawl(careersUrl, ['rawHtml', 'markdown']);
      if (fc?.rawHtml) found = findBoard(fc.rawHtml);
      markdown = fc?.markdown || '';
    }
  }
  if (!found) {
    for (const slug of [...new Set([compact(name), compact(host.split('.')[0])])].filter(Boolean)) {
      const board = await fetchJSON(`https://boards-api.greenhouse.io/v1/boards/${slug}`);
      if (board?.name && bareName(board.name) === bareName(name)) { found = { board: 'greenhouse', slug }; break; }
    }
  }
  return { found, careersUrl, markdown };
}

const cleanTitle = (s) => decodeEntities(String(s || '')).replace(/[‎‏]/g, '').replace(/\s*[|-]\s*(LinkedIn|Indeed(\.com)?|Wellfound|Jobs)\s*$/i, '').replace(/\s+-\s+Jobs$/i, '').trim();

function parseWellfound(r, company) {
  if (!/wellfound\.com\/(jobs|company\/[^/]+\/jobs\/)/i.test(r.url)) return null;
  const m = cleanTitle(r.title).match(/^(.*?)\s+at\s+(.+?)(?:\s+[•·]\s+(.+))?$/i);
  if (!m || !compact(m[2]).includes(company)) return null;
  return { title: m[1].trim(), location: (m[3] || '').trim(), url: r.url, source: 'Wellfound', evidence: `${r.title}. ${r.description}`.slice(0, 300) };
}

async function linkedinJobs(name, country) {
  const input = { companyName: [name], datePosted: 'r2592000', limit: 25 };
  if (country) input.location = country;
  const items = await runActor('valig/linkedin-jobs-scraper', input, { maxChargeUsd: 0.015, memoryMb: 256 });
  const company = compact(name);
  return items
    .filter((j) => compact(j.companyName).includes(company))
    .map((j) => ({ title: j.title, location: j.location || '', team: '', date: toDate(j.postedDate), url: j.url, source: 'LinkedIn', companyUrl: String(j.companyUrl || j.companyLinkedinUrl || j.company?.url || ''), evidence: `${j.title} at ${j.companyName}, ${j.location || ''}. ${String(j.description || j.descriptionText || '').replace(/\s+/g, ' ').slice(0, 220)}` }));
}

async function jobSites(name, country) {
  const company = compact(name);
  const q = `"${name}"`;
  const [li, wf] = await Promise.all([
    linkedinJobs(name, country).catch(() => []),
    firecrawlSearch(`${q} site:wellfound.com/jobs OR site:wellfound.com/company`, 10, { recent: 'month' })
  ]);
  const searched = wf.map((r) => parseWellfound(r, company))
    .filter((j) => j && j.title).map((j) => ({ ...j, team: '', date: null }));
  return [...li, ...searched];
}

const roleKey = (j) => `${compact(j.title)}|${compact(String(j.location).split(',')[0])}`;

export async function openRoles({ name, site, links = [], country = '' }) {
  const { found: board, careersUrl, markdown } = await careersBoard(name, site, links).catch(() => ({}));
  if (board) {
    const all = await FEEDS[board.board](board.slug).catch(() => []);
    const open = all.filter((j) => j.title);
    if (open.length) {
      const roles = open.sort((a, b) => (b.date || 0) - (a.date || 0)).slice(0, MAX_ROLES).map((j) => ({ ...j, source: 'Careers page' }));
      return { roles, complete: true, dated: roles.some((j) => j.date), listed: Math.max(all.total || 0, open.length) };
    }
  }
  if (markdown && markdown.length > 200) {
    const listed = await extractJobs(name, careersUrl, markdown).catch(() => []);
    if (listed.length) {
      const roles = listed.slice(0, MAX_ROLES).map((j) => ({ title: j.title, location: j.location || '', team: j.team || '', date: null, url: j.url || careersUrl, source: 'Careers page' }));
      return { roles, complete: true, dated: false, listed: roles.length };
    }
  }
  const seen = new Set();
  const roles = (await jobSites(name, country).catch(() => [])).filter((j) => { const k = roleKey(j); if (seen.has(k)) return false; seen.add(k); return true; });
  return { roles, complete: false, dated: true, listed: roles.length };
}
