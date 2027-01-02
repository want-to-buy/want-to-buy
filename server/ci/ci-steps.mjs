import { AsyncLocalStorage } from 'node:async_hooks';
import assert from 'node:assert/strict';

// Labels are internal constants. Never interpolate command lines, exception
// messages, journal contents or arbitrary process output into diagnostics.
export function diagnostic(label, error) {
  const code = [
    'ERR_ASSERTION',
    'ENOENT',
    'EACCES',
    'EPERM',
    'ETIMEDOUT',
    'ENOTEMPTY',
    'EEXIST',
    'EBUSY',
    'EIO',
  ].includes(error?.code)
    ? error.code
    : 'FAILED';
  const status =
    Number.isInteger(error?.status) && error.status >= 0 && error.status <= 255
      ? error.status
      : 'unknown';
  const where =
    String(error?.stack ?? '').match(
      /(?:systemd|postgres|ci-steps|production-tests|https-browser|https-proxy)\.mjs:\d+:\d+/,
    )?.[0] ?? 'unknown';
  return '[CI] ' + label + ' code=' + code + ' exit=' + status + ' at=' + where;
}

// Keep the original exceptions in memory only. At the CLI boundary consume
// the aggregate and set exitCode; Node must never print its nested causes.
export async function runSteps(steps, report = console.error) {
  const errors = [];
  for (const [label, operation] of steps) {
    try {
      await operation();
    } catch (error) {
      errors.push(error);
      report(diagnostic(label, error));
    }
  }
  if (errors.length) throw new AggregateError(errors, 'Mandatory CI steps failed');
}

export function removeOwnedEntry(expected, readIdentity, remove) {
  assert.ok(expected);
  assert.equal(readIdentity(), expected);
  remove();
}

// Never release the journal of owned resources on failed postconditions.
export async function finishChecked(checks, commit, report) {
  await runSteps(checks, report);
  await commit();
}

// One monotonic deadline for all observations and child commands, including nested probes.
const deadlines = new AsyncLocalStorage();
export function within(ms, work) {
  assert.ok(Number.isFinite(ms) && ms > 0);
  const parent = deadlines.getStore() ?? Infinity;
  return deadlines.run(Math.min(parent, performance.now() + ms), work);
}
export function remaining(cap) {
  const left = Math.floor(Math.min(cap, (deadlines.getStore() ?? Infinity) - performance.now()));
  if (left < 1)
    throw Object.assign(new Error('Observation budget exhausted'), { code: 'ETIMEDOUT' });
  return left;
}
export function commandBudget(cap) {
  return deadlines.getStore() === undefined
    ? { timeout: cap }
    : { timeout: remaining(cap), killSignal: 'SIGKILL' };
}
// Keep Docker's hard stop even outside an observation deadline.
export function dockerOptions(options = {}) {
  return {
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
    ...options,
    ...commandBudget(options.timeout ?? 15000),
    killSignal: 'SIGKILL',
  };
}
export function observe(check, ms = 4000) {
  return within(ms, () => {
    const sleep = new Int32Array(new SharedArrayBuffer(4));
    for (let attempt = 0; attempt <= Math.ceil(ms / 100); attempt++) {
      remaining(ms);
      try {
        check();
      } catch (error) {
        if (error?.code !== 'ERR_ASSERTION' && error?.status !== 1) throw error;
        if (attempt === Math.ceil(ms / 100))
          throw Object.assign(new Error('Observation limit'), { code: 'ETIMEDOUT' });
        Atomics.wait(sleep, 0, 0, remaining(100));
        continue;
      }
      remaining(ms);
      return;
    }
  });
}
