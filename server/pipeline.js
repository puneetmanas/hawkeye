import { mkdirSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { ROOT, env, apifyBalance, timeAgo, savesRuns, decodeEntities, onHost } from './core.js';
import * as collect from './collect.js';
import { isChief } from './collect.js';
import * as ai from './analyse.js';
import { appReviews } from './apps.js';
import { g2Reviews } from './g2.js';
import { capterraReviews } from './capterra.js';

const DIRS = { readouts: path.join(ROOT, 'public', 'data', 'readouts'), raw: path.join(ROOT, 'data', 'raw') };

export class UserError extends Error {}
export const STEPS = ['profile', 'posts', 'roles', 'reviews', 'social', 'trending', 'news', 'write'];

const numFmt = new Intl.NumberFormat('en-US');
const sentence = (s) => { const t = String(s || '').trim(); return t ? t.charAt(0).toUpperCase() + t.slice(1) : ''; };
const shortDate = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const longDate = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const DAY = 86400000;

function rangeLabel2(a, b) {
  return a.getMonth() === b.getMonth() ? `${a.getDate()}–${shortDate.format(b)}` : `${shortDate.format(a)}–${shortDate.format(b)}`;
}

async function safe(label, fn, fallback) {
  try { return await fn(); } catch (error) { console.error(`[${label}]`, error.message); return fallback; }
}

const listOf = (result, key) => (Array.isArray(result) ? result : Array.isArray(result?.[key]) ? result[key] : []);

const listFrom = (value, max) => (Array.isArray(value) ? value : String(value || '').split(','))
  .map((s) => String(s).trim()).filter(Boolean).slice(0, max).map((s) => s.slice(0, 40));

const isProfileUrl = (url) => /^https:\/\/(www\.|[a-z]{2}\.)?linkedin\.com\/in\/[A-Za-z0-9_\-%]+\/?$/.test(String(url || ''));

function linkFor(name, links) {
  const parts = name.toLowerCase().split(/\s+/).filter((p) => p.length > 1);
  return links.find((l) => { const slug = l.toLowerCase().split('/in/')[1] || ''; return parts.length >= 2 && slug.includes(parts[0]) && slug.includes(parts[parts.length - 1]); }) || '';
}

function employeesLabel(company) {
  const range = company?.range || {};
  if (range.start) return range.end ? `${numFmt.format(range.start)}–${numFmt.format(range.end)}` : `${numFmt.format(range.start)}+`;
  return company?.employees ? numFmt.format(company.employees) : '';
}

function saveFile(dir, name, data) {
  if (!savesRuns()) return;
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, name), JSON.stringify(data, null, 1));
  } catch (error) {
    console.error('[save]', error.message);
  }
}

export async function guardBudget(message = 'New readouts are busy right now. Try again later, or open a sample readout.') {
  const balance = await apifyBalance();
  if (balance !== null && balance < Number(env('APIFY_MIN_BALANCE_USD', '0.3'))) throw new UserError(message);
}

export function supportedYear(year, texts) {
  const y = Number(year);
  return y > 1600 && y <= new Date().getFullYear() && texts.some((t) => new RegExp(`\\b(founded|established|started|launched|began|begun|since|incorporated|est\\.?)\\b[^.\\n]{0,60}\\b${y}\\b`, 'i').test(String(t || ''))) ? y : null;
}

export async function lookup(site) {
  const [page] = await Promise.all([collect.readWebsite(site), guardBudget('Hawkeye is busy right now. Try again later, or open a sample readout.')]);
  if (!page) throw new UserError('We could not open that website. Check the address and try again.');
  const byLink = page.linkedinUrl ? await safe('profile', () => collect.linkedinCompany(page.linkedinUrl), null) : null;
  const info = await ai.lookupCompany(site, page, byLink);
  info.founded = supportedYear(info.founded, [page.description, page.text, page.aboutText, byLink?.description]);
  const name = String(info.name || page.siteName || site.host).trim();
  const company = byLink || await safe('profile', () => collect.linkedinCompany('', name, site.host), null);
  const ambiguous = info.ambiguous === true || info.ambiguous === 'true';
  const searchName = String(info.searchName || name).trim() || name;
  let terms = listFrom(info.searchTerms, 4);
  if (ambiguous) terms = terms.filter((t) => t.toLowerCase() !== name.toLowerCase());
  const exclude = listFrom(info.exclude, 4).filter((e) => ![name, ...terms].some((t) => t.toLowerCase().includes(e.toLowerCase())));
  const products = listFrom(info.products, 4);
  terms = terms.filter((t) => collect.namesCompany(t, { name, host: site.host, handle: page.xHandle, products }));
  if (!terms.some((t) => t.toLowerCase() === searchName.toLowerCase())) terms.unshift(searchName);
  if (page.xHandle && !terms.some((t) => t.toLowerCase() === `@${page.xHandle.toLowerCase()}`)) terms.push(`@${page.xHandle}`);
  const siteLeaders = (info.leaders || []).slice(0, 6)
    .map((l) => ({ name: String(l.name || '').trim(), title: String(l.title || '').trim(), linkedin: linkFor(String(l.name || ''), page.leaderLinks), source: 'site' }))
    .map((l) => ({ ...l, linkedin: isProfileUrl(l.linkedin) ? l.linkedin : '' }))
    .filter((l) => l.name && (l.linkedin || isChief(l) || collect.isFounder(l.title)));
  const identity = {
    name,
    domain: site.host,
    linkedinUrl: company?.linkedinUrl || page.linkedinUrl || '',
    identity: info.identity || info.focus || '',
    founders: (info.founders || []).filter((f) => f && f.name),
    namesakes: listFrom(info.namesakes, 5).map((x) => x.slice(0, 40)),
    ambiguous,
    searchName,
    exclude
  };
  const kept = company ? { name: company.name, linkedinUrl: company.linkedinUrl, employees: company.employees, range: company.range, followers: company.followers, hq: company.hq, country: company.country, industry: company.industry, founded: company.founded } : null;
  const state = { site, page: { linkedinUrl: page.linkedinUrl, xHandle: page.xHandle, jobLinks: page.jobLinks }, info: { ...info, name }, identity, terms: terms.slice(0, 5), exclude, siteLeaders, company: kept, at: Date.now() };
  const details = {
    name,
    domain: site.host,
    industry: sentence(info.industry || company?.industry || ''),
    focus: sentence(info.focus),
    hq: company?.hq || '',
    founded: company?.founded || info.founded || null,
    employees: employeesLabel(company),
    linkedinUrl: company?.linkedinUrl || '',
    logo: /^https:\/\//.test(company?.logo || '') ? company.logo : ''
  };
  return { details, state };
}

