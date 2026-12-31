import type { PrismaClient } from '@prisma/client';
import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { getJwtSecret } from '../config.js';
import { jwtPayloadSchema, type AuthPayload } from '../validation.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AuthPayload;
    }
  }
}

export function createRequireAuth(prisma: PrismaClient) {
  return async function requireAuth(req: Request, res: Response, next: NextFunction) {
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Требуется авторизация' });
    }

    const invalid = () => res.status(401).json({ error: 'Неверный или истёкший токен' });
    const secret = getJwtSecret();
    let decoded: unknown;
    try {
      decoded = jwt.verify(header.slice('Bearer '.length).trim(), secret, {
        algorithms: ['HS256'],
      });
    } catch {
      return invalid();
    }
    const parsed = jwtPayloadSchema.safeParse(decoded);
    if (!parsed.success) return invalid();

    const { userId, role } = parsed.data;
    // Ошибки базы должны попадать в обработчик ошибок Express, а не превращаться в 401.
    try {
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, role: true },
      });
      if (!user || user.role !== role) return invalid();
      req.auth = { userId: user.id, role };
    } catch (error) {
      return next(error);
    }
    next();
  };
}

/** Требует, чтобы у авторизованного пользователя была роль ADMIN. requireAuth должен выполняться первым. */
export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (!req.auth) {
    return res.status(401).json({ error: 'Требуется авторизация' });
  }
  if (req.auth.role !== 'ADMIN') {
    return res.status(403).json({ error: 'Недостаточно прав' });
  }
  next();
}
