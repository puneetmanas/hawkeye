import { createHmac } from 'node:crypto';
import net from 'node:net';
import { env, secret } from './core.js';

const memory = new Map();
const today = () => new Date().toISOString().slice(0, 10);

function redis() {
  const url = env('KV_REST_API_URL') || env('UPSTASH_REDIS_REST_URL');
  const token = env('KV_REST_API_TOKEN') || env('UPSTASH_REDIS_REST_TOKEN');
  return url && token ? { url: url.replace(/\/$/, ''), token } : null;
}

function bumpMemory(key) {
  const day = today();
  if (memory.size > 5000) for (const [k, v] of memory) if (v.day !== day) memory.delete(k);
  const entry = memory.get(key);
  const count = entry && entry.day === day ? entry.count + 1 : 1;
  memory.set(key, { day, count });
  return count;
}

async function bump(key) {
  const store = redis();
  if (store) {
    try {
      const res = await fetch(`${store.url}/pipeline`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${store.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify([['INCR', key], ['EXPIRE', key, '90000']])
      });
      if (res.ok) {
        const out = await res.json();
        const count = Number(out?.[0]?.result);
        if (Number.isFinite(count)) return count;
      }
    } catch { }
  }
  return bumpMemory(key);
}

export function visitorId(ip) {
  const address = String(ip || '').replace(/^::ffff:/, '');
  if (!address || !net.isIP(address)) return 'unknown';
  if (address === '127.0.0.1' || address === '::1') return null;
  return createHmac('sha256', secret()).update(`${today()}|${address}`).digest('base64url').slice(0, 22);
}

export async function allow(kind, visitor, { perVisitor, total }) {
  const day = today();
  if (visitor && perVisitor > 0 && await bump(`hawkeye:${kind}:${day}:${visitor}`) > perVisitor) return 'visitor';
  if (total > 0 && await bump(`hawkeye:${kind}:${day}:all`) > total) return 'total';
  return null;
}
