// Dedicated child process for the disposable HTTP fixtures only.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { registerHooks } from 'node:module';
import { getSessionProfile } from '../dist/config.js';

const profile = getSessionProfile();
assert.ok(profile && process.send);
if (profile.sqlite) {
  const url = new URL(process.env.DATABASE_URL);
  const client = new URL('client/index.js', url).href;
  registerHooks({
    resolve(specifier, context, next) {
      if (specifier === '@prisma/client') return { url: client, shortCircuit: true };
      return next(specifier, context);
    },
  });
}
const { server } = await import('../dist/index.js');
if (!server.listening) await once(server, 'listening');
process.on('disconnect', () => process.exit(0));
process.send('ready');
