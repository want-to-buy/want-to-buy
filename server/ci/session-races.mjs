import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import bcrypt from 'bcryptjs';
import { createSessionService } from '../dist/services/session.js';

// Test-only transaction adapter: hold the first operation after its writes.
// Observe the second backend actually waiting on the first before releasing it.
function participant(client, hold) {
  const started = Promise.withResolvers();
  const written = Promise.withResolvers();
  const release = Promise.withResolvers();
  const transaction = (fn) =>
    client.$transaction(
      async (tx) => {
        await tx.$executeRaw`SET LOCAL lock_timeout = '12s'`;
        await tx.$executeRaw`SET LOCAL statement_timeout = '15s'`;
        const [row] = await tx.$queryRaw`SELECT pg_backend_pid() AS pid`;
        started.resolve(row.pid);
        const result = await fn(tx);
        written.resolve();
        if (hold) await release.promise;
        return result;
      },
      { maxWait: 5000, timeout: 20000 },
    );
  const service = createSessionService({ user: client.user, $transaction: transaction });
  return {
    service,
    transaction,
    started: started.promise,
    written: written.promise,
    release: release.resolve,
  };
}

async function race(observer, firstClient, secondClient, operation, createFirst) {
  const email = randomUUID() + '@example.invalid';
  const password = randomBytes(24).toString('hex');
  const { id } = await observer.user.create({
    data: {
      email,
      name: 'Concurrent',
      role: 'CUSTOMER',
      passwordHash: await bcrypt.hash(password, 4),
    },
    select: { id: true },
  });
  const first = participant(firstClient, true);
  const second = participant(secondClient, false);
  const creator = createFirst ? first : second;
  const other = createFirst ? second : first;
  const tasks = [];
  try {
    const verifier = createSessionService(observer);
    const prior = await verifier.createSession(await verifier.verifyCredentials(email, password));
    const proof = await creator.service.verifyCredentials(email, password);
    assert.ok(proof);
    const create = () => creator.service.createSession(proof);
    const change = () =>
      operation === 'role'
        ? other.transaction((tx) =>
            tx.user.update({ where: { id }, data: { role: 'ADMIN' }, select: { id: true } }),
          )
        : other.service.revokeAllSessions(id);
    const deadline = AbortSignal.timeout(8000);
    const run = (fn) => {
      const task = fn();
      tasks.push(task);
      // Always collect the original rejection during cleanup.
      task.catch(() => {});
      return task;
    };
    const leader = run(createFirst ? create : change);
    const timeout = new Promise((_, reject) =>
      deadline.addEventListener('abort', () => reject(new Error('Session race timeout')), {
        once: true,
      }),
    );
    await Promise.race([first.written, leader, timeout]);
    const follower = run(createFirst ? change : create);
    const [blocking, waiting] = await Promise.race([
      Promise.all([first.started, second.started]),
      timeout,
    ]);
    assert.notEqual(blocking, waiting);
    const premature = follower.then(() => {
      throw new Error('Second operation completed without waiting');
    });
    for (;;) {
      const [row] = await Promise.race([
        observer.$queryRaw`SELECT ${blocking}::int = ANY(pg_blocking_pids(${waiting}::int)) AS blocked`,
        premature,
        timeout,
      ]);
      if (row.blocked) break;
      await wait(25);
    }
    first.release();
    const results = await Promise.all(tasks);
    const created = results[createFirst ? 0 : 1];
    assert.ok(!(await verifier.validateSession(prior.token)));
    const survives = !createFirst && operation === 'revoke';
    if (!createFirst && operation === 'role') assert.ok(created === null);
    else {
      assert.ok(created);
      assert.equal(Boolean(await verifier.validateSession(created.token)), survives);
    }
    if (operation === 'revoke') assert.equal(results[createFirst ? 1 : 0], createFirst ? 2 : 1);
    assert.equal(
      await observer.session.count({ where: { userId: id, revokedAt: null } }),
      Number(survives),
    );
    console.log(
      'Observed PostgreSQL lock wait: ' +
        (createFirst ? 'create then ' + operation : operation + ' then create') +
        ' OK',
    );
  } finally {
    first.release();
    await Promise.allSettled(tasks);
    await observer.user.deleteMany({ where: { id } });
  }
}

export async function runSessionRaces(observer, first, second) {
  for (const operation of ['role', 'revoke']) {
    for (const createFirst of [true, false])
      await race(observer, first, second, operation, createFirst);
  }
}
