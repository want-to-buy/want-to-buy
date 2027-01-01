import { fileURLToPath } from 'node:url';
import express, { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import { PrismaClient, Prisma } from '@prisma/client';
import { createSessionHttp, sessionErrors } from './middleware/session.js';
import { getSessionProfile } from './config.js';
import {
  broadcastSchema,
  createAdSchema,
  createReviewSchema,
  updateRoleSchema,
} from './validation.js';

import type { Principal } from './validation.js';
import type { Policy } from './services/session.js';

const app = express();
app.set('trust proxy', false);
// The normal entry point must never advertise a test database based on env alone.
const isE2E =
  process.env.NODE_ENV === 'test' &&
  process.env.WTB_E2E === '1' &&
  process.argv[1] === fileURLToPath(new URL('../e2e-api.mjs', import.meta.url));
const profile = getSessionProfile(process.env, isE2E);
// Do not accept traffic until the real TLS and Nginx topology is verified in 12.8.3.
if (profile.proxy) throw new Error('Production Session listener pending HTTPS acceptance');
const prisma = new PrismaClient();
const PORT = profile.port;
app.disable('x-powered-by');
app.use(helmet());
const session = createSessionHttp(prisma, profile);
app.use(session.guard);
app.use(express.json({ limit: '1mb' }));
app.use('/api/auth', session.router);

app.get('/api/health', (req, res) => {
  if (isE2E && profile.sqlite) {
    res.set('X-WTB-E2E', 'sqlite');
    res.set('X-WTB-Auth', 'session');
    res.set('X-WTB-Fixture', process.cwd().split(/[\\/]/).pop()!);
  }
  res.json({ status: 'ok', message: 'API is running' });
});

// Небольшой враппер, чтобы не дублировать try/catch в каждом роуте
// и гарантированно передавать ошибки в глобальный обработчик.
function asyncHandler(fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>) {
  return (req: Request, res: Response, next: NextFunction) => {
    fn(req, res, next).catch(next);
  };
}

// Express(+@types/express) типизирует значения path-параметров как `string | string[]`
// на случай повторяющихся сегментов в некоторых роутерах. Для наших простых маршрутов
// параметр всегда одиночная строка; эта функция даёт это гарантированно типобезопасно
// и защищается на рантайме на случай непредвиденного ввода.
function getParam(req: Request, name: string): string {
  const value = req.params[name];
  if (Array.isArray(value)) return value[0] ?? '';
  return value ?? '';
}

// Handlers return data, never an Express response. Only send after commit.
type Reply = [number, unknown?];
function protectedRoute(
  policy: (req: Request) => Policy,
  action: (req: Request, tx: Prisma.TransactionClient, auth: Principal) => Promise<Reply>,
) {
  const handle = asyncHandler(async (req, res) => {
    const [status, body] = await session.authorized(session.token(req), policy(req), (tx, auth) =>
      action(req, tx, auth),
    );
    if (status === 204) res.status(status).end();
    else res.status(status).json(body);
  });
  return [handle];
}

app.get(
  '/api/ads',
  asyncHandler(async (req, res) => {
    const ads = await prisma.ad.findMany({
      orderBy: { createdAt: 'desc' },
      include: {
        author: {
          select: { id: true, name: true, reviewsReceived: { select: { rating: true } } },
        },
      },
    });
    const formatted = ads.map((ad) => {
      const ratings = ad.author?.reviewsReceived.map((r) => r.rating) ?? [];
      const avg = ratings.length > 0 ? ratings.reduce((a, b) => a + b, 0) / ratings.length : 0;
      return { ...ad, authorRating: avg, authorReviewCount: ratings.length };
    });
    res.json(formatted);
  }),
);

app.post(
  '/api/ads',
  ...protectedRoute(
    () => ({}),
    async (req, tx, auth) => {
      const parsed = createAdSchema.safeParse(req.body);
      if (!parsed.success) {
        return [400, { error: 'Некорректные данные', details: parsed.error.flatten() }];
      }
      // authorId всегда берётся из проверенной авторизации, а не из тела запроса,
      // чтобы нельзя было создать объявление "от чужого имени".
      const newAd = await tx.ad.create({
        data: { ...parsed.data, authorId: auth.userId },
      });
      return [201, newAd];
    },
  ),
);

app.patch(
  '/api/ads/:id/toggle',
  ...protectedRoute(
    (req) => ({ ad: getParam(req, 'id') }),
    async (req, tx, auth) => {
      const id = getParam(req, 'id');
      const ad = await tx.ad.findUnique({ where: { id } });
      if (!ad) return [404, { error: 'Объявление не найдено' }];
      if (ad.authorId !== auth.userId && auth.role !== 'ADMIN') {
        return [403, { error: 'Недостаточно прав' }];
      }
      const updated = await tx.ad.update({
        where: { id },
        data: { isFulfilled: !ad.isFulfilled },
      });
      return [200, updated];
    },
  ),
);

app.delete(
  '/api/ads/:id',
  ...protectedRoute(
    (req) => ({ ad: getParam(req, 'id') }),
    async (req, tx, auth) => {
      const id = getParam(req, 'id');
      const ad = await tx.ad.findUnique({ where: { id } });
      if (!ad) return [404, { error: 'Объявление не найдено' }];
      if (ad.authorId !== auth.userId && auth.role !== 'ADMIN') {
        return [403, { error: 'Недостаточно прав' }];
      }
      await tx.ad.delete({ where: { id } });
      return [204];
    },
  ),
);

app.get(
  '/api/users/:userId/ads',
  asyncHandler(async (req, res) => {
    const userId = getParam(req, 'userId');
    const ads = await prisma.ad.findMany({
      where: { authorId: userId },
      orderBy: { createdAt: 'desc' },
    });
    res.json(ads);
  }),
);

app.post(
  '/api/reviews',
  ...protectedRoute(
    () => ({}),
    async (req, tx, auth) => {
      const parsed = createReviewSchema.safeParse(req.body);
      if (!parsed.success) {
        return [400, { error: 'Некорректные данные', details: parsed.error.flatten() }];
      }
      const { rating, comment, targetId, adId } = parsed.data;
      const authorId = auth.userId; // автором всегда проверенный пользователь, а не значение из тела запроса
      if (authorId === targetId) {
        return [400, { error: 'Нельзя оставить отзыв самому себе' }];
      }

      const targetUser = await tx.user.findUnique({ where: { id: targetId } });
      if (!targetUser) {
        return [404, { error: 'Пользователь-получатель не найден' }];
      }

      const review = await tx.review.create({
        data: { rating, comment: comment ?? null, authorId, targetId, adId: adId ?? null },
      });
      return [201, review];
    },
  ),
);

app.get(
  '/api/users/:userId/reviews',
  asyncHandler(async (req, res) => {
    const userId = getParam(req, 'userId');
    const reviews = await prisma.review.findMany({
      where: { targetId: userId },
      orderBy: { createdAt: 'desc' },
      include: { author: { select: { id: true, name: true } } },
    });
    res.json(reviews);
  }),
);

app.get(
  '/api/users',
  ...protectedRoute(
    () => ({ admin: true }),
    async (_req, tx) => {
      const users = await tx.user.findMany({
        orderBy: { createdAt: 'desc' },
        select: { id: true, name: true, email: true, role: true, createdAt: true },
      });
      return [200, users];
    },
  ),
);

app.patch(
  '/api/users/:id/role',
  ...protectedRoute(
    (req) => ({ admin: true, targetUser: getParam(req, 'id') }),
    async (req, tx) => {
      const parsed = updateRoleSchema.safeParse(req.body);
      if (!parsed.success) {
        return [400, { error: 'Неверная роль' }];
      }
      const id = getParam(req, 'id');
      const user = await session.setRole(tx, id, parsed.data.role);
      if (!user) return [404, { error: 'Пользователь не найден' }];
      return [200, user];
    },
  ),
);

// === Уведомления ===
app.post(
  '/api/notifications/broadcast',
  ...protectedRoute(
    () => ({ admin: true }),
    async (req, tx) => {
      const parsed = broadcastSchema.safeParse(req.body);
      if (!parsed.success) {
        return [400, { error: 'Заполните заголовок и текст' }];
      }
      const { title, message } = parsed.data;

      const users = await tx.user.findMany({ select: { id: true } });

      await tx.notification.createMany({
        data: users.map((u) => ({ title, message, userId: u.id })),
      });

      return [201, { success: true, count: users.length }];
    },
  ),
);

app.get(
  '/api/notifications/:userId',
  ...protectedRoute(
    () => ({}),
    async (req, tx, auth) => {
      const userId = getParam(req, 'userId');
      if (auth.userId !== userId && auth.role !== 'ADMIN') {
        return [403, { error: 'Недостаточно прав' }];
      }
      const notifications = await tx.notification.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
      });
      return [200, notifications];
    },
  ),
);

