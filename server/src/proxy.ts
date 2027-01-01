import { fromSocket } from './socket.js';
import { isIP } from 'node:net';
import type { Request } from 'express';
import type { SessionProfile } from './config.js';

// Canonicalize mapped addresses before grouping native IPv6 clients by /64.
export function addressKey(ip: string) {
  if (ip.includes('%')) return null;
  const family = isIP(ip);
  if (family === 4) return ip;
  if (family !== 6) return null;
  const [left, right] = new URL('http://[' + ip + ']/').hostname.slice(1, -1).split('::');
  const words = (part: string) => (part ? part.split(':').map((x) => parseInt(x, 16)) : []);
  const head = words(left),
    tail = words(right ?? '');
  const full = [...head, ...Array(8 - head.length - tail.length).fill(0), ...tail];
  if (full.slice(0, 5).every((x) => x === 0) && full[5] === 65535)
    return [full[6] >> 8, full[6] & 255, full[7] >> 8, full[7] & 255].join('.');
  return 'v6/' + full.slice(0, 4).join(':');
}

export function clientKey(req: Request, profile: SessionProfile) {
  const peer = req.socket.remoteAddress;
  if (profile.proxy === 'unix') {
    if (peer || !fromSocket(req.socket)) return null;
  } else if (!peer) return null;
  if (!profile.proxy) return profile.secure && !req.secure ? null : addressKey(peer!);
  if (profile.proxy !== 'unix' && peer !== profile.proxy) return null;
  const seen = new Set<string>();
  for (let i = 0; i < req.rawHeaders.length; i += 2) {
    const key = req.rawHeaders[i].toLowerCase();
    if (
      key === 'forwarded' ||
      key === 'x-real-ip' ||
      (key.startsWith('x-forwarded-') && !['x-forwarded-for', 'x-forwarded-proto'].includes(key))
    )
      return null;
    if (['host', 'origin', 'x-forwarded-for', 'x-forwarded-proto', 'x-wtb-csrf'].includes(key)) {
      if (seen.has(key)) return null;
      seen.add(key);
    }
  }
  const ip = req.headers['x-forwarded-for'];
  if (
    req.headers.host !== profile.host ||
    req.headers['x-forwarded-proto'] !== 'https' ||
    typeof ip !== 'string'
  )
    return null;
  return addressKey(ip);
}
