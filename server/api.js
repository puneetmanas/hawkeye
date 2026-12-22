import { createHmac, timingSafeEqual } from 'node:crypto';
import { loadEnv, env, hasKeys, checkSite, secret } from './core.js';
import { allow, visitorId } from './limits.js';
import { lookup, runReadout, guardBudget, UserError } from './pipeline.js';

loadEnv();

const TOKEN_MINUTES = 30;

const MESSAGES = {
  lookup: {
    visitor: 'You have looked up enough companies for today. Come back tomorrow, or open a sample readout.',
    total: 'Hawkeye is busy right now. Try again tomorrow, or open a sample readout.'
  },
  run: {
    visitor: 'You have used today’s readouts. Come back tomorrow, or open a sample readout.',
    total: 'New readouts are busy right now. Try again tomorrow, or open a sample readout.'
  }
};

const json = (status, body) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
});

const mac = (body) => createHmac('sha256', secret()).update(body).digest();

function sign(data) {
  const body = Buffer.from(JSON.stringify(data)).toString('base64url');
  return `${body}.${mac(body).toString('base64url')}`;
}

function unsign(token) {
  const [body, signature] = String(token || '').split('.');
  if (!body || !signature) return null;
  const given = Buffer.from(signature, 'base64url');
  const expected = mac(body);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const data = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    return Date.now() - Number(data.at) < TOKEN_MINUTES * 60000 ? data : null;
  } catch {
    return null;
  }
}

async function readJSON(request, max) {
  const text = await request.text();
  if (text.length > max) throw new UserError('Request too large.');
  try { return text ? JSON.parse(text) : {}; } catch { throw new UserError('Bad request.'); }
}

export function clientIp(request, fallback = '') {
  if (env('VERCEL') || env('TRUST_PROXY') === 'true') {
    const real = request.headers.get('x-real-ip');
    const forwarded = (request.headers.get('x-forwarded-for') || '').split(',')[0].trim();
    return real || forwarded || fallback;
  }
  return fallback;
}

function streamRun(state) {
  const encoder = new TextEncoder();
  let ping = null;
  const stream = new ReadableStream({
    async start(controller) {
      let open = true;
      const send = (event) => {
        if (!open) return;
        try { controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`)); } catch { open = false; }
      };
      ping = setInterval(() => send({ type: 'ping' }), 10000);
      try {
        const readout = await runReadout(state, send);
        send({ type: 'done', readout });
      } catch (error) {
        if (!(error instanceof UserError)) console.error('[run]', error);
        send({ type: 'error', message: error instanceof UserError ? error.message : 'Something went wrong while building this readout.' });
      } finally {
        clearInterval(ping);
        try { controller.close(); } catch { }
      }
    },
    cancel() {
      clearInterval(ping);
    }
  });
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' }
  });
}

export async function handle(request, { ip = '' } = {}) {
  const { pathname } = new URL(request.url);
  try {
    if (pathname === '/api/health') return json(200, { live: hasKeys() });
    if (!hasKeys()) return json(503, { error: 'New readouts are not available right now.' });
    const visitor = visitorId(ip);

    if (pathname === '/api/lookup') {
      if (request.method !== 'POST') return json(405, { error: 'Use POST.' });
      const body = await readJSON(request, 2000);
      const site = await checkSite(body.site);
      if (!site) return json(400, { error: 'Enter a public company website, like company.com.' });
      const blocked = await allow('lookup', visitor, { perVisitor: Number(env('LOOKUPS_PER_VISITOR', '6')), total: Number(env('LOOKUPS_PER_DAY', '40')) });
      if (blocked) return json(429, { error: MESSAGES.lookup[blocked] });
      const { details, state } = await lookup(site);
      return json(200, { ...details, token: sign(state) });
    }

    if (pathname === '/api/readouts') {
      if (request.method !== 'POST') return json(405, { error: 'Use POST.' });
      const body = await readJSON(request, 200000);
      const state = unsign(body.token);
      if (!state) return json(400, { error: 'This lookup has expired. Start again from the home page.' });
      await guardBudget();
      const blocked = await allow('run', visitor, { perVisitor: Number(env('RUNS_PER_VISITOR', '2')), total: Number(env('LIVE_RUNS_PER_DAY', '10')) });
      if (blocked) return json(429, { error: MESSAGES.run[blocked] });
      return streamRun(state);
    }

    return json(404, { error: 'Not found.' });
  } catch (error) {
    if (error instanceof UserError) return json(400, { error: error.message });
    console.error(error);
    return json(500, { error: 'Something went wrong. Try again in a minute.' });
  }
}
