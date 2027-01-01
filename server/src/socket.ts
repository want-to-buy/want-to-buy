import { createServer, type RequestListener } from 'node:http';
import type { Socket } from 'node:net';
import { lstatSync, realpathSync } from 'node:fs';
import { once } from 'node:events';
import { isAbsolute, join } from 'node:path';

const accepted = new WeakSet<Socket>();
export const fromSocket = (socket: Socket) => accepted.has(socket);

// The service manager supplies a private directory under root-owned /run.
// Only its owner may create, replace or unlink directory entries.
export function checkDirectory(dir: string) {
  const meta = lstatSync(dir);
  if (
    process.platform !== 'linux' ||
    !isAbsolute(dir) ||
    realpathSync(dir) !== dir ||
    !meta.isDirectory() ||
    meta.uid === 0 ||
    meta.gid === 0 ||
    meta.uid !== process.getuid!() ||
    meta.gid !== process.getgid!() ||
    (meta.mode & 0o7777) !== 0o750
  )
    throw new Error('Unsafe socket directory');
}
export async function listenUnix(dir: string, handler: RequestListener) {
  checkDirectory(dir);
  const path = join(dir, 'api.sock');
  if (Buffer.byteLength(path) > 107 || lstatSync(path, { throwIfNoEntry: false }))
    throw new Error('Occupied socket path');
  // Bind with 0660 from the start. Never try to remove an existing entry.
  const server = createServer(handler);
  server.prependListener('connection', (socket) => accepted.add(socket));
  const old = process.umask(0o117);
  try {
    server.listen({ path, exclusive: true });
    await once(server, 'listening');
  } finally {
    process.umask(old);
  }
  const meta = lstatSync(path);
  if (
    !meta.isSocket() ||
    meta.uid !== process.getuid!() ||
    meta.gid !== process.getgid!() ||
    (meta.mode & 0o7777) !== 0o660
  ) {
    server.close();
    throw new Error('Unsafe socket permissions');
  }
  return server;
}
