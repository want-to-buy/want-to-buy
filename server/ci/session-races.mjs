import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import bcrypt from 'bcryptjs';
import { AccessDenied, createSessionService } from '../dist/services/session.js';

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

async function race(observer, firstClient, secondClient, operation, createFirst, fixtures) {
  const email = randomUUID() + '@example.invalid';
  const password = randomBytes(24).toString('hex');
  const { id } = await fixtures.user.create({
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
    const results = await contend(
      observer,
      first,
      second,
      createFirst ? create : change,
      createFirst ? change : create,
    );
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
    await fixtures.user.deleteMany({ where: { id } });
  }
}

export async function runSessionRaces(observer, first, second, fixtures) {
  for (const operation of ['role', 'revoke']) {
    for (const createFirst of [true, false])
      await race(observer, first, second, operation, createFirst, fixtures);
  }

  for (const scenario of ['logout', 'action-first', 'role', 'logout-all', 'expiry', 'cross-role']) {
    await protectedRace(observer, first, second, scenario, fixtures);
  }
}

async function contend(observer, first, second, start, follow, onBlocked) {
  const tasks = [];
  try {
    const deadline = AbortSignal.timeout(8000);
    const run = (fn) => {
      const task = fn();
      tasks.push(task);
      // Always collect the original rejection during cleanup.
      task.catch(() => {});
      return task;
    };
    const leader = run(start);
    const timeout = new Promise((_, reject) =>
      deadline.addEventListener('abort', () => reject(new Error('Session race timeout')), {
        once: true,
      }),
    );
    await Promise.race([first.written, leader, timeout]);
    const follower = run(follow);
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
    if (onBlocked) await onBlocked();
    first.release();
    return await Promise.all(tasks);
  } finally {
    first.release();
    await Promise.allSettled(tasks);
  }
}

// The leading transaction holds its writes open. A stale pre-lock snapshot
// must not authorize the follower once the observed blocker commits.
async function protectedRace(db, left, right, scenario, fixtures) {
  const first = participant(left, true),
    second = participant(right, false);
  const ids = [randomUUID(), randomUUID()];
  const [a, b] = ids;
  const expiry = scenario === 'expiry';
  const tokens = ids.map(() => randomBytes(32).toString('base64url'));
  const title = randomUUID();
  try {
    await fixtures.user.createMany({
      data: ids.map((id) => ({
        id,
        name: 'Admin fixture',
        email: id + '@example.invalid',
        role: 'ADMIN',
        passwordHash: 'disabled',
      })),
    });
    const deadline = Date.now() + (expiry ? 3000 : 60000);
    await fixtures.session.createMany({
      data: ids.map((userId, i) => ({
        id: userId,
        userId,
        expiresAt: new Date(deadline),
        tokenHash: createHash('sha256').update(tokens[i]).digest('hex'),
      })),
    });
    const count = () => db.notification.count({ where: { title } });
    const write = async (tx, auth) => {
      assert.equal(auth.userId, a);
      await tx.notification.create({ data: { userId: b, title, message: 'synthetic' } });
      return 'written';
    };
    const action = (p) => p.service.authorized(tokens[0], { admin: true }, write);
    const demote = (p, i) =>
      p.service.authorized(tokens[i], { admin: true, targetUser: ids[1 - i] }, (tx) =>
        p.service.setRole(tx, ids[1 - i], 'CUSTOMER'),
      );
    const deny = async (promise) => {
      await assert.rejects(promise, (e) => e instanceof AccessDenied && e.status === 401);
      return 'denied';
    };
    const leads = {
      logout: () => first.service.revokeSession(a, a),
      'action-first': () => action(first),
      role: () => demote(first, 1),
      'logout-all': () => first.service.revokeAllSessions(a),
      expiry: () =>
        first.transaction(
          (tx) => tx.$queryRaw`SELECT id FROM public."User" WHERE id=${a} FOR NO KEY UPDATE`,
        ),
      'cross-role': () => demote(first, 0),
    };
    const follow = () => {
      if (scenario === 'action-first') return second.service.revokeSession(a, a);
      return deny(scenario === 'cross-role' ? demote(second, 1) : action(second));
    };
    const [leading, following] = await contend(
      db,
      first,
      second,
      leads[scenario],
      follow,
      expiry
        ? async () => {
            assert.ok(Date.now() < deadline, 'Must observe blocking before expiration');
            while (Date.now() < deadline) await wait(20);
          }
        : undefined,
    );
    if (scenario === 'action-first') {
      assert.equal(leading, 'written');
      assert.equal(following, 1);
    } else {
      assert.equal(following, 'denied');
      if (['logout', 'logout-all'].includes(scenario)) assert.equal(leading, 1);
    }
    assert.equal(await count(), Number(scenario === 'action-first'));
    for (const [i, id] of ids.entries()) {
      const expected =
        (i === 0 && scenario === 'role') || (i === 1 && scenario === 'cross-role')
          ? 'CUSTOMER'
          : 'ADMIN';
      assert.equal((await db.user.findUniqueOrThrow({ where: { id } })).role, expected);
    }
    if (scenario === 'cross-role') {
      await assert.rejects(
        createSessionService(db).authorized(tokens[0], { admin: true }, async (tx, auth) => {
          await write(tx, auth);
          throw new Error('synthetic rollback');
        }),
        /synthetic rollback/,
      );
      assert.equal(await count(), 0);
      console.log('Authorized write rollback OK');
    }
    console.log('Observed PostgreSQL protected lock wait: ' + scenario + ' OK');
  } finally {
    await fixtures.user.deleteMany({ where: { id: { in: ids } } });
  }
}
