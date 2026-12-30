import { fetchText, htmlToText, decodeEntities, firecrawl, firecrawlSearch, runActor, pick, toDate, bareHost, onHost, mentionsHost } from './core.js';

const DAY = 86400000;
const daysAgoISO = (days) => new Date(Date.now() - days * DAY).toISOString().slice(0, 10);

function absolute(href, base) {
  try { return new URL(decodeEntities(href), base).href; } catch { return null; }
}

export function ownHandle(links, host) {
  const handles = links
    .map((l) => (l.match(/^https?:\/\/(?:www\.|mobile\.)?(?:twitter|x)\.com\/@?([A-Za-z0-9_]{2,15})\/?(?:\?.*)?$/i) || [])[1])
    .filter((h) => h && !/^(share|intent|home|search|hashtag|explore|login|i)$/i.test(h));
  const flat = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const brand = flat(bareHost(host).split('.')[0]);
  const match = handles.find((h) => flat(h) === brand) || handles.find((h) => flat(h).includes(brand) || (flat(h).length >= 4 && brand.includes(flat(h))));
  return match || (new Set(handles.map((h) => h.toLowerCase())).size === 1 ? handles[0] : '');
}

export async function readWebsite(site) {
  const page = await fetchText(site.href);
  let html = page.ok ? page.text : '';
  if (html.length < 3000) {
    const fc = await firecrawl(site.href, ['rawHtml']);
    if (fc?.rawHtml) html = fc.rawHtml;
  }
  if (!html) return null;
  const links = [...html.matchAll(/href=["']([^"'#]+)["']/gi)].map((m) => absolute(m[1], site.href)).filter(Boolean);
  const linkedinSlug = links.map((l) => (l.match(/linkedin\.com\/company\/([A-Za-z0-9_\-%.]+)/i) || [])[1]).find(Boolean);
  const host = new URL(site.href).hostname;
  const xHandle = ownHandle(links, host);
  const ownSite = (l) => { try { return onHost(new URL(l).hostname, host); } catch { return false; } };
  const linked = links.filter((l) => ownSite(l) && /\/(about|about-us|team|teams|leadership|our-team|meet-the-team|people|founders|company|who-we-are)\/?$/i.test(new URL(l).pathname));
  const guesses = ['team', 'about', 'leadership', 'about-us', 'our-team', 'company'].map((p) => new URL(`/${p}`, site.href).href);
  const candidates = [...new Set([...linked, ...guesses])].slice(0, 6);
  const meta = (name) => decodeEntities((html.match(new RegExp(`<meta[^>]+(?:name|property)=["']${name}["'][^>]+content=["']([^"']*)`, 'i')) || [])[1] || '');
  const profiles = (text) => [...new Set([...text.matchAll(/https?:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/in\/[A-Za-z0-9_\-%]+/gi)].map((m) => m[0]))];
  const fetched = (await Promise.all(candidates.map((url) => fetchText(url, { timeout: 10000 })))).filter((p) => p.ok && p.text);
  const team = fetched.find((p) => profiles(p.text).length) || fetched[0] || null;
  const aboutText = team ? htmlToText(team.text).slice(0, 8000) : '';
  const leaderLinks = team ? profiles(team.text) : [];
  const jobLinks = [...new Set(links.filter((l) => /career|jobs|join|hiring|work-with-us|openings|greenhouse\.io|lever\.co|ashbyhq\.com|workable\.com|smartrecruiters\.com|recruitee\.com/i.test(l)))].slice(0, 30);
  return {
    title: decodeEntities((html.match(/<title[^>]*>([^<]*)/i) || [])[1] || '').trim(),
    siteName: meta('og:site_name'),
    description: meta('description') || meta('og:description'),
    linkedinUrl: linkedinSlug ? `https://www.linkedin.com/company/${linkedinSlug.replace(/\/$/, '')}` : '',
    xHandle,
    text: htmlToText(html).slice(0, 7000),
    aboutText,
    leaderLinks,
    jobLinks
  };
}

