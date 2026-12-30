import { readFileSync, existsSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';
import zlib from 'node:zlib';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function loadEnv() {
  const file = path.join(ROOT, '.env');
  if (!existsSync(file)) return;
  for (const raw of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/^([A-Za-z0-9_]+)\s*=\s*(.*)$/);
    if (!m) continue;
    let value = m[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    if (!(m[1] in process.env)) process.env[m[1]] = value;
  }
}

export const env = (key, fallback = '') => process.env[key] || fallback;
export const hasKeys = () => Boolean(env('APIFY_TOKEN') && env('GEMINI_API_KEY'));
export const savesRuns = () => env('SAVE_RUNS') === 'true' && !env('VERCEL');
export const secret = () => env('HAWKEYE_SECRET') || createHash('sha256').update(`hawkeye|${env('APIFY_TOKEN')}|${env('GEMINI_API_KEY')}`).digest('hex');
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const BLOCKED = new net.BlockList();
[['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]]
  .forEach(([address, prefix]) => BLOCKED.addSubnet(address, prefix, 'ipv4'));
[['::', 127], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['100::', 64], ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8]]
  .forEach(([address, prefix]) => BLOCKED.addSubnet(address, prefix, 'ipv6'));

export function isPublicAddress(address) {
  const value = String(address || '').toLowerCase();
  const family = net.isIP(value);
  if (!family) return false;
  if (family === 6) {
    const mapped = value.match(/^(?:0*:)*:?ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPublicAddress(mapped[1]);
    if (/^(?:0*:)*:?ffff:[0-9a-f]{1,4}:[0-9a-f]{1,4}$/.test(value)) return false;
  }
  return !BLOCKED.check(value, family === 4 ? 'ipv4' : 'ipv6');
}

function safeLookup(hostname, options, callback) {
  const opts = options && typeof options === 'object' ? options : {};
  dns.lookup(hostname, { family: opts.family || 0, all: true }, (error, addresses) => {
    if (error) return callback(error);
    const list = addresses || [];
    if (!list.length || list.some((a) => !isPublicAddress(a.address))) {
      return callback(Object.assign(new Error(`${hostname} is not a public address`), { code: 'EBLOCKED' }));
    }
    if (opts.all) return callback(null, list);
    return callback(null, list[0].address, list[0].family);
  });
}

const RESERVED_HOST = /(^|\.)(localhost|localdomain|local|internal|intranet|lan|home|corp|private|test|example|invalid|onion|arpa)$/i;

export async function checkSite(input) {
  const raw = String(input || '').trim();
  if (!raw || raw.length > 300) return null;
  let url;
  try { url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`); } catch { return null; }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || (url.port && !['80', '443'].includes(url.port))) return null;
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (net.isIP(host.replace(/^\[|\]$/g, ''))) return null;
  const labels = host.split('.');
  if (host.length > 253 || labels.length < 2 || labels.some((l) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(l))) return null;
  if (!/^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/.test(labels[labels.length - 1]) || RESERVED_HOST.test(host)) return null;
  const addresses = await dns.promises.lookup(host, { all: true }).catch(() => []);
  if (!addresses.length || addresses.some((a) => !isPublicAddress(a.address))) return null;
  return { href: `${url.protocol}//${host}`, host: host.replace(/^www\./, '') };
}

export const bareHost = (h) => String(h || '').toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0];

export const onHost = (h, host) => { const a = bareHost(h); const b = bareHost(host); return Boolean(a && b) && (a === b || a.endsWith(`.${b}`)); };

export const mentionsHost = (text, host) => new RegExp(`(?<![a-z0-9-])${bareHost(host).replace(/[.]/g, '\\.')}(?![a-z0-9-]|\\.[a-z0-9])`, 'i').test(String(text || ''));

const MAX_BYTES = 6 * 1024 * 1024;

function requestOnce(url, { method, headers, body, signal }) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch { return reject(new Error('Bad URL')); }
    if (!/^https?:$/.test(u.protocol) || u.username || u.password || (u.port && !['80', '443'].includes(u.port))) return reject(new Error('Blocked URL'));
    const host = u.hostname.replace(/^\[|\]$/g, '');
    if (net.isIP(host) && !isPublicAddress(host)) return reject(new Error('Blocked address'));
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.request(u, { method, headers: { 'Accept-Encoding': 'gzip, deflate, br', ...headers }, lookup: safeLookup, signal }, (res) => {
      const status = res.statusCode || 0;
      if (status >= 300 && status < 400 && res.headers.location) {
        res.resume();
        return resolve({ status, headers: res.headers, text: '' });
      }
      const encoding = String(res.headers['content-encoding'] || '').toLowerCase();
      const stream = encoding === 'gzip' ? res.pipe(zlib.createGunzip())
        : encoding === 'br' ? res.pipe(zlib.createBrotliDecompress())
          : encoding === 'deflate' ? res.pipe(zlib.createInflate())
            : res;
      const chunks = [];
      let size = 0;
      stream.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_BYTES) { req.destroy(new Error('Response too large')); return; }
        chunks.push(chunk);
      });
      stream.on('end', () => resolve({ status, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }));
      stream.on('error', reject);
      res.on('error', reject);
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

export async function safeFetch(url, { method = 'GET', headers = {}, body, timeout = 20000 } = {}) {
  const signal = AbortSignal.timeout(timeout);
  let current = url;
  for (let hop = 0; hop < 6; hop += 1) {
    const res = await requestOnce(current, { method, headers, body, signal });
    if (res.status >= 300 && res.status < 400 && res.headers.location) {
      current = new URL(res.headers.location, current).href;
      if (res.status === 303 || ((res.status === 301 || res.status === 302) && method !== 'GET')) { method = 'GET'; body = undefined; }
      continue;
    }
    return { ...res, url: current };
  }
  throw new Error('Too many redirects');
}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

export async function fetchText(url, { timeout = 20000, headers = {} } = {}) {
  try {
    const res = await safeFetch(url, {
      timeout,
      headers: { 'User-Agent': UA, 'Accept-Language': 'en-IN,en;q=0.9', Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', ...headers }
    });
    return { ok: res.status >= 200 && res.status < 300, status: res.status, text: res.text, url: res.url };
  } catch (error) {
    return { ok: false, status: 0, text: '', url, error: String(error) };
  }
}

export async function fetchJSON(url, { timeout = 15000 } = {}) {
  const res = await fetchText(url, { timeout, headers: { Accept: 'application/json' } });
  if (!res.ok) return null;
  try { return JSON.parse(res.text); } catch { return null; }
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
export function decodeEntities(s = '') {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z0-9#]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m);
}

export function htmlToText(html = '') {
  return decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
      .replace(/<(br|p|div|li|h[1-6]|section|article|tr)[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
}

export function pick(obj, ...paths) {
  for (const p of paths) {
    const value = p.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

export function toDate(value) {
  if (value == null) return null;
  if (typeof value === 'number') return new Date(value < 1e12 ? value * 1000 : value);
  if (typeof value === 'object') return toDate(pick(value, 'timestamp', 'date', 'iso'));
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function timeAgo(date, now = new Date()) {
  if (!date) return 'Unknown';
  const days = Math.floor((now - date) / 86400000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 14) return `${days} days ago`;
  if (days < 60) return `${Math.round(days / 7)} weeks ago`;
  if (days < 365) return `${Math.round(days / 30)} months ago`;
  return 'Over a year ago';
}

const MAX_PARALLEL = 3;
let active = 0;
const waiting = [];
async function withSlot(fn) {
  if (active >= MAX_PARALLEL) await new Promise((resolve) => waiting.push(resolve));
  active += 1;
  try { return await fn(); } finally { active -= 1; const next = waiting.shift(); if (next) next(); }
}

export async function runActor(actor, input, options = {}) {
  const started = Date.now();
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await withSlot(() => runActorOnce(actor, input, options));
    } catch (error) {
      if (attempt >= 1 || Date.now() - started > 60000) throw error;
      console.error(`[apify] ${actor} failed, retrying: ${error.message.slice(0, 200)}`);
      await sleep(5000);
    }
  }
}

async function runActorOnce(actor, input, { maxItems, maxChargeUsd = 0.08, timeoutSecs = 150, memoryMb = 1024 } = {}) {
  const token = env('APIFY_TOKEN');
  if (!token) throw new Error('APIFY_TOKEN is missing');
  const params = new URLSearchParams({ timeout: String(timeoutSecs), memory: String(memoryMb), maxTotalChargeUsd: String(maxChargeUsd), clean: 'true' });
  if (maxItems) params.set('maxItems', String(maxItems));
  const res = await fetch(`https://api.apify.com/v2/acts/${actor.replace('/', '~')}/run-sync-get-dataset-items?${params}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(input)
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${actor} failed (${res.status}): ${text.slice(0, 300)}`);
  const items = JSON.parse(text);
  return Array.isArray(items) ? items : [];
}

export async function apifyBalance() {
  try {
    const res = await fetch('https://api.apify.com/v2/users/me/limits', { headers: { Authorization: `Bearer ${env('APIFY_TOKEN')}` } });
    if (!res.ok) return null;
    const { data } = await res.json();
    const used = pick(data, 'current.monthlyUsageUsd') ?? 0;
    const limit = pick(data, 'limits.maxMonthlyUsageUsd') ?? 5;
    return limit - used;
  } catch {
    return null;
  }
}

export async function firecrawl(url, formats = ['rawHtml'], actions = null) {
  const key = env('FIRECRAWL_API_KEY');
  if (!key) return null;
  for (const version of ['v2', 'v1']) {
    const res = await fetch(`https://api.firecrawl.dev/${version}/scrape`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({ url, formats, onlyMainContent: false, ...(actions ? { actions } : {}) })
    });
    if (res.status === 404) continue;
    if (!res.ok) return null;
    const json = await res.json();
    return json.data || null;
  }
  return null;
}

export async function firecrawlSearch(query, limit = 10, { recent } = {}) {
  const key = env('FIRECRAWL_API_KEY');
  if (!key) return [];
  const body = { query, limit };
  if (recent === 'month') body.tbs = 'qdr:m';
  const res = await fetch('https://api.firecrawl.dev/v2/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify(body)
  });
  if (!res.ok) return [];
  const json = await res.json();
  const data = json.data || {};
  return (Array.isArray(data) ? data : data.web || [])
    .map((r) => ({ url: r.url || '', title: decodeEntities(r.title || ''), description: decodeEntities(r.description || '') }))
    .filter((r) => r.url && !/^https?:\/\/(www\.)?google\.[a-z.]+\//i.test(r.url));
}

const MODELS = {
  'gemini-4-hydrogen': { rpd: 20 },
  'gemini-3.8-flash': { rpd: 20 },
  'gemini-3.5-flash-lite': { rpd: 500 },
  'gemini-3.1-flash-lite': { rpd: 500 }
};

const ROUTES = {
  smart: () => [env('GEMINI_SMART_MODEL', 'gemini-4-hydrogen'), env('GEMINI_SMART_BACKUP', 'gemini-3.8-flash'), env('GEMINI_MODEL', 'gemini-3.5-flash-lite'), 'gemini-3.1-flash-lite'],
  fast: () => [env('GEMINI_MODEL', 'gemini-3.5-flash-lite'), 'gemini-3.1-flash-lite'],
  steady: () => ['gemini-3.1-flash-lite', env('GEMINI_MODEL', 'gemini-3.5-flash-lite')]
};

const USAGE_FILE = path.join(ROOT, 'data', 'runs', 'gemini.json');
let usage = null;

function readUsage() {
  const day = new Date().toISOString().slice(0, 10);
  if (!usage && savesRuns()) {
    try { usage = JSON.parse(readFileSync(USAGE_FILE, 'utf8')); } catch { usage = null; }
  }
  if (!usage || usage.day !== day) usage = { day, used: {} };
  return usage;
}

function countCall(model) {
  const data = readUsage();
  data.used[model] = (data.used[model] || 0) + 1;
  if (!savesRuns()) return;
  try { mkdirSync(path.dirname(USAGE_FILE), { recursive: true }); writeFileSync(USAGE_FILE, JSON.stringify(data)); } catch { }
}

const exhausted = (model) => {
  const limits = MODELS[model];
  return limits ? (readUsage().used[model] || 0) >= limits.rpd : false;
};

function parseJSON(text) {
  const cleaned = text.replace(/```json|```/g, '').trim();
  try { return JSON.parse(cleaned); } catch { }
  const start = cleaned.search(/[[{]/);
  const end = Math.max(cleaned.lastIndexOf('}'), cleaned.lastIndexOf(']'));
  if (start >= 0 && end > start) return JSON.parse(cleaned.slice(start, end + 1));
  throw new Error('Gemini did not return JSON');
}

const TIMEOUT_MS = { smart: 25000, fast: 60000 };
const COOLDOWN_MS = 10 * 60000;
const BUSY = [429, 500, 503, 504];
const RETRY_AFTER_MS = 5000;
const coolingUntil = new Map();
const cooling = (model) => (coolingUntil.get(model) || 0) > Date.now();

export async function gemini(prompt, { tier = 'fast', retry = true } = {}) {
  const key = env('GEMINI_API_KEY');
  if (!key) throw new Error('GEMINI_API_KEY is missing');
  const body = {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: { temperature: 0.2, responseMimeType: 'application/json' }
  };
  const route = [...new Set((ROUTES[tier] || ROUTES.fast)())];
  const ready = route.filter((model) => !cooling(model));
  const timeout = TIMEOUT_MS[tier] || TIMEOUT_MS.fast;
  let lastError = null;
  let busy = false;
  for (const model of ready.length ? ready : route) {
    if (exhausted(model)) { lastError = new Error(`${model}: daily limit reached`); continue; }
    countCall(model);
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeout)
    }).catch((error) => ({ ok: false, status: 0, error }));
    if (!res.ok) {
      const reason = res.status || (res.error?.name === 'TimeoutError' ? `no answer in ${timeout / 1000}s` : res.error);
      if (!res.status || BUSY.includes(res.status)) coolingUntil.set(model, Date.now() + COOLDOWN_MS);
      if (BUSY.includes(res.status)) busy = true;
      lastError = new Error(`${model}: ${reason}`);
      console.error(`[gemini] ${lastError.message}`);
      continue;
    }
    const json = await res.json().catch(() => ({}));
    const text = (pick(json, 'candidates.0.content.parts') || []).filter((p) => !p.thought).map((p) => p.text || '').join('');
    try { return Object.defineProperty(parseJSON(text), '__model', { value: model }); } catch (error) { lastError = error; }
  }
  if (busy && retry) {
    await new Promise((resolve) => setTimeout(resolve, RETRY_AFTER_MS));
    return gemini(prompt, { tier, retry: false });
  }
  throw lastError || new Error('Gemini call failed');
}
