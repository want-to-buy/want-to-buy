import { Prisma } from '@prisma/client';
import { Router, type ErrorRequestHandler, type RequestHandler, type Response } from 'express';
import type { PrismaClient } from '@prisma/client';
import type { SessionProfile } from '../config.js';
import rateLimit from 'express-rate-limit';
import { AccessDenied, createSessionService } from '../services/session.js';
import { loginSchema, registerSchema } from '../validation.js';

function deny(res: Response) {
  res.status(401).json({ error: 'Требуется авторизация' });
}

export function sessionCookie(
  profile: SessionProfile,
  res: Response,
  session?: { token: string; expiresAt: Date },
) {
  const options = { path: '/', secure: profile.secure, httpOnly: true, sameSite: 'lax' as const };
  if (!session) {
    res.clearCookie(profile.name, options);
    return;
  }
  const seconds = Math.floor((session.expiresAt.getTime() - Date.now()) / 1000);
  if (seconds <= 0) throw new Error('Session expired before issue');
  res.cookie(profile.name, session.token, { ...options, maxAge: seconds * 1000 });
}

export function createSessionHttp(db: PrismaClient, profile: SessionProfile) {
  const sessions = createSessionService(db, profile.sqlite ? 'sqlite-test' : 'postgresql');
  const tokens = new WeakMap<object, string>();
  const guard: RequestHandler = (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (
      (profile.secure && !req.secure) ||
      (req.headers.origin !== undefined && req.headers.origin !== profile.origin)
    ) {
      res.status(403).json({ error: 'Недопустимый источник запроса' });
      return;
    }
    if (
      !['GET', 'HEAD', 'OPTIONS'].includes(req.method) &&
      (req.headers.origin !== profile.origin || req.headers['x-wtb-csrf'] !== '1')
    ) {
      res.status(403).json({ error: 'Недопустимый источник запроса' });
      return;
    }
    if (req.headers.authorization !== undefined) return deny(res);
    // Node joins repeated Cookie headers with "; ". Do not pick first/last wins.
    const cookies = (req.headers.cookie ?? '')
      .split(';')
      .map((part) => part.trim())
      .filter((part) => part.split('=', 1)[0].trim() === profile.name);
    if (cookies.length > 1) return deny(res);
    const part = cookies[0];
    if (part?.startsWith(profile.name + '=')) tokens.set(req, part.slice(profile.name.length + 1));
    next();
  };
  // Session mode currently accepts only isolated loopback clients. Never
  // derive a bucket from forwarded headers, cookies, or caller-provided IDs.
  const bucket = (limit: number) =>
    rateLimit({
      windowMs: 15 * 60 * 1000,
      limit,
      standardHeaders: true,
      legacyHeaders: false,
      keyGenerator: (req) => req.socket.remoteAddress ?? 'loopback',
      message: { error: 'Слишком много попыток. Попробуйте позже.' },
    });
  const limiter = bucket(20);
  const token = (req: object) => tokens.get(req);
  const router = Router();
  router.post('/register', limiter, async (req, res) => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Некорректные данные' });
      return;
    }
    const { user, session } = await sessions.register(parsed.data, tokens.get(req));
    sessionCookie(profile, res, session);
    res.status(201).json({ user });
  });
  router.post('/login', limiter, async (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Некорректные данные' });
      return;
    }
    const result = await sessions.login(parsed.data.email, parsed.data.password, tokens.get(req));
    if (!result) return deny(res);
    sessionCookie(profile, res, result.session);
    res.json({ user: result.user });
  });
  router.get('/me', async (req, res) => {
    const user = await sessions.authorized(token(req), {}, (tx, auth) =>
      tx.user.findUniqueOrThrow({
        where: { id: auth.userId },
        select: { id: true, name: true, email: true, role: true },
      }),
    );
    res.json({ user });
  });
  router.post('/logout', bucket(60), async (req, res) => {
    const identity = await sessions.validateSession(tokens.get(req));
    if (identity) await sessions.revokeSession(identity.userId, identity.sessionId);
    sessionCookie(profile, res);
    res.status(204).end();
  });
  router.post('/logout-all', bucket(10), async (req, res) => {
    await sessions.authorized(token(req), {}, (tx, auth) =>
      tx.session.updateMany({
        where: { userId: auth.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    );
    sessionCookie(profile, res);
    res.status(204).end();
  });
  return { router, guard, token, authorized: sessions.authorized, setRole: sessions.setRole };
}

export const sessionErrors: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof AccessDenied) {
    if (err.status === 401) return deny(res);
    return res.status(403).json({ error: 'Недостаточно прав' });
  }
  const code = err instanceof Prisma.PrismaClientKnownRequestError ? err.code : undefined;
  if (code === 'P2002') return res.status(409).json({ error: 'Запись уже существует' });
  if (code === 'P2025') return res.status(404).json({ error: 'Запись не найдена' });
  if (err.status === 400 || err.status === 413)
    return res.status(err.status).json({ error: 'Некорректный запрос' });
  return res.status(503).json({ error: 'Сервис временно недоступен' });
};