const FOUNDER_WORD = String.raw`(?:co-?founder|founder)(?!['’]s|[\s-]+(?:in[\s-]residence|events?|community|relations|success|programs?|network|partnerships?|experience|marketing|growth|engagement|led|office|mode|friendly|stories|summit|day)\b)`;

const SENIOR = new RegExp(String.raw`(\b${FOUNDER_WORD}|\bceo\b|\bcto\b|\bcoo\b|\bcfo\b|\bcbo\b|chief|president|head of|vice president|\bvp\b|\bdirector\b)`, 'i');

const ROLE_IN_TEXT = new RegExp(String.raw`(\b${FOUNDER_WORD}(?:\s*(?:&|and|,)\s*(?:ceo|cto|coo))?|\bceo\b|\bcto\b|\bcoo\b|\bcfo\b|chief [a-z ]+? officer|head of [a-z &]+|vice president[a-z ,&]*|\bvp\b [a-z &]+|(?:senior |associate )?director[a-z ,&-]*)`, 'i');

const FOUNDER = new RegExp(String.raw`\b${FOUNDER_WORD}`, 'i');

export const isFounder = (title) => FOUNDER.test(String(title || ''));

const nameWords = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\([^)]*\)/g, ' ').toLowerCase().replace(/[^\p{L}\s]/gu, '').split(/\s+/).filter(Boolean);

export function sameName(a, b) {
  const x = nameWords(a);
  const y = nameWords(b);
  if (!x.length || !y.length) return false;
  if (x.join('') === y.join('')) return true;
  return x.length >= 2 && y.length >= 2 && x[0] === y[0] && x[x.length - 1] === y[y.length - 1];
}

const PAST = /\b(previously|formerly|former|ex|earlier|until|used to|was)\b/i;

const NOT_LEADER = /\b(assistant|intern|internship|trainee)\b|\bassociate to\b/i;

const ROLE_WORD = /^(ceo|cto|coo|cfo|cbo|co|cofounder|founder|vp|head|director|chief|president|employee|team)$/i;

export const shortName = (name) => { const words = String(name || '').trim().split(/\s+/); return words.length > 1 && words[0].length >= 4 ? words[0] : ''; };

