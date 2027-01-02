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