async function fillFounders(lk, name) {
  const listed = (lk.info.founders || []).filter((f) => f && f.name);
  if ([...listed, ...lk.siteLeaders].some(isChief)) return [];
  const identity = lk.identity || { name, domain: lk.site.host };
  const results = await safe('founders', () => collect.founderResults(name, lk.site.host), []);
  const found = await safe('founders', () => ai.foundersFrom(identity, results), { founders: [], founded: null });
  const added = found.founders.filter((f) => !listed.some((l) => collect.sameName(l.name, f.name)));
  const titled = listed.map((l) => found.founders.find((f) => collect.sameName(f.name, l.name) && isChief(f)) || l);
  if (!listed.length || !lk.info.founded) lk.info.founded = found.founded;
  lk.info.founders = [...titled, ...added];
  if (lk.identity) lk.identity.founders = lk.info.founders;
  return results;
}

export async function shortlist(lk, name) {
  const results = await fillFounders(lk, name);
  const linked = lk.siteLeaders.filter((l) => l.linkedin);
  const known = [];
  for (const f of [...(lk.info.founders || []), ...lk.siteLeaders.filter((l) => isChief(l) || collect.isFounder(l.title))]) {
    const person = { name: String(f.name || '').trim(), title: String(f.title || 'Founder').trim() };
    if (person.name && !known.some((k) => collect.sameName(k.name, person.name))) known.push(person);
  }
  const isKnown = (n) => known.some((k) => collect.sameName(k.name, n));
  const unlinked = known.filter((k) => !linked.some((l) => collect.sameName(l.name, k.name)));
  const label = String(lk.site?.host || '').split('.')[0];
  const aliases = [lk.identity?.searchName, !lk.identity?.ambiguous && label.length >= 4 ? label : ''].filter(Boolean);
  const { leaders: found, gone } = await safe('leaders', () => collect.findLeaders(name, 5, unlinked, aliases, results, lk.site.host), { leaders: [], gone: [] });
  const all = linked.map((l) => ({ ...l, known: isKnown(l.name), founder: collect.isFounder(l.title) || isKnown(l.name) }));
  for (const f of found) if (!all.some((l) => collect.samePerson(l, f))) all.push({ ...f, known: isKnown(f.name) });
  for (const k of unlinked) if (!gone.includes(k.name) && !all.some((l) => collect.sameName(l.name, k.name))) all.push({ ...k, linkedin: '', known: true, founder: true, source: 'known' });
  return orderLeaders(all);
}

const ONLY_CHIEF = /^(ceo|chief executive( officer)?)$/i;

export function orderLeaders(all) {
  const settled = all.some((l) => l.known && isChief(l));
  const rank = (l) => (isChief(l) ? (l.known ? 0 : 1) : l.founder ? 2 : 3);
  return all.filter((l) => !(settled && !l.known && ONLY_CHIEF.test(String(l.title).trim())))
    .map((l, i) => ({ l, i })).sort((a, b) => rank(a.l) - rank(b.l) || a.i - b.i).map(({ l }) => l).slice(0, 6);
}

