import { act, renderHook, waitFor } from '@testing-library/react';
import { it, expect, vi, afterEach } from 'vitest';
import { AuthProvider, useAuth } from '../context/AuthContext';
import { api } from './http';

const account = { email: 'synthetic@example.test', password: 'test-only' };
const profile = (id: string) =>
  Response.json({ user: { id, name: id, email: account.email, role: 'CUSTOMER' } });
const failure = (status: number) => Response.json({}, { status });
function setup(first: Promise<Response>) {
  const request = vi.fn().mockReturnValueOnce(first);
  vi.stubGlobal('fetch', request);
  const { result } = renderHook(useAuth, { wrapper: AuthProvider });
  return { result, request };
}
afterEach(() => vi.unstubAllGlobals());

it('ignores late me and protected 401 after account switch', async () => {
  let resolve!: (r: Response) => void;
  const old = new Promise<Response>((r) => {
    resolve = r;
  });
  const { result, request } = setup(old);
  request.mockReturnValueOnce(old).mockResolvedValueOnce(profile('new'));
  const stale = api('/api/users');
  await act(() => result.current.login(account));
  await act(async () => {
    resolve(failure(401));
    await expect(stale).rejects.toMatchObject({ name: 'AbortError' });
  });
  expect(result.current.user?.id).toBe('new');
});

it('retains identity on denied login, 403 and unavailable logout, clears on protected 401', async () => {
  const { result, request } = setup(Promise.resolve(profile('one')));
  await waitFor(() => expect(result.current.status).toBe('authenticated'));
  request
    .mockResolvedValueOnce(failure(401))
    .mockResolvedValueOnce(failure(403))
    .mockResolvedValueOnce(failure(503))
    .mockResolvedValueOnce(failure(401));
  await act(async () => {
    await expect(result.current.login(account)).rejects.toMatchObject({ status: 401 });
    await expect(api('/api/users')).rejects.toMatchObject({ status: 403 });
    await expect(result.current.logout()).rejects.toMatchObject({ status: 503 });
  });
  expect(request).toHaveBeenCalledTimes(4);
  expect(result.current.user?.id).toBe('one');
  await act(async () => {
    await expect(api('/api/users')).rejects.toMatchObject({ status: 401 });
  });
  expect(result.current.status).toBe('anonymous');
});

it('queues logout until login completes and accepts 204', async () => {
  const { result, request } = setup(Promise.resolve(failure(401)));
  await waitFor(() => expect(result.current.status).toBe('anonymous'));
  let release!: (r: Response) => void;
  request
    .mockReturnValueOnce(
      new Promise<Response>((r) => {
        release = r;
      }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  await act(async () => {
    const first = result.current.login(account);
    const second = result.current.logout();
    await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    release(profile('one'));
    await Promise.all([first, second]);
  });
  expect(request.mock.calls.map((c) => c[0])).toEqual([
    '/api/auth/me',
    '/api/auth/login',
    '/api/auth/logout',
  ]);
  expect(result.current.status).toBe('anonymous');
});
it.each([403, 503, 0])('me unavailable on %i', async (status) => {
  const { result } = setup(status ? Promise.resolve(failure(status)) : Promise.reject(new Error()));
  await waitFor(() => expect(result.current.status).toBe('unavailable'));
  expect(result.current.user).toBeNull();
});
it('rejects absolute and escaping API paths before fetch', async () => {
  const request = vi.fn();
  vi.stubGlobal('fetch', request);
  for (const url of ['https://example.test/api/users', '//example.test', '/api/../other'])
    await expect(api(url, 'DELETE')).rejects.toThrow();
  expect(request).not.toHaveBeenCalled();
});
