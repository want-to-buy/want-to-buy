export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

let generation = 0;
export function invalidateRequests() {
  generation++;
}
export const unauthorized = 'wtb:unauthorized';

export async function api<T>(
  path: string,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE' = 'GET',
  body?: unknown,
): Promise<T> {
  if (!/^\/api\/[a-zA-Z0-9_/-]+$/.test(path)) throw new Error('Недопустимый адрес API');
  const epoch = generation;
  const auth = path.startsWith('/api/auth/');
  const publicRead = method === 'GET' && path === '/api/ads';
  const check = () => {
    if (!auth && !publicRead && epoch !== generation)
      throw new DOMException('Сессия изменилась', 'AbortError');
  };
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      credentials: 'same-origin',
      mode: 'same-origin',
      redirect: 'error',
      cache: 'no-store',
      headers: {
        ...(method === 'GET' ? {} : { 'X-WTB-CSRF': '1' }),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    check();
    throw new ApiError(0, 'Нет связи с сервером. Проверьте подключение.');
  }
  check();
  if (response.status === 204) return undefined as T;
  const data = await response.json().catch(() => null);
  check();
  if (!response.ok) {
    if (response.status === 401 && !auth && !publicRead)
      window.dispatchEvent(new Event(unauthorized));
    throw new ApiError(
      response.status,
      response.status >= 500
        ? 'Сервис временно недоступен. Попробуйте позже.'
        : typeof data?.error === 'string'
          ? data.error
          : response.status === 403
            ? 'Недостаточно прав'
            : 'Не удалось выполнить запрос',
    );
  }
  if (data === null) throw new ApiError(502, 'Некорректный ответ сервера');
  return data as T;
}