const slugOf = (url) => (String(url || '').match(/linkedin\.com\/company\/([^/?#]+)/i) || [])[1]?.toLowerCase() || '';

export async function verifyAll(identity, groups) {
  const items = [];
  const add = (kind, key, text) => { items.push({ id: key, kind, text }); return key; };
  const own = slugOf(identity.linkedinUrl);
  const leaders = (groups.leaders || []).map((l, i) => ({ l, key: !l.linkedin || l.source === 'site' ? null : add('person', `L${i}`, `${l.name}, ${l.title}. ${l.evidence || ''}`) }));
  const apps = (groups.apps || []).map((a, i) => ({ a, key: a.verified ? null : add('app', `A${i}`, a.evidence || `${a.name} app ${a.app}`) }));
  const sites = (groups.reviewSites || []).map((x, i) => ({ x, key: add('review site', `S${i}`, x.evidence || `${x.name} listing ${x.url}`) }));
  const roles = (groups.roles || []).map((r, i) => {
    if (groups.complete) return { r, key: null, pass: true };
    const theirs = slugOf(r.companyUrl);
    if (own && theirs) return { r, key: null, pass: theirs === own };
    return { r, key: add('job listing', `R${i}`, `${r.title}, ${r.location || 'location not stated'}, via ${r.source}. ${r.evidence || ''}`) };
  });
  const verdicts = items.length ? await safe('verify', () => ai.verifyCandidates(identity, items), {}) : {};
  const failed = items.length > 0 && !Object.keys(verdicts).length;
  const known = (l) => l.known || (identity.founders || []).some((f) => collect.sameName(f.name, l.name));
  const ok = (key) => verdicts[key] === 'same';
  const judge = ({ l, key }) => {
    if (!key) return l;
    if (known(l)) return verdicts[key] === 'different' ? { ...l, linkedin: '', alternates: [] } : l;
    return !failed && ok(key) ? l : null;
  };
  const kept = {
    leaders: leaders.map(judge).filter(Boolean),
    apps: apps.filter(({ a, key }) => !key || (!failed && ok(key))).map(({ a }) => a),
    reviewSites: sites.filter(({ key }) => !failed && ok(key)).map(({ x }) => x),
    roles: roles.filter(({ key, pass }) => (key ? !failed && ok(key) : pass)).map(({ r }) => r)
  };
  const removed = {
    people: leaders.length - kept.leaders.length,
    apps: apps.length - kept.apps.length,
    reviewSites: sites.length - kept.reviewSites.length,
    roles: roles.length - kept.roles.length
  };
  return { ...kept, removed, checked: items.length, failed };
}

export function createGate(identity, kinds) {
  const got = {};
  let release;
  const ready = new Promise((resolve) => { release = resolve; });
  const timer = setTimeout(() => release(), 120000);
  const result = ready.then(() => { clearTimeout(timer); return verifyAll(identity, { ...got.leaders, ...got.roles, ...got.reviews }); });
  return (kind, groups) => { got[kind] = groups || {}; if (kinds.every((k) => k in got)) release(); return result; };
}

export function chooseLeaders(people, byName) {
  const posts = (l) => byName[l.name] || [];
  const recency = (a, b) => ((posts(b)[0]?.date || 0) - (posts(a)[0]?.date || 0)) || (posts(b).length - posts(a).length);
  const core = [...people.filter(isChief), ...people.filter((l) => !isChief(l) && l.founder).sort(recency)].slice(0, 3);
  const active = people.filter((l) => !core.includes(l) && posts(l).length).sort(recency).slice(0, 4 - core.length);
  return [...core, ...active];
}

export async function runReadout(lk, emit = () => {}, saved = {}) {
  const opts = {
    name: lk.info.name,
    industry: sentence(lk.info.industry || lk.company?.industry || ''),
    terms: lk.terms.length ? lk.terms : [lk.info.name],
    exclude: lk.exclude
  };
  const slug = opts.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'company';
  const id = saved.id || `${slug}-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${randomBytes(2).toString('hex')}`;
  const set = (key, state, result) => emit({ type: 'step', key, state, result: result || '' });
  const save = (name, data) => saveFile(DIRS.raw, `${id}-${name}.json`, data);
  const counters = { fallbacks: 0 };
  const info = lk.info;
  const company = lk.company;
  set('profile', company ? 'done' : 'failed', company ? 'Found' : 'Not found');
  const country = company?.country || info.country || '';

  const identity = lk.identity || { name: opts.name, domain: lk.site.host, linkedinUrl: company?.linkedinUrl || '', identity: info.focus || '', founders: [], namesakes: [], exclude: opts.exclude, searchName: opts.name };
  const submit = createGate(identity, ['leaders', 'roles', 'reviews']);
  let verification = null;
  const companyPostsJob = saved.posts ? Promise.resolve(saved.posts.own) : collect.companyPosts(company?.linkedinUrl || lk.page.linkedinUrl).catch(() => []);

  const tasks = {
    posts: async () => {
      const people = saved.posts ? saved.posts.chosen : await shortlist(lk, company?.name || opts.name);
      verification = await submit('leaders', { leaders: people });
      const [own, byName] = await Promise.all([companyPostsJob, saved.posts ? saved.posts.leaders : collect.leaderPosts(verification.leaders).catch(() => ({}))]);
      const chosen = chooseLeaders(verification.leaders, byName).map((l) => ({ ...collect.activeProfile(l, byName[l.name]), checked: l.name in byName }));
      return { own, chosen, leaders: Object.fromEntries(chosen.map((l) => [l.name, byName[l.name] || []])) };
    },
    roles: async () => {
      let data = { roles: [], complete: false, listed: 0 };
      try {
        data = saved.roles || await collect.openRoles({ name: company?.name || opts.name, site: lk.site, links: lk.page.jobLinks || [], country });
      } finally {
        verification = await submit('roles', { roles: data.roles, complete: data.complete });
      }
      return { ...data, roles: verification.roles };
    },
    reviews: async () => {
      const name = company?.name || opts.name;
      const [trustpilot, apps, capterra] = saved.reviews
        ? [saved.reviews.trustpilot || null, saved.reviews.apps || [], saved.reviews.capterra || null]
        : await Promise.all([
          collect.trustpilot(lk.site.host, counters).catch(() => null),
          appReviews(name, lk.site.host, country).catch(() => []),
          capterraReviews(name).catch(() => null)
        ]);
      const g2 = saved.reviews ? saved.reviews.g2 || null : capterra ? null : await g2Reviews(name).catch(() => null);
      verification = await submit('reviews', { apps, reviewSites: [capterra, g2].filter(Boolean) });
      const keptSite = (x) => (x && verification.reviewSites.includes(x) ? x : null);
      return { trustpilot, apps: verification.apps, capterra: keptSite(capterra), g2: keptSite(g2) };
    },
    social: async () => saved.social || collect.socialSearch(opts.terms, opts.exclude, lk.page?.xHandle),
    trending: async () => saved.trending || collect.communitySearch(info.communities || [], info.communityTerms || []),
    news: async () => saved.news || collect.news(identity.searchName || opts.name, info.newsQuery, country)
  };
  const describe = {
    posts: (r) => `${r.own.length + Object.values(r.leaders).flat().length} posts`,
    roles: (r) => { const n = r.complete ? Math.max(r.listed || 0, r.roles.length) : r.roles.length; return `${numFmt.format(n)} ${n === 1 ? 'role' : 'roles'}`; },
    reviews: (r) => { const all = reviewSources(r); if (!all.length) return 'No review profile'; const n = all.reduce((t, x) => t + x.positive.length + x.negative.length, 0); return `${n} ${n === 1 ? 'review' : 'reviews'}`; },
    social: (r) => `${r.length} posts`,
    trending: (r) => `${r.length} posts`,
    news: (r) => `${r.length} items`
  };
  const results = {};
  await Promise.all(Object.entries(tasks).map(async ([key, fn]) => {
    set(key, 'working');
    try {
      results[key] = await fn();
      save(key, results[key]);
      set(key, 'done', describe[key](results[key]));
    } catch (error) {
      console.error(`[${key}]`, error.message);
      results[key] = null;
      set(key, 'failed', 'Not available');
    }
  }));

  set('write', 'working', 'Analysing');
  const posts = results.posts || { own: [], chosen: [], leaders: {} };
  const hiringData = results.roles || { roles: [], complete: false };
  const roles = hiringData.roles;
  const tp = results.reviews?.trustpilot || null;
  const sources = reviewSources(results.reviews);
  const pool = { positive: mergeSide(sources, 'positive'), negative: mergeSide(sources, 'negative') };
  const social = Object.assign((results.social || []).filter((p) => !collect.postedBy(p, lk.page?.xHandle)), { capped: results.social?.capped, xDown: results.social?.xDown });
  const communityPosts = (results.trending || []).slice().sort((a, b) => b.engagement - a.engagement);
  const newsItems = (results.news || []).slice(0, 16);

  const places = countBy(communityPosts.map((p) => p.place)).slice(0, 5);
  const candidates = ai.countTerms(communityPosts, [...(info.communityTerms || []), opts.name, ...(lk.terms || [])]).slice(0, 70);
  const [postsAi, teamsOut, reviewAi, labelsOut, trendAi, picksOut] = await Promise.all([
    posts.own.length || Object.values(posts.leaders).some((p) => p.length) ? safe('postsAi', () => ai.postsAnalysis(posts.own, posts.leaders), {}) : {},
    roles.length ? safe('jobsAi', () => ai.jobTeams(roles), {}) : {},
    pool.positive.length || pool.negative.length ? safe('reviewsAi', () => ai.reviewThemes(pool.positive, pool.negative), null) : null,
    social.length ? safe('socialAi', () => ai.labelPosts(opts.name, social, identity), {}) : {},
    communityPosts.length >= 10 && candidates.length ? safe('trendAi', () => ai.trendingTopics(info.focus || opts.industry, places.map((p) => p.label).join(', '), candidates, communityPosts), null) : null,
    newsItems.length ? safe('newsAi', () => ai.newsPicks(opts.name, info.focus || opts.industry, newsItems), {}) : {}
  ]);
  const teams = listOf(teamsOut, 'teams');
  const labels = listOf(labelsOut, 'posts');
  const picks = limitOwnNews(listOf(picksOut, 'picks'), newsItems, opts.name, lk.site.host);

  const readout = assemble({ id, lk, opts, company, posts, postsAi, roles, complete: hiringData.complete, dated: hiringData.dated, listed: hiringData.listed, teams, tp, sources, pool, reviewAi, social, labels, trending: results.trending, communityPosts, places, candidates, trendAi, newsItems, picks });
  readout.verification = verification ? { removed: verification.removed, checked: verification.checked, failed: verification.failed } : null;
  const write = async () => keepTakeaways(listOf(await safe('takeaways', () => ai.takeaways(factsFor(readout)), {}), 'takeaways'), readout);
  const first = await write();
  const second = first.length < 3 ? await write() : [];
  readout.summary.takeaways = second.length > first.length ? second : first;

  saveFile(DIRS.readouts, `${id}.json`, readout);
  set('write', 'done', 'Ready');
  return readout;
}

export function reviewSources(data) {
  if (!data) return [];
  const tp = data.trustpilot;
  const list = tp ? [{ name: 'Trustpilot', rating: tp.rating, total: tp.total, url: tp.url, positive: tp.positive.map((x) => ({ ...x, source: 'Trustpilot' })), negative: tp.negative.map((x) => ({ ...x, source: 'Trustpilot' })) }] : [];
  return [...list, ...(data.capterra ? [data.capterra] : []), ...(data.apps || []), ...(data.g2 ? [data.g2] : [])].filter((x) => x.total || x.positive.length || x.negative.length);
}

const lowRating = (r) => Boolean(r.rating) && r.rating <= 3;

const OPENS_HAPPY = /^\W*(?:honestly|so far|to be honest)?\W*(?:(?:there(?:['’]s| is| are| was)?|i have|i see)\s+)?(?:(?:absolutely|really|literally|almost)\s+)?(?:nothing\b(?! (?:major|big|serious|huge|significant|much))|none\b|n\/?a\b|nil\b|no (?:cons|complaints?|downsides?|dislikes?|issues?|problems?|negatives?)\b|i (?:haven['’]?t|have not|don['’]?t|do not|can['’]?t|cannot)\b[^.!?]{0,60}\b(?:any|anything|nothing|downsides?|dislikes?|cons|complaints?)\b)/i;

const TURNS = /\b(but|though|although|however|except|only|wish|would|could|should|run|runs|ran|slow|expensive|cost|costs|credits?|tokens?|limits?|limited|missing|lacks?|oh|actually)\b/i;

export function saysNoProblem(r) {
  const text = String(r.text || '').trim();
  return !lowRating(r) && OPENS_HAPPY.test(text) && text.length <= 110 && !TURNS.test(text);
}

const ENGLISH = /\b(the|and|is|it|to|for|with|of|was|this|that|are|my)\b/i;

const SWEARS = /\b(?:fuck|shit|bitch|cunt|asshole|bastard)\w*/i;

export const isRealComplaint = (r) => /-dislike/.test(String(r.id || '')) && ENGLISH.test(r.text || '') && !OPENS_HAPPY.test(r.text || '');

export function reviewQuotes(kept, topThemes, side) {
  const picks = topThemes.map((t) => reviewQuote(kept.filter((r) => r.theme === t.label), side)).filter(Boolean);
  if (side !== 'negative') return picks;
  const spare = kept.filter((r) => r.theme && lowRating(r) && !picks.includes(r) && !SWEARS.test(r.text || '')).sort((a, b) => a.rating - b.rating);
  return picks.map((r) => (lowRating(r) ? r : spare.shift() || r));
}

export function reviewQuote(list, side) {
  const pool = (side === 'negative' ? list.filter((r) => lowRating(r) || !OPENS_HAPPY.test(r.text || '')) : list).filter((r) => !SWEARS.test(r.text || ''));
  const score = (r) => (side === 'negative' && lowRating(r) ? 4 : 0) + (ENGLISH.test(r.text || '') ? 2 : 0) + (r.text.length >= 30 && r.text.length <= 260 ? 1 : 0);
  return pool.filter((r) => r.text).slice().sort((a, b) => score(b) - score(a) || (side === 'negative' ? (a.rating || 5) - (b.rating || 5) : 0))[0];
}

export function mergeSide(sources, key) {
  const per = sources.length > 1 ? 15 : 20;
  const first = (r) => (key === 'negative' && lowRating(r) ? 1 : 0);
  return sources.flatMap((x) => x[key].filter((r) => `${r.title || ''} ${r.text || ''}`.trim().length >= 20 && !(key === 'negative' && saysNoProblem(r)))
    .sort((a, b) => first(b) - first(a) || b.date - a.date).slice(0, per)).slice(0, 40);
}

const listWords = (items) => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);

const compactNum = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

export function tractionTerms(candidates, meaningful) {
  return candidates
    .filter((c) => meaningful.has(c.term) && c.count >= 3 && c.engagement > 0)
    .map((c) => ({ c, avg: c.engagement / c.count }))
    .sort((a, b) => b.avg - a.avg).slice(0, 4)
    .map(({ c, avg }) => ({ label: c.label || c.term, value: compactNum.format(Math.round(avg)), posts: c.count }));
}

function countBy(items) {
  const map = new Map();
  for (const item of items) if (item) map.set(item, (map.get(item) || 0) + 1);
  return [...map.entries()].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count);
}

export function leadingTeam(byTeam) {
  const [first, second] = byTeam.filter((t) => t.label !== 'Other');
  if (!first || first.count < 3) return null;
  const next = second ? second.count : 0;
  return first.count - next >= 2 && first.count >= next * 1.25 ? first : null;
}

function teamSpread(byTeam) {
  const named = byTeam.filter((t) => t.label !== 'Other').length;
  return named > 1 ? `Openings are spread across ${named} teams, with none clearly ahead.` : '';
}

const HIRING_TALK = /\b(roles?|openings?|hiring|hires?|vacanc(y|ies)|positions?|recruit(ing|ment)?)\b/i;
const TEAM_LEAD = /\b(most|mostly|mainly|largest|biggest|lead(s|ing)?|led|top|majority|dominat(es?|ing)|concentrated|focus(ed|es)?|priorit(y|ises|izes))\b/i;

export function overstatesHiring(text, hiring) {
  if (!hiring || !HIRING_TALK.test(text)) return false;
  return /\bfast(er|est)?\b|\bgrow(s|n|ing|th)?\b/i.test(text) || (!hiring.leadingTeam && TEAM_LEAD.test(text));
}

const SOCIAL_TALK = /\b(posts?|mood|sentiment|social|mentions?|conversations?)\b/i;
const mostly = (words) => new RegExp(`\\b(largely|mostly|mainly|overwhelmingly|predominantly|generally|strongly|highly|majority|most)\\b(?:(?!\\bneutral\\b)[^.,;]){0,60}\\b(${words})\\b`, 'i');
const MOSTLY_GOOD = mostly('positive|favou?rable');
const MOSTLY_BAD = mostly('negative|unfavou?rable|critical');

export function overstatesMood(text, mood) {
  const total = mood ? mood.positive + mood.neutral + mood.negative : 0;
  if (!total || !SOCIAL_TALK.test(text)) return false;
  return (MOSTLY_GOOD.test(text) && mood.positive / total <= 0.5) || (MOSTLY_BAD.test(text) && mood.negative / total <= 0.5);
}

const TONE_RANK = { pos: 0, neu: 1, neg: 2 };

function toneOf(t) {
  if (/\brat(e|es|ed|ing|ings)\b|\breview/i.test(t.text)) return t.tone;
  if (HIRING_TALK.test(t.text) && !SOCIAL_TALK.test(t.text)) return 'neu';
  return SOCIAL_TALK.test(t.text) && /\bneutral\b/i.test(t.text) ? 'neu' : t.tone;
}

export function keepTakeaways(list, readout) {
  const thin = (readout.reviews?.sources || []).filter((x) => x.total < 5).map((x) => x.name.toLowerCase());
  const biggest = (text) => Math.max(0, ...(String(text).replace(/\d+\.\d+/g, ' ').replace(/out of 5\b/gi, ' ').match(/\d[\d,]*/g) || []).map((n) => Number(n.replace(/,/g, ''))));
  const name = readout.company.name;
  const total = readout.reviews?.total;
  const commas = (text) => (total > 999 ? text.replace(new RegExp(`\\b${total}\\b`, 'g'), numFmt.format(total)) : text);
  const ownName = (text) => (text.toLowerCase().startsWith(name.toLowerCase()) ? name + text.slice(name.length) : text);
  return list
    .filter((t) => t && t.text && biggest(t.text) >= 5 && !overstatesHiring(t.text, readout.hiring) && !overstatesMood(t.text, readout.conversations?.mood) && !thin.some((x) => String(t.text).toLowerCase().includes(x)))
    .map((t) => ({ tone: TONE_RANK[t.tone] === undefined ? 'neu' : toneOf(t), text: commas(ownName(sentence(t.text))) }))
    .sort((x, y) => TONE_RANK[x.tone] - TONE_RANK[y.tone]);
}

export function limitOwnNews(picks, items, name, host, max = 2) {
  const plain = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  let own = 0;
  return picks.filter((p) => {
    const by = items[Number(p.i)]?.publisher;
    if (!by || (plain(by) !== plain(name) && !onHost(by, host))) return true;
    own += 1;
    return own <= max;
  });
}

const SHORT_TEAM = { 'Sales and partnerships': 'Sales', 'Product and design': 'Product', 'Data and analytics': 'Data', 'Risk and compliance': 'Risk', 'Finance and legal': 'Finance', 'People and HR': 'People', 'Customer support': 'Support' };

function level(title) {
  const t = String(title || '').toLowerCase();
  if (/\b(intern|internship|trainee|apprentice|graduate|entry|junior|jr|fresher)\b/.test(t)) return 'Entry level';
  if (/\b(chief|cxo|vp|vice president|head|director|principal|staff|lead|senior|sr|avp)\b/.test(t)) return 'Senior';
  return 'Mid level';
}

function pickQuote(items, textOf) {
  const scored = items.filter((x) => { const n = textOf(x).length; return n >= 30 && n <= 260; });
  return (scored.length ? scored : items).slice().sort((a, b) => (b.engagement || 0) - (a.engagement || 0))[0];
}

const ACCUSES = /\b(scam(s|med|mers?)?|fraud(s|ulent|sters?)?|cheat(s|ed|ers?|ing)?|thie(f|ves)|ponzi|crooks?|liars?)\b/i;

export function accusesOthers(text, ownNames) {
  if (!ACCUSES.test(text)) return false;
  const own = ownNames.map((n) => String(n || '').toLowerCase().replace(/[^a-z0-9]/g, '')).filter((n) => n.length > 2);
  return (String(text).match(/@\w+/g) || []).some((h) => !own.some((n) => h.toLowerCase().replace(/[^a-z0-9]/g, '').includes(n)));
}

export function speaksForCompany(text, name) {
  const t = String(text || '');
  const n = String(name || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\bwe(?:['’]ve| have| just)? (?:re)?(?:built|launched|shipped|released|made|added)\\b[^.!?\\n]{0,30}\\b${n}\\b|\\b(?:introducing|announcing|become an?|join|joined|joining) (?:the )?@?${n}\\b`, 'i').test(t);
}

const authorOf = (p) => (String(p.url || '').match(/^https:\/\/x\.com\/([^/]+)\/status/) || [])[1] || '';

const quoteText = (s) => { const t = decodeEntities(String(s || '')).replace(/\s+/g, ' ').trim(); if (t.length <= 240) return t; const cut = t.slice(0, 240); return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), 180))}…`; };

export function assemble(ctx) {
  const { id, lk, opts, company, posts, postsAi, roles, complete, dated, listed, teams, tp, sources, pool, reviewAi, social, labels, communityPosts, places, candidates, trendAi, newsItems, picks } = ctx;
  const now = new Date();
  const info = lk.info;
  const range = company?.range || {};
  const rangeLabel = employeesLabel(company);

  const weekly = new Array(13).fill(0);
  for (const p of posts.own) { const w = Math.floor((now - p.date) / (7 * DAY)); if (w >= 0 && w < 13) weekly[12 - w] += 1; }
  const weekLabels = weekly.map((_, i) => (i % 4 === 0 ? shortDate.format(new Date(now - (12 - i) * 7 * DAY - 6 * DAY)) : ''));
  const reactions = posts.own.map((p) => p.reactions).sort((a, b) => a - b);
  const peopleSection = company || posts.own.length ? {
    facts: [
      rangeLabel && { label: 'Employees', value: rangeLabel },
      company?.hq && { label: 'Headquarters', value: company.hq.split(',')[0] },
      company?.followers && { label: 'LinkedIn followers', value: numFmt.format(company.followers) },
      (company?.industry || info.industry) && { label: 'Industry', value: company?.industry || info.industry }
    ].filter(Boolean),
    linkedinUrl: company?.linkedinUrl || '',
    companyPosts: {
      total: posts.own.length,
      days: 90,
      perMonth: Math.round(posts.own.length / 3),
      capped: posts.own.length >= 7,
      spanDays: posts.own.length ? Math.max(1, Math.ceil((now - Math.min(...posts.own.map((p) => p.date))) / DAY)) : 0,
      medianReactions: reactions.length ? reactions[Math.floor(reactions.length / 2)] : 0,
      weekly,
      weekLabels,
      topics: countBy((postsAi.postTopics || []).map((t) => sentence(String(t || '')))).slice(0, 5)
    },
    leaders: posts.chosen.map((l) => {
      const p = posts.leaders[l.name] || [];
      return {
        initials: l.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase(),
        name: l.name,
        title: l.title,
        lastPosted: p[0] ? timeAgo(p[0].date, now) : l.linkedin && l.checked !== false ? 'Not in the last 3 months' : 'Not available',
        summary: p.length ? sentence((postsAi.leaderSummaries || {})[l.name] || '') : '',
        profile: l.linkedin || '',
        postUrl: p[0]?.url || ''
      };
    })
  } : null;

  let hiring = null;
  if (roles.length) {
    const byTeam = countBy(roles.map((_, i) => teams[i] || 'Other'));
    const functions = [...byTeam.filter((t) => t.label !== 'Other'), ...byTeam.filter((t) => t.label === 'Other')].slice(0, 6);
    const lead = leadingTeam(byTeam);
    const open = complete ? Math.max(Number(listed) || 0, roles.length) : roles.length;
    const fresh = complete && dated !== false ? roles.filter((r) => r.date && now - r.date <= 30 * DAY).length : null;
    const mid = range.start ? (range.end ? (range.start + range.end) / 2 : range.start) : 0;
    const share = mid ? ((fresh ?? open) / mid) * 100 : 0;
    const pace = !complete || !mid ? 'Unknown' : share >= 3 ? 'High' : share >= 1 ? 'Medium' : 'Low';
    const lo = range.end ? ((open / range.end) * 100).toFixed(1) : null;
    const hi = range.start ? ((open / range.start) * 100).toFixed(1) : null;
    const sorted = roles.map((r, i) => ({ ...r, team: teams[i] || '' })).sort((a, b) => (b.date || 0) - (a.date || 0));
    hiring = {
      total: open,
      newRoles: fresh,
      analysed: roles.length,
      complete,
      days: complete ? null : 30,
      pace,
      leadingTeam: lead ? lead.label : null,
      largestTeam: lead ? SHORT_TEAM[lead.label] || lead.label : roles.length < 3 ? 'Too few roles' : 'No clear lead',
      note: [
        complete && `${numFmt.format(open)} ${open === 1 ? 'role is' : 'roles are'} open${fresh === null ? '' : `, ${fresh === open && open > 1 ? 'all' : numFmt.format(fresh)} posted in the last 30 days`}.`,
        lead ? `${lead.label} has the most openings, ${lead.count} of ${roles.length}${roles.length < open ? ' newest roles' : ''}.` : teamSpread(byTeam),
        complete && lo && hi && Number(hi) <= 100 && `Open roles equal about ${lo}% to ${hi}% of a ${rangeLabel} person team.`,
        !complete && 'These are the roles found on job sites, so the company may have more, and hiring pace cannot be judged from a partial count.'
      ].filter(Boolean).join(' '),
      functions,
      seniority: countBy(roles.map((r) => level(r.title))),
      locations: countBy(roles.map((r) => (r.location || 'Not stated').split(',')[0].trim())).slice(0, 4),
      sources: countBy(roles.map((r) => r.source)),
      reading: lead && lead.count / roles.length >= 0.4 && roles.length >= 5 ? `Hiring is concentrated in one team: ${lead.count} of ${roles.length} openings are in ${lead.label.toLowerCase()}.` : '',
      recent: sorted.slice(0, 5).map((r) => ({ title: r.title, meta: [r.team, r.location].filter(Boolean).join(', '), posted: r.date ? timeAgo(r.date, now) : '', source: r.source, url: r.url }))
    };
  }

  let reviews = null;
  if (sources.length) {
    const side = (name, list, themes, mismatched) => {
      const bad = new Set(mismatched || []);
      const kept = list.map((r, i) => ({ ...r, theme: sentence((themes || [])[i]) })).filter((r, i) => !bad.has(i) || (name === 'negative' && isRealComplaint(r)));
      const counted = countBy(kept.map((r) => r.theme)).slice(0, 4);
      const quotes = reviewQuotes(kept, counted.slice(0, 2), name)
        .map((r) => ({ text: quoteText(r.text), meta: [r.rating && `${r.rating} ${r.rating === 1 ? 'star' : 'stars'}`, r.source, r.date && timeAgo(r.date, now).toLowerCase()].filter(Boolean).join(', '), url: r.url || '' }));
      const known = list.filter((r) => r.replied !== null && r.replied !== undefined);
      return { sample: kept.length, themes: counted, quotes, replied: known.filter((r) => r.replied).length, fetched: known.length };
    };
    const pos = side('positive', pool.positive, reviewAi?.positive, reviewAi?.mismatchedPositive);
    const neg = side('negative', pool.negative, reviewAi?.negative, reviewAi?.mismatchedNegative);
    const rated = sources.filter((x) => x.rating != null && x.total);
    const totalCount = rated.reduce((t, x) => t + x.total, 0);
    const average = totalCount ? rated.reduce((t, x) => t + Number(x.rating) * x.total, 0) / totalCount : null;
    const r = tp?.ratings || {};
    const totalRatings = (r.one || 0) + (r.two || 0) + (r.three || 0) + (r.four || 0) + (r.five || 0);
    const pct = (n) => (totalRatings ? Math.round(((n || 0) / totalRatings) * 100) : 0);
    const showDist = Boolean(tp && totalRatings && (sources.length === 1 || tp.total >= 10));
    reviews = {
      rating: average != null ? average.toFixed(1) : '–',
      total: totalCount,
      url: sources[0].url,
      sources: sources.map((x) => ({ name: x.name, app: x.app || '', rating: x.rating != null ? Number(x.rating).toFixed(1) : '–', total: x.total, url: x.url })),
      distribution: showDist ? [5, 4, 3, 2, 1].map((st) => ({ stars: st, pct: pct(r[['', 'one', 'two', 'three', 'four', 'five'][st]]) })) : null,
      distributionSource: showDist ? 'Trustpilot' : '',
      positive: pos,
      negative: neg,
      replies: [
        pos.fetched && { label: 'Positive reviews answered', value: `${pos.replied} of latest ${pos.fetched}` },
        neg.fetched && { label: 'Negative reviews answered', value: `${neg.replied} of latest ${neg.fetched}` }
      ].filter(Boolean)
    };
  }

  const ownNames = [opts.name, lk.page?.xHandle];
  const own = { name: opts.name, host: lk.site.host, handle: lk.page?.xHandle || '', products: listFrom(info.products, 4) };
  const promoters = new Set(social.filter((p) => speaksForCompany(p.text, opts.name)).map(authorOf).filter(Boolean));
  const rel = social.map((p, i) => ({ ...p, ...(labels[i] || {}) })).filter((p) => (p.relevant === true || p.relevant === 'true') && collect.namesCompany(p.text, own))
    .map((p) => ({ ...p, quotable: p.quotable !== false && !speaksForCompany(p.text, opts.name) && !promoters.has(authorOf(p)) && !SWEARS.test(p.text) && !accusesOthers(p.text, ownNames) }));
  const platforms = (list) => (list?.xDown ? ['Reddit'] : ['Reddit', 'X']);
  let conversations = social.xDown && !social.length ? { relevant: 0, platforms: platforms(social), themes: [], where: [] } : null;
  if (social.length) {
    const start = now - 30 * DAY;
    const buckets = [0, 0, 0, 0];
    for (const p of rel) { const i = Math.min(3, Math.max(0, Math.floor((p.date - start) / (7 * DAY)))); buckets[i] += 1; }
    const label = (i) => rangeLabel2(new Date(start + i * 7 * DAY), i === 3 ? now : new Date(start + (i * 7 + 6) * DAY));
    const capped = Boolean(social.capped) || social.length >= 120;
    const early = buckets[0] + buckets[1];
    const late = buckets[2] + buckets[3];
    const trend = capped || (!early && !late) ? '' : !early ? 'All mentions came in the last two weeks.' : late / early >= 1.3 ? `Mentions grew ${(late / early).toFixed(1)} times in the last two weeks.` : early / Math.max(late, 1) >= 1.3 ? 'Mentions fell in the last two weeks.' : 'Mentions held steady over the month.';
    const toneRank = { pos: 0, neu: 1, neg: 2 };
    const toneWord = { pos: 'positive', neu: 'neutral', neg: 'negative' };
    const themes = countBy(rel.map((p) => p.theme)).slice(0, 4).map((t) => {
      const items = rel.filter((p) => p.theme === t.label);
      const n = { pos: items.filter((p) => p.mood === 'pos').length, neu: items.filter((p) => p.mood === 'neu').length, neg: items.filter((p) => p.mood === 'neg').length };
      const tone = n.neu > n.pos && n.neu > n.neg ? 'neu' : n.pos >= n.neg ? 'pos' : 'neg';
      const fair = items.filter((p) => p.quotable);
      const pool = fair.filter((p) => p.mood === tone);
      const words = t.label.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 3 && !opts.name.toLowerCase().includes(w));
      const onTheme = (list) => list.filter((p) => words.some((w) => p.text.toLowerCase().includes(w)));
      const q = pickQuote([onTheme(pool), pool, onTheme(fair), fair, items].find((list) => list.length), (p) => p.text);
      return { label: t.label, tone, count: t.count, share: `${Math.round((n[tone] / t.count) * 100)}% ${toneWord[tone]}`, quote: quoteText(q.text), where: `${q.platform}, ${timeAgo(q.date, now).toLowerCase()}`, url: q.url || '' };
    }).sort((a, b) => (a.tone === b.tone ? b.count - a.count : toneRank[a.tone] - toneRank[b.tone]));
    conversations = {
      platforms: platforms(social),
      capped,
      relevant: rel.length,
      weekly: buckets.map((count, i) => ({ label: label(i), count })),
      trend,
      mood: { positive: rel.filter((p) => p.mood === 'pos').length, neutral: rel.filter((p) => p.mood === 'neu').length, negative: rel.filter((p) => p.mood === 'neg').length },
      themes: rel.length >= 20 ? themes : rel.filter((p) => p.quotable).slice(0, 8).map((p) => ({ label: '', tone: p.mood, count: 1, share: '', quote: quoteText(p.text), where: `${p.platform}, ${timeAgo(p.date, now).toLowerCase()}`, url: p.url || '' })),
      where: countBy(rel.map((p) => p.place)).slice(0, 5)
    };
  }

  let keywords = null;
  if (trendAi && candidates.length) {
    const byTerm = new Map(candidates.map((c) => [c.term, c]));
    const strong = candidates.filter((c) => c.named || c.bigram);
    const chosen = [];
    for (const raw of trendAi.terms || []) {
      const t = String(raw).replace(/\*$/, '').toLowerCase().trim();
      const hit = byTerm.get(t) || strong.find((c) => c.bigram && (` ${c.term} `.includes(` ${t} `) || ` ${t} `.includes(` ${c.term} `)));
      if (hit && !chosen.includes(hit)) chosen.push(hit);
    }
    chosen.splice(6);
    const top = chosen.slice().sort((a, b) => b.count - a.count);
    const recentPosts = communityPosts.filter((p) => now - p.date < 15 * DAY).length;
    const canCompare = recentPosts >= 15 && communityPosts.length - recentPosts >= 15;
    const scale = canCompare ? recentPosts / (communityPosts.length - recentPosts) : 1;
    const meaningful = new Set([...chosen, ...strong.filter((c) => c.count >= 3)].map((c) => c.term));
    const rising = !canCompare ? [] : candidates
      .filter((c) => meaningful.has(c.term))
      .filter((c) => c.recent >= 3 && (c.earlier === 0 || c.recent / (c.earlier * scale) >= 1.5))
      .map((c) => ({ c, ratio: c.earlier ? c.recent / (c.earlier * scale) : 99 }))
      .sort((a, b) => b.ratio - a.ratio).slice(0, 4)
      .map(({ c, ratio }) => ({ label: c.label || c.term, change: ratio >= 99 ? 'New' : `${ratio.toFixed(1)}×` }));
    keywords = {
      platforms: platforms(ctx.trending),
      posts: communityPosts.length,
      canCompare,
      scope: trendAi.scope || info.focus || '',
      places,
      top: top.map((c) => ({ label: c.label || c.term, count: c.count })),
      rising,
      traction: canCompare ? [] : tractionTerms(candidates, new Set(top.map((c) => c.term))),
      topics: (trendAi.topics || []).slice(0, 3).map((t) => {
        const example = communityPosts[Number(t.post)];
        return { label: sentence(t.label), description: sentence(t.description), url: example?.url || '', where: example ? example.place : '' };
      })
    };
  }

  const news = picks.map((p) => ({ p, n: newsItems[Number(p.i)] })).filter((x) => x.n).slice(0, 5)
    .map(({ p, n }) => ({ type: p.type === 'Regulation' || (p.type === 'Company' && collect.namesCompany(`${n.title} ${n.publisher}`, own)) ? p.type : 'Industry', publisher: n.publisher, date: longDate.format(n.date), headline: n.title, why: p.why || '', url: n.url }));

  const mood = conversations?.mood;
  const moodTotal = mood ? mood.positive + mood.neutral + mood.negative : 0;
  const placeNames = (places || []).map((p) => p.label).filter((p) => p.startsWith('r/'));
  return {
    id,
    sample: false,
    generatedAt: now.toISOString(),
    window: { label: `${longDate.format(new Date(now - 30 * DAY))} to ${longDate.format(now)}`, days: 30, postsDays: 90 },
    company: { name: opts.name, website: lk.site.href, domain: lk.site.host, industry: opts.industry || info.industry || '', focus: sentence(info.focus), hq: company?.hq || '', employees: rangeLabel, founded: company?.founded || info.founded || null, linkedinUrl: company?.linkedinUrl || '' },
    summary: {
      stats: [
        { label: 'Employees', value: rangeLabel || 'Not public' },
        { label: complete || !roles.length ? 'Open roles' : 'Open roles found', value: numFmt.format(hiring ? hiring.total : 0) },
        reviews ? { label: 'Customer rating', value: reviews.rating, unit: '/ 5' } : { label: 'Customer rating', value: 'None' },
        moodTotal >= 20 ? { label: 'Positive mood', value: String(Math.round((mood.positive / moodTotal) * 100)), unit: '%' } : { label: 'Positive mood', value: 'Too few' }
      ],
      takeaways: []
    },
    people: peopleSection,
    hiring,
    reviews,
    conversations,
    keywords,
    news,
    coverage: [
      { section: 'Company and people', basis: `LinkedIn company page${posts.chosen.length ? `, and the latest posts of ${posts.chosen.length} leaders: the chief executive and founders, plus the senior people who post most recently` : ''}`, period: 'Last 90 days' },
      { section: 'Hiring', basis: complete ? `${numFmt.format(hiring?.total || 0)} roles listed on the company's careers page${hiring && hiring.analysed < hiring.total ? `, with teams, levels and cities from the ${hiring.analysed} newest` : ''}` : `${roles.length} roles found in job listings on LinkedIn and Wellfound`, period: complete ? 'Currently open' : 'Last 30 days' },
      { section: 'Customer reviews', basis: reviews ? `${listWords(reviews.sources.map((x) => x.name))}: ratings from ${numFmt.format(reviews.total)} reviews, plus the newest praise and complaints${reviews.sources.length > 1 ? ' from each' : ''}` : 'No review profile was found on Trustpilot, the App Store or Google Play', period: 'Newest reviews' },
      { section: 'Social sentiment', basis: `${rel.length} relevant posts about the company on ${platforms(social).join(' and ')}, from ${social.length} found`, period: 'Last 30 days' },
      { section: 'Trending keywords', basis: `${communityPosts.length} trending posts${placeNames.length ? ` in ${placeNames.join(', ')}` : ''}${ctx.trending?.xDown ? '' : ' and top posts on X'} about the company's market`, period: 'Last 30 days' },
      { section: 'News', basis: 'Published news coverage of the company and its sector, linked to each original article', period: 'Last 30 days' }
    ]
  };
}