app.patch(
  '/api/notifications/:id/read',
  ...protectedRoute(
    (req) => ({ notice: getParam(req, 'id') }),
    async (req, tx, auth) => {
      const id = getParam(req, 'id');
      const notification = await tx.notification.findUnique({ where: { id } });
      if (!notification) return [404, { error: 'Уведомление не найдено' }];
      if (notification.userId !== auth.userId && auth.role !== 'ADMIN') {
        return [403, { error: 'Недостаточно прав' }];
      }
      await tx.notification.update({
        where: { id },
        data: { isRead: true },
      });
      return [200, { success: true }];
    },
  ),
);

// 404 для неизвестных /api-маршрутов
app.use('/api', (req, res) => {
  res.status(404).json({ error: 'Маршрут не найден' });
});

// Глобальный обработчик ошибок — последний middleware в цепочке.
// Перехватывает всё, что передано через next(err) из asyncHandler,
// а также синхронные ошибки middleware (cors/express.json и т.п.).
app.use(sessionErrors);

const host = isE2E ? '127.0.0.2' : '127.0.0.1';
export const server = app.listen(PORT, host, () => {
  console.log(`🚀 Server running on http://${host}:${PORT}`);
});

server.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`❌ Порт ${PORT} уже используется. Остановите другой процесс или задайте PORT.`);
  } else {
    console.error('❌ Не удалось запустить сервер');
  }
  process.exit(1);
});

process.on('unhandledRejection', () => {
  console.error('Session API error');
});

function shutdown() {
  console.log('Остановка сервера...');
  server.close(() => {
    prisma
      .$disconnect()
      .catch((e) => console.error('Ошибка при отключении Prisma:', e))
      .finally(() => process.exit(0));
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
