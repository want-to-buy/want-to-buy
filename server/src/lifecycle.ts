import type { Server } from 'node:http';

type Resources = {
  prepare: () => Promise<void>;
  bind: () => Promise<Server>;
  disconnect: () => Promise<void>;
  failure: (stage: string) => void;
  terminate: () => void;
};

// stop() is shared by signals, listener errors and startup failure.
export function lifecycle(resources: Resources, drainMs = 20000, deadlineMs = 25000) {
  let server: Server | undefined;
  let starting: Promise<void> | undefined;
  let stopping: Promise<void> | undefined;
  let stopped = false;
  async function open() {
    let stage = 'preflight';
    try {
      await resources.prepare();
      if (stopped) return;
      stage = 'bind';
      server = await resources.bind();
      server.on('error', () => {
        resources.failure('listener');
        void stop();
      });
    } catch {
      resources.failure(stage);
      throw new Error('Service startup failed');
    }
  }
  async function start() {
    if (starting || stopped) throw new Error('Invalid lifecycle');
    starting = open();
    try {
      await starting;
    } catch {
      await stop();
      throw new Error('Service startup failed');
    }
  }
  async function close() {
    const hard = setTimeout(() => {
      resources.failure('deadline');
      resources.terminate();
    }, deadlineMs);
    let forced = false;
    const force = setTimeout(() => {
      forced = true;
      resources.failure('drain');
      server?.closeAllConnections();
    }, drainMs);
    try {
      await starting?.catch(() => undefined);
      if (server) {
        const listener = server;
        await new Promise<void>((resolve, reject) => {
          listener.close((err) => (err ? reject(err) : resolve()));
          listener.closeIdleConnections();
          if (forced) listener.closeAllConnections();
        });
      }
    } catch {
      resources.failure('close');
      server?.closeAllConnections();
    } finally {
      clearTimeout(force);
      try {
        await resources.disconnect();
      } catch {
        resources.failure('disconnect');
      }
      clearTimeout(hard);
    }
  }
  function stop() {
    stopped = true;
    return (stopping ??= close());
  }
  return { start, stop };
}