const share = (side, noun) => (side.sample >= 5 ? side.themes.slice(0, 3).map((t) => `${t.label}: ${t.count} of the ${side.sample} ${noun} read`) : []);

export function factsFor(r) {
  return {
    company: r.company.name,
    industry: r.company.industry,
    employees: r.company.employees,
    hiring: r.hiring && { openRoles: r.hiring.total, newInLast30Days: r.hiring.newRoles, complete: r.hiring.complete, pace: r.hiring.pace, leadingTeam: r.hiring.leadingTeam, teams: r.hiring.leadingTeam ? r.hiring.functions.slice(0, 3) : undefined, spread: r.hiring.leadingTeam ? undefined : 'no team is clearly ahead' },
    reviews: r.reviews && { rating: r.reviews.rating, total: r.reviews.total, bySource: r.reviews.sources.filter((x) => x.total >= 5).map((x) => `${x.name}: ${x.rating} from ${x.total}`), praise: share(r.reviews.positive, 'positive reviews'), complaints: share(r.reviews.negative, 'complaints') },
    social: r.conversations && r.conversations.relevant >= 20 && { relevantPosts: r.conversations.relevant, mood: r.conversations.mood, themes: r.conversations.themes.map((t) => `${t.label} (${t.count}, ${t.share})`) },
    communityTalk: r.keywords && r.keywords.topics.map((t) => t.label),
    news: r.news.map((n) => `${n.type}: ${n.headline}`),
    companyPostTopics: r.people && r.people.companyPosts.topics
  };
}
