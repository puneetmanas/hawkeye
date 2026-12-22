import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { ROOT, loadEnv, env, hasKeys } from './server/core.js';

loadEnv();
const { handle, clientIp } = await import('./server/api.js');

const PUBLIC_DIR = path.join(ROOT, 'public');
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8'
};
const SECURITY = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'sha256-Du+OJKJSbdUgz5nrHeWWINvez6XKDDU/tyj/5c2uvwo='; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: https:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
};

function send(res, status, body, type) {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', ...SECURITY });
  res.end(body);
}

async function api(req, res) {
  const headers = Object.entries(req.headers).filter(([, v]) => typeof v === 'string');
  const chunks = [];
  if (!['GET', 'HEAD'].includes(req.method)) {
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 300000) return send(res, 413, '{"error":"Request too large."}', 'application/json; charset=utf-8');
      chunks.push(chunk);
    }
  }
  const request = new Request(`http://${req.headers.host || 'localhost'}${req.url}`, {
    method: req.method,
    headers,
    body: chunks.length ? Buffer.concat(chunks) : undefined
  });
  const response = await handle(request, { ip: clientIp(request, req.socket.remoteAddress || '') });
  res.writeHead(response.status, { ...Object.fromEntries(response.headers), ...SECURITY });
  if (!response.body) return res.end();
  for await (const chunk of response.body) res.write(chunk);
  res.end();
}

async function file(req, res, pathname) {
  const target = path.normalize(path.join(PUBLIC_DIR, pathname === '/' ? 'index.html' : pathname));
  const type = TYPES[path.extname(target)];
  if (!type || !target.startsWith(PUBLIC_DIR + path.sep)) return send(res, 404, 'Not found', 'text/plain; charset=utf-8');
  return send(res, 200, await readFile(target), type);
}

const server = http.createServer(async (req, res) => {
  try {
    const { pathname } = new URL(req.url, 'http://localhost');
    if (pathname.startsWith('/api/')) return await api(req, res);
    return await file(req, res, decodeURIComponent(pathname));
  } catch (error) {
    if (res.headersSent) return res.end();
    if (error.code === 'ENOENT' || error.code === 'EISDIR') return send(res, 404, 'Not found', 'text/plain; charset=utf-8');
    console.error(error);
    return send(res, 500, '{"error":"Something went wrong. Try again in a minute."}', 'application/json; charset=utf-8');
  }
});

const port = Number(env('PORT', '4174'));
const host = env('HOST', '127.0.0.1');
server.listen(port, host, () => {
  console.log(`Hawkeye is running at http://${host}:${port}`);
  console.log(hasKeys() ? 'Live readouts are on.' : 'Keys missing: live readouts are off, samples still work.');
});