const profileSlug = (url) => (String(url || '').match(/linkedin\.com\/in\/([^/?#]+)/i) || [])[1]?.toLowerCase() || '';

export const samePerson = (a, b) => sameName(a.name, b.name) || Boolean(profileSlug(a.linkedin) && profileSlug(a.linkedin) === profileSlug(b.linkedin));

const segmentsOf = (text) => String(text || '').split(/\s*[|·•]\s*|\s+[-–—]\s+|\.\s+/).map((p) => p.trim()).filter(Boolean);

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function matcher(companyName, aliases = []) {
  const names = [...new Set([companyName, ...aliases].map((n) => String(n || '').toLowerCase().trim()).filter((n) => n.length >= 3))];
  const patterns = names.map((n) => new RegExp(`(^|[^a-z0-9])${escapeRe(n)}([^a-z0-9]|$)`, 'i'));
  return {
    mentions: (text) => patterns.some((re) => re.test(String(text || ''))),
    strip: (text) => patterns.reduce((t, re) => t.replace(re, ' '), String(text)),
    cut: (text) => {
      const lower = String(text).toLowerCase();
      const at = Math.min(...names.map((n) => lower.indexOf(n)).filter((i) => i >= 0));
      return Number.isFinite(at) ? String(text).slice(0, at) : String(text);
    }
  };
}

function currentText(segment, company) {
  const clauses = String(segment)
    .replace(/\bex[-\s]([\w.]+)/gi, (all, word) => (ROLE_WORD.test(word) || company.mentions(word) ? all : ' '))
    .split(/\s*,\s*/).map((c) => c.replace(/\s+/g, ' ').trim()).filter((c) => /[\p{L}\p{N}]/u.test(c));
  const onlyCompany = (c) => company.mentions(c) && !/[a-z]/i.test(company.strip(c));
  const kept = clauses.filter((c, i) => !PAST.test(c) && !(i > 0 && PAST.test(clauses[i - 1]) && ROLE_IN_TEXT.test(clauses[i - 1]) && onlyCompany(c)));
  const main = kept.findIndex((c) => SENIOR.test(c));
  return (main > 0 && company.mentions(kept[main]) ? kept.slice(main) : kept).join(', ');
}

const nameOf = (r) => (r.title.replace(/\s*\|\s*LinkedIn.*$/i, '').split(/\s+[-–—]\s+/)[0] || '').replace(/,.*$/, '').trim();

const ownHeadline = (r) => [r.title.replace(/\s*\|\s*LinkedIn.*$/i, '').split(/\s+[-–—]\s+/).slice(1).join(' | '), (String(r.description).match(/^([\s\S]{0,300}?)\s*Profile Location:/i) || [])[1] || ''].join(' | ');

export function hasLeft(r, companyName, person, aliases = []) {
  if (!/linkedin\.com\/in\//i.test(r.url) || !sameName(nameOf(r), person)) return false;
  const company = matcher(companyName, [...aliases, shortName(companyName)]);
  const about = (text) => segmentsOf(text).filter((p) => company.mentions(p));
  const headline = about(ownHeadline(r));
  const segments = headline.length ? headline : about(`${r.title} | ${r.description}`);
  return segments.length > 0 && !segments.some((p) => company.mentions(currentText(p, company)));
}

export function leaderFromResult(r, companyName, known = [], aliases = []) {
  if (!/linkedin\.com\/in\//i.test(r.url)) return null;
  const name = nameOf(r);
  const founder = known.find((k) => sameName(k.name, name));
  const company = matcher(companyName, founder ? [...aliases, shortName(companyName)] : aliases);
  if (!company.mentions(`${r.title} ${r.description}`)) return null;
  if (!name || name.split(/\s+/).length > 4 || (!founder && company.mentions(name))) return null;
  if (hasLeft(r, companyName, name, aliases)) return null;
  const parts = r.title.replace(/\s*\|\s*LinkedIn.*$/i, '').split(/\s+[-–—]\s+/).map((p) => p.trim()).filter(Boolean);
  const heading = parts.slice(1).join(' - ');
  if (!founder && NOT_LEADER.test(heading)) return null;
  const headings = segmentsOf(heading).map((p) => currentText(p, company)).filter(Boolean);
  const own = [...headings, ...segmentsOf(r.description).map((p) => currentText(p, company))].filter((p) => company.mentions(p));
  const headline = headings[0] || '';
  const current = ((String(r.description).match(/Experience:\s*([^·|\n]+)/i) || [])[1] || '').trim();
  const elsewhere = ((headline.match(/(?:\s(?:at)\s|@\s*)([^|·,]+)/i) || [])[1] || '').trim();
  if (!founder && current && !company.mentions(current)) return null;
  if (!founder && elsewhere && !company.mentions(elsewhere) && !company.mentions(current)) return null;
  let title = '';
  if (founder) title = founder.title;
  else {
    let segment = own.find((p) => SENIOR.test(p) && !NOT_LEADER.test(p));
    const roleOnly = headline.replace(ROLE_IN_TEXT, '').replace(/[\s,&|/–-]+/g, '') === '';
    if (!segment && company.mentions(current) && SENIOR.test(headline) && roleOnly) segment = headline;
    if (!segment) return null;
    title = segment.length <= 60 ? segment : ((segment.match(ROLE_IN_TEXT) || [])[1] || '');
  }
  title = company.cut(title.replace(/\s+(at|@)\s+.*$/i, '')).replace(/[,\s|@-]+$/, '');
  title = title.replace(/\s+(of|at|for|with|in)$/i, '').trim();
  if (!title || (!founder && !SENIOR.test(title))) return null;
  title = title.charAt(0).toUpperCase() + title.slice(1);
  const url = r.url.split('?')[0].replace(/\/$/, '').replace(/^https?:\/\/([a-z]{2,3}\.)?linkedin\.com/i, 'https://www.linkedin.com');
  return { name: founder ? founder.name : name, title, linkedin: url, founder: Boolean(founder) || isFounder(title), evidence: `${r.title}. ${r.description}`.slice(0, 400) };
}

export const isChief = (l) => /\b(ceo|chief executive)\b/i.test(String(l.title || ''));

export const founderResults = (name, host) => firecrawlSearch(`${name} (${host}) founders CEO founded`, 10);

const AUTO_PROFILE = /-[a-z]?\d[\da-z]{5,}$/i;

const betterProfile = (a, b) => AUTO_PROFILE.test(profileSlug(a.linkedin)) && !AUTO_PROFILE.test(profileSlug(b.linkedin));

export async function findLeaders(companyName, max = 5, known = [], aliases = [], results = [], host = '') {
  const queries = [
    `site:linkedin.com/in "${companyName}" CEO OR founder OR co-founder`,
    `site:linkedin.com/in "Experience: ${companyName}"`
  ];
  const leaders = [];
  const isKnown = (l) => known.some((k) => sameName(k.name, l.name));
  const add = (leader) => {
    if (!leader) return;
    const at = leaders.findIndex((l) => samePerson(l, leader));
    if (at < 0) { leaders.push(leader); return; }
    const held = leaders[at];
    if (!isKnown(leader) || profileSlug(held.linkedin) === profileSlug(leader.linkedin)) return;
    const main = betterProfile(held, leader) ? leader : held;
    const urls = [...new Set([held.linkedin, ...(held.alternates || []), leader.linkedin])];
    leaders[at] = { ...main, alternates: urls.filter((u) => u !== main.linkedin).slice(0, 2) };
  };
  const pages = await Promise.all(queries.map((q) => firecrawlSearch(q, 10)));
  for (const r of pages.flat()) add(leaderFromResult(r, companyName, known, aliases));
  const doubtful = leaders.some((l) => isKnown(l) && AUTO_PROFILE.test(profileSlug(l.linkedin)));
  if (!results.length && host && doubtful) results = await founderResults(companyName, host).catch(() => []);
  for (const r of results) if (isKnown({ name: nameOf(r) })) add(leaderFromResult(r, companyName, known, aliases));
  const absent = () => known.filter((k) => !leaders.some((l) => sameName(l.name, k.name)));
  const left = (seen) => (k) => seen.some((r) => hasLeft(r, companyName, k.name, aliases));
  const missing = absent().filter((k) => !left([...pages.flat(), ...results])(k))
    .sort((a, b) => Number(isChief(b)) - Number(isChief(a))).slice(0, 2);
  const extra = await Promise.all(missing.map((k) => firecrawlSearch(`site:linkedin.com/in "${k.name}" ${shortName(companyName) || `"${companyName}"`}`, 5).catch(() => [])));
  extra.forEach((results, i) => {
    add(results.map((r) => leaderFromResult(r, companyName, [missing[i]], aliases)).find((l) => l && sameName(l.name, missing[i].name)));
  });
  const gone = absent().filter(left([...pages.flat(), ...results, ...extra.flat()])).map((k) => k.name);
  const rank = (l) => (isKnown(l) ? 0 : l.founder ? 1 : 2);
  return { leaders: leaders.map((l, i) => ({ l, i })).sort((a, b) => rank(a.l) - rank(b.l) || a.i - b.i).map(({ l }) => l).slice(0, Math.max(max, known.length)), gone };
}

const COUNTRY = { IN: 'India', US: 'United States', GB: 'United Kingdom', SG: 'Singapore', AE: 'United Arab Emirates', DE: 'Germany', FR: 'France', CA: 'Canada', AU: 'Australia', NL: 'Netherlands', IE: 'Ireland', ID: 'Indonesia', MY: 'Malaysia', JP: 'Japan', BR: 'Brazil' };

export async function linkedinCompany(linkedinUrl, name, host) {
  const input = linkedinUrl ? { companies: [linkedinUrl] } : { searches: [name] };
  const [c] = await runActor('harvestapi/linkedin-company', input, { maxChargeUsd: 0.01, memoryMb: 256 });
  if (!c) return null;
  const site = bareHost(c.website);
  if (!linkedinUrl && host && !onHost(site, host) && !onHost(host, site)) return null;
  const hq = (c.locations || []).find((l) => l.headquarter) || (c.locations || [])[0] || {};
  const range = c.employeeCountRange || {};
  const country = pick(hq, 'parsed.country') || COUNTRY[String(hq.country || '').toUpperCase()] || hq.country || '';
  return {
    name: c.name,
    linkedinUrl: (c.linkedinUrl || linkedinUrl || '').replace(/\/$/, ''),
    employees: c.employeeCount || null,
    range: { start: range.start || null, end: range.end || null },
    followers: c.followerCount || null,
    hq: pick(hq, 'parsed.text') || [hq.city, country].filter(Boolean).join(', '),
    country,
    industry: pick(c, 'industries.0.name') || '',
    founded: pick(c, 'foundedOn.year') || null,
    logo: c.logo || '',
    tagline: String(c.tagline || '').split('\n')[0].slice(0, 140),
    description: c.description || ''
  };
}

function cleanPost(p) {
  return {
    text: String(p.content || '').slice(0, 700),
    date: toDate(pick(p, 'postedAt.date', 'postedAt.timestamp', 'postedAt')),
    reactions: Number(pick(p, 'engagement.likes') || 0) + Number(pick(p, 'engagement.comments') || 0),
    author: pick(p, 'author.name') || '',
    authorUrl: String(pick(p, 'author.linkedinUrl', 'author.url') || ''),
    url: String(pick(p, 'linkedinUrl', 'url', 'postUrl', 'shareUrl') || '')
  };
}

export async function companyPosts(linkedinUrl) {
  if (!linkedinUrl) return [];
  const items = await runActor('harvestapi/linkedin-company-posts', { targetUrls: [linkedinUrl], maxPosts: 7, postedLimit: '3months' }, { maxChargeUsd: 0.02, maxItems: 7 });
  return items.map(cleanPost).filter((p) => p.date);
}

export async function leaderPosts(people) {
  const linked = people.filter((l) => l.linkedin);
  if (!linked.length) return {};
  const targets = [...new Set([...linked.map((l) => l.linkedin), ...linked.flatMap((l) => l.alternates || [])])].slice(0, 5);
  const each = targets.length > 3 ? 2 : 3;
  const items = (await runActor('harvestapi/linkedin-profile-posts', { targetUrls: targets, maxPosts: each, postedLimit: '3months', includeReposts: false }, { maxChargeUsd: 0.025, maxItems: each * targets.length })).map(cleanPost);
  const byLeader = {};
  for (const person of linked.filter((l) => targets.includes(l.linkedin))) {
    const slugs = [person.linkedin, ...(person.alternates || [])].map(profileSlug);
    byLeader[person.name] = items
      .filter((p) => p.date && (slugs.includes(profileSlug(p.authorUrl)) || sameName(p.author, person.name)))
      .sort((a, b) => b.date - a.date).slice(0, 3);
  }
  return byLeader;
}

export function activeProfile(person, posts = []) {
  const slug = profileSlug(posts[0]?.authorUrl);
  const used = slug && (person.alternates || []).find((u) => profileSlug(u) === slug);
  return used ? { ...person, linkedin: used, alternates: [person.linkedin, ...person.alternates.filter((u) => u !== used)] } : person;
}

export { openRoles } from './careers.js';

function findRatings(obj) {
  if (!obj || typeof obj !== 'object') return null;
  if (['one', 'two', 'three', 'four', 'five'].every((k) => k in obj)) return obj;
  for (const value of Object.values(obj)) {
    const found = findRatings(value);
    if (found) return found;
  }
  return null;
}

async function trustpilotPage(url, counters) {
  let html = '';
  const direct = await fetchText(url);
  if (direct.ok) html = direct.text;
  else {
    counters.fallbacks += 1;
    const fc = await firecrawl(url, ['rawHtml']);
    html = fc?.rawHtml || '';
  }
  const m = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
  if (!m) return null;
  return JSON.parse(m[1]).props?.pageProps || null;
}

export async function trustpilot(host, counters) {
  const domains = [host.replace(/^www\./, ''), `www.${host.replace(/^www\./, '')}`];
  for (const domain of domains) {
    const base = `https://www.trustpilot.com/review/${domain}`;
    const pos = await trustpilotPage(`${base}?stars=5&sort=recency`, counters);
    if (!pos?.businessUnit) continue;
    const neg = await trustpilotPage(`${base}?stars=1&stars=2&sort=recency`, counters);
    const clean = (r) => ({ id: r.id, rating: r.rating, title: r.title || '', text: String(r.text || '').slice(0, 600), date: toDate(pick(r, 'dates.publishedDate')), replied: Boolean(r.reply), url: r.id ? `https://www.trustpilot.com/reviews/${r.id}` : '' });
    const bu = pos.businessUnit;
    return {
      url: base,
      rating: bu.trustScore ?? bu.stars ?? null,
      total: bu.numberOfReviews || 0,
      ratings: findRatings(pos.filters) || findRatings(pos),
      positive: (pos.reviews || []).map(clean).slice(0, 20),
      negative: (neg?.reviews || []).map(clean).slice(0, 20)
    };
  }
  return null;
}

function cleanReddit(r) {
  const isComment = r._type === 'comment';
  const own = [r.url, r.threadUrl].find((u) => /reddit\.com\//i.test(String(u || '')));
  return {
    platform: 'Reddit',
    text: [isComment ? '' : r.title, r.body].filter(Boolean).join('\n').slice(0, 1500),
    date: toDate(r.createdAt),
    place: `r/${r.subreddit || r._subreddit || 'reddit'}`,
    url: own || (r.permalink ? `https://www.reddit.com${r.permalink}` : ''),
    engagement: Number(r.score || 0) + Number(r.commentCount || 0)
  };
}

export function cleanTweet(t) {
  const retweet = t.is_retweet === true || /^RT @/.test(String(t.text || ''));
  return {
    platform: 'X',
    text: retweet ? '' : decodeEntities(String(t.full_text || t.text || '')).replace(/https?:\/\/t\.co\/\S+/g, '').trim().slice(0, 1500),
    date: toDate(t.created_at),
    place: t.in_reply_to_status_id || /^@\w/.test(String(t.text || '')) ? 'X, replies' : 'X, posts',
    url: t.username && t.id ? `https://x.com/${t.username}/status/${t.id}` : '',
    engagement: Number(t.favorite_count || 0) + Number(t.retweet_count || 0) + Number(t.reply_count || 0)
  };
}

export function namesCompany(text, { name = '', host = '', handle = '', products = [] } = {}) {
  const t = String(text || '');
  const joined = name.replace(/[^\p{L}\p{N}]/gu, '');
  if (host && mentionsHost(t, host)) return true;
  if (handle && new RegExp(`@${escapeRe(handle)}\\b`, 'i').test(t)) return true;
  if (name && name.length < 3) return new RegExp(`(^|[^A-Za-z0-9])${escapeRe(name)}([^A-Za-z0-9]|$)`).test(t);
  const plain = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  return matcher(plain(name), [shortName(name), joined, ...products].map(plain)).mentions(plain(t));
}

const quoteTerm = (t) => (/\s/.test(t) ? `"${t}"` : t);
const X_POSTS = 50;
const logged = (e) => { console.error('[collect]', e.message.slice(0, 200)); return []; };

export async function searchX(query) {
  try {
    const items = await runActor('scrape.badger/twitter-tweets-scraper', { mode: 'Advanced Search', query, query_type: 'Top', max_results: X_POSTS }, { maxItems: X_POSTS, maxChargeUsd: 0.01, memoryMb: 512 });
    return { items: items.filter((t) => t && t.id && (t.text || t.full_text)), down: false };
  } catch (error) {
    return { items: logged(error), down: true };
  }
}

export const postedBy = (post, handle) => Boolean(handle) && new RegExp(`(?:x|twitter)\\.com/${escapeRe(handle)}/`, 'i').test(post.url || '');

export async function socialSearch(terms, exclude, handle = '') {
  const since = daysAgoISO(30);
  const plain = terms.filter((t) => !t.startsWith('@'));
  const handles = terms.filter((t) => t.startsWith('@'));
  const minus = exclude.map((e) => `-${quoteTerm(e)}`).join(' ');
  const redditQuery = `${plain.map(quoteTerm).join(' OR ')} ${minus}`.trim();
  const xQuery = `(${[...plain.map(quoteTerm), ...handles].join(' OR ')}) ${minus}${handle ? ` -from:${handle}` : ''} lang:en since:${since}`.trim();
  const [reddit, x] = await Promise.all([
    runActor('clearpath/reddit-search-scraper', { query: redditQuery, maxResults: 25, contentType: 'posts', sort: 'relevance', requireQueryTerms: true, postedAfter: since, autoDiscoverSubreddits: false }, { maxChargeUsd: 0.03 }).catch(logged),
    searchX(xQuery)
  ]);
  const posts = [...reddit.map(cleanReddit), ...x.items.map(cleanTweet)].filter((p) => p.text && p.date).slice(0, 150);
  posts.capped = reddit.length >= 23 || x.items.length >= X_POSTS - 5;
  posts.xDown = x.down;
  return posts;
}

export async function communitySearch(subreddits, terms) {
  const since = Date.now() - 30 * DAY;
  const subs = [...new Set(subreddits.map((s) => String(s).replace(/^\/?r\//i, '').trim()).filter((s) => /^[A-Za-z0-9_]{2,21}$/.test(s)))].slice(0, 5);
  const words = terms.map((t) => String(t).trim()).filter(Boolean).slice(0, 3);
  const [reddit, x] = await Promise.all([
    subs.length
      ? runActor('clearpath/reddit-search-scraper', { query: 'self:yes', subreddits: subs, sort: 'hot', timeFilter: 'month', contentType: 'posts', maxResults: 30, autoDiscoverSubreddits: false }, { maxChargeUsd: 0.035 }).catch(logged)
      : [],
    words.length
      ? searchX(`(${words.map(quoteTerm).join(' OR ')}) lang:en since:${daysAgoISO(30)} -filter:retweets`)
      : { items: [], down: false }
  ]);
  const keep = reddit.filter((r) => !r.isStickied && !r.isNsfw);
  const posts = [...keep.map(cleanReddit), ...x.items.map(cleanTweet)]
    .filter((p) => p.text && p.text.length >= 20 && p.date && p.date.getTime() >= since)
    .slice(0, 150);
  posts.xDown = x.down;
  return posts;
}

const REGION = {
  India: { hl: 'en-IN', gl: 'IN', ceid: 'IN:en' },
  'United States': { hl: 'en-US', gl: 'US', ceid: 'US:en' },
  'United Kingdom': { hl: 'en-GB', gl: 'GB', ceid: 'GB:en' },
  Singapore: { hl: 'en-SG', gl: 'SG', ceid: 'SG:en' }
};

async function rss(query, country) {
  const r = REGION[country] || REGION['United States'];
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(`${query} when:30d`)}&hl=${r.hl}&gl=${r.gl}&ceid=${r.ceid}`;
  const res = await fetchText(url);
  if (!res.ok) return [];
  return [...res.text.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => {
    const tag = (name) => decodeEntities(((m[1].match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`)) || [])[1] || '').replace(/<!\[CDATA\[|\]\]>/g, '')).trim();
    const source = tag('source');
    const publisher = /^https?:/i.test(source) ? bareHost(source) : source;
    let title = tag('title');
    if (source && title.endsWith(` - ${source}`)) title = title.slice(0, -(source.length + 3));
    return { title, url: tag('link'), publisher, date: toDate(tag('pubDate')) };
  }).filter((n) => n.title && n.url && n.date);
}

export async function news(companyName, newsQuery, country) {
  const [own, sector] = await Promise.all([rss(`"${companyName}"`, country), newsQuery ? rss(newsQuery, country) : []]);
  const seen = new Set();
  return [...own.slice(0, 8), ...sector.slice(0, 12)]
    .filter((n) => { const k = n.title.toLowerCase().slice(0, 60); if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => b.date - a.date);
}
