/**
 * Централизованная загрузка конфигурации из переменных окружения.
 * Процесс падает с понятной ошибкой при старте, если обязательная
 * переменная не задана, вместо того чтобы молча подставлять небезопасный
 * дефолт (как было раньше с JWT_SECRET).
 */

let cachedJwtSecret: string | undefined;

export function getJwtSecret(): string {
  if (cachedJwtSecret) return cachedJwtSecret;

  const secret = process.env.JWT_SECRET;
  if (!secret || secret.trim().length < 16) {
    throw new Error(
      'JWT_SECRET не задан или слишком короткий (минимум 16 символов). ' +
        'Задайте надёжный случайный секрет в server/.env (см. server/.env.example).',
    );
  }
  cachedJwtSecret = secret;
  return cachedJwtSecret;
}

export function getAllowedOrigins(): string[] {
  const raw = process.env.ALLOWED_ORIGINS || process.env.ALLOWED_ORIGIN || '';
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function getPort(): number {
  const port = Number(process.env.PORT) || 3001;
  return port;
}
