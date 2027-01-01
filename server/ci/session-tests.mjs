import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mock } from 'node:test';
import bcrypt from 'bcryptjs';
import { createSessionService } from '../dist/services/session.js';

export async function runSessionTests(db, mode = 'postgresql', fixtures = db) {
  const service = createSessionService(db, mode);
  const password = randomBytes(24).toString('hex');
  const email = randomUUID() + '@example.invalid';
  const passwordHash = await bcrypt.hash(password, 4);
  const { id } = await fixtures.user.create({
    data: { email, passwordHash, name: 'Session test', role: 'CUSTOMER' },
    select: { id: true },
  });
  const where = { id };
  const verify = () => service.verifyCredentials(email, password);
  const issue = async () => service.createSession(await verify());
  const record = (s) => db.session.findUniqueOrThrow({ where: { id: s.sessionId } });
  const invalid = async (token) => assert.ok((await service.validateSession(token)) === null);
  try {
    assert.ok(!(await service.verifyCredentials(email, 'wrong')));
    assert.ok(!(await service.createSession({ id, passwordHash, role: 'CUSTOMER' })));
    // Advance monotonic time without delaying CI. Test both sides of the row lock.
    let now = 100;
    const monotonic = mock.method(performance, 'now', () => now);
    try {
      const expired = await verify();
      now += 60000;
      assert.ok((await service.createSession(expired)) === null);
      const slow = createSessionService(
        {
          user: db.user,
          $transaction: (fn) =>
            db.$transaction((tx) => {
              const delayed = async (result) => {
                const value = await result;
                now += 60000;
                return value;
              };
              return fn({
                $queryRaw: (...args) => delayed(tx.$queryRaw(...args)),
                user: { findUnique: (args) => delayed(tx.user.findUnique(args)) },
                session: tx.session,
              });
            }),
        },
        mode,
      );
      const waiting = await slow.verifyCredentials(email, password);
      assert.ok((await slow.createSession(waiting)) === null);
      assert.ok((await slow.createSession(waiting)) === null);
      assert.equal(await db.session.count({ where: { userId: id } }), 0);
    } finally {
      monotonic.mock.restore();
    }
    const proof = await verify();
    const a = await service.createSession(proof);
    assert.ok(!(await service.createSession(proof)));
    const b = await issue();
    assert.deepEqual(Object.keys(a).sort(), ['expiresAt', 'sessionId', 'token']);
    assert.ok(
      /^[A-Za-z0-9_-]{43}$/.test(a.token) && Buffer.from(a.token, 'base64url').length === 32,
    );
    assert.ok(a.token !== b.token && a.sessionId !== b.sessionId);
    assert.match(a.sessionId, /^[a-f0-9-]{36}$/);
    const stored = await record(a);
    assert.ok(stored.tokenHash === createHash('sha256').update(a.token).digest('hex'));
    assert.ok(!JSON.stringify(stored).includes(a.token));
    assert.equal(a.expiresAt.getTime() - stored.createdAt.getTime(), 604800000);
    const identity = { userId: id, role: 'CUSTOMER', sessionId: a.sessionId };
    assert.deepEqual(await service.validateSession(a.token), identity);
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    const alias = a.token.slice(0, -1) + chars[chars.indexOf(a.token.at(-1)) + 1];
    assert.ok(Buffer.from(alias, 'base64url').equals(Buffer.from(a.token, 'base64url')));
    for (const token of [
      undefined,
      null,
      42,
      {},
      '',
      alias,
      a.token + '=',
      a.token.slice(1),
      '!'.repeat(43),
      randomBytes(32).toString('base64url'),
    ])
      await invalid(token);
    const clock = mock.method(Date, 'now', () => a.expiresAt.getTime() - 1);
    try {
      assert.deepEqual(await service.validateSession(a.token), identity);
      clock.mock.mockImplementation(() => a.expiresAt.getTime());
      await invalid(a.token);
      clock.mock.mockImplementation(() => a.expiresAt.getTime() + 1);
      await invalid(a.token);
    } finally {
      clock.mock.restore();
    }
    assert.deepEqual(await record(a), stored);
    assert.equal(await service.revokeSession(randomUUID(), a.sessionId), 0);
    assert.equal(await service.revokeSession(id, undefined), 0);
    assert.equal(await service.revokeSession(id, a.sessionId), 1);
    const revoked = (await record(a)).revokedAt;
    assert.ok(revoked);
    await invalid(a.token);
    assert.equal(await service.revokeSession(id, a.sessionId), 0);
    assert.deepEqual((await record(a)).revokedAt, revoked);
    assert.ok(await service.validateSession(b.token));
    const c = await issue();
    assert.equal(await service.revokeAllSessions(id), 2);
    assert.equal(await service.revokeAllSessions(id), 0);
    await invalid(b.token);
    await invalid(c.token);
    assert.deepEqual((await record(a)).revokedAt, revoked);

    const stalePassword = await verify();
    await fixtures.user.update({ where, data: { passwordHash: await bcrypt.hash(password, 4) } });
    assert.ok(!(await service.createSession(stalePassword)));
    const staleRole = await verify();
    await db.user.update({ where, data: { role: 'SUPPLIER' } });
    assert.ok(!(await service.createSession(staleRole)));
    const live = await issue();
    assert.equal((await service.validateSession(live.token)).role, 'SUPPLIER');

    // Inject failure after the write, before commit, on a real transaction.
    const failure = new Error('Synthetic database failure');
    const failing = createSessionService(
      {
        user: db.user,
        $queryRaw: async () => {
          throw failure;
        },
        $transaction: (fn) =>
          db.$transaction(async (tx) => {
            await fn(tx);
            throw failure;
          }),
      },
      mode,
    );
    const fails = (error) => error === failure;
    await assert.rejects(failing.validateSession(live.token), fails);
    const count = () => db.session.count({ where: { userId: id } });
    assert.equal(await count(), 4);
    await assert.rejects(
      failing.createSession(await failing.verifyCredentials(email, password)),
      fails,
    );
    assert.equal(await count(), 4);
    await assert.rejects(failing.revokeAllSessions(id), fails);
    assert.ok(await service.validateSession(live.token));
    const rollbackEmail = randomUUID() + '@example.invalid';
    await assert.rejects(
      failing.register({ email: rollbackEmail, name: 'Rollback', password }),
      fails,
    );
    assert.equal(await db.user.count({ where: { email: rollbackEmail } }), 0);
    console.log('Proof TTL before and after lock and registration rollback OK');
    const removed = await verify();
    await fixtures.user.delete({ where });
    await invalid(live.token);
    assert.ok(!(await service.createSession(removed)));
    assert.equal(await count(), 0);
    console.log(
      mode +
        ': session tokens, expiry boundary, revocations, stale proofs, DB failure, rollback and deletion OK',
    );
  } finally {
    await fixtures.user.deleteMany({ where });
  }
}
