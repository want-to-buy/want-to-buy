import { Prisma } from '@prisma/client';
import { Router, type ErrorRequestHandler, type RequestHandler, type Response } from 'express';
import type { PrismaClient } from '@prisma/client';
import type { SessionProfile } from '../config.js';
import { createSessionService } from '../services/session.js';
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

export function createSessionHttp(
  db: PrismaClient,
  profile: SessionProfile,
  limiter: RequestHandler,
) {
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
  const requireAuth: RequestHandler = async (req, res, next) => {
    const identity = await sessions.validateSession(tokens.get(req));
    if (!identity) return deny(res);
    req.auth = { userId: identity.userId, role: identity.role };
    res.locals.sessionId = identity.sessionId;
    next();
  };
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
  router.get('/me', requireAuth, async (req, res) => {
    const user = await db.user.findFirst({
      where: {
        id: req.auth!.userId,
        role: req.auth!.role,
        sessions: {
          some: {
            id: res.locals.sessionId,
            revokedAt: null,
            expiresAt: { gt: new Date() },
          },
        },
      },
      select: { id: true, name: true, email: true, role: true },
    });
    if (!user) return deny(res);
    res.json({ user });
  });
  router.post('/logout', limiter, async (req, res) => {
    const identity = await sessions.validateSession(tokens.get(req));
    if (identity) await sessions.revokeSession(identity.userId, identity.sessionId);
    sessionCookie(profile, res);
    res.status(204).end();
  });
  router.post('/logout-all', limiter, requireAuth, async (req, res) => {
    await sessions.revokeAllSessions(req.auth!.userId);
    sessionCookie(profile, res);
    res.status(204).end();
  });
  return { router, guard, requireAuth, changeRole: sessions.changeRole };
}

export const sessionErrors: ErrorRequestHandler = (err, _req, res, _next) => {
  const code = err instanceof Prisma.PrismaClientKnownRequestError ? err.code : undefined;
  if (code === 'P2002') return res.status(409).json({ error: 'Запись уже существует' });
  if (code === 'P2025') return res.status(404).json({ error: 'Запись не найдена' });
  if (err.status === 400 || err.status === 413)
    return res.status(err.status).json({ error: 'Некорректный запрос' });
  return res.status(503).json({ error: 'Сервис временно недоступен' });
};
