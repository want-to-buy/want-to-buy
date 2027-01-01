import { fileURLToPath } from 'node:url';
import express, { NextFunction, Request, Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { PrismaClient, Prisma } from '@prisma/client';
import authRoutes from './auth.js';
import { createSessionHttp, sessionErrors } from './middleware/session.js';
import { getAllowedOrigins, getPort, getSessionProfile } from './config.js';
import { createRequireAuth, requireAdmin } from './middleware/auth.js';
import {
  broadcastSchema,
  createAdSchema,
  createReviewSchema,
  updateRoleSchema,
} from './validation.js';

const app = express();
app.set('trust proxy', 'loopback');
const prisma = new PrismaClient();
const PORT = getPort();
// The normal entry point must never advertise a test database based on env alone.
const isE2E =
  process.env.NODE_ENV === 'test' &&
  process.env.WTB_E2E === '1' &&
  process.argv[1] === fileURLToPath(new URL('../e2e-api.mjs', import.meta.url));
const profile = getSessionProfile(process.env, isE2E);
const allowedOrigins = getAllowedOrigins();

app.disable('x-powered-by');
app.use(helmet());

// Ограничиваем чувствительные auth-эндпоинты от брутфорса/спама регистраций.
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Слишком много попыток. Попробуйте позже.' },
});

const session = profile ? createSessionHttp(prisma, profile, authLimiter) : null;
const requireAuth = session?.requireAuth ?? createRequireAuth(prisma);
if (session) app.use(session.guard);
else
  app.use(
    cors(
      allowedOrigins.length > 0
        ? {
            origin: allowedOrigins,
          }
        : undefined,
    ),
  );
app.use(express.json({ limit: '1mb' }));
if (session) app.use('/api/auth', session.router);
else app.use('/api/auth', authLimiter, authRoutes);

app.get('/api/health', (req, res) => {
  if (isE2E && profile?.sqlite) {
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
  requireAuth,
  asyncHandler(async (req, res) => {
    const parsed = createAdSchema.safeParse(req.body);
    if (!parsed.success) {
      return res
        .status(400)
        .json({ error: 'Некорректные данные', details: parsed.error.flatten() });
    }
    // authorId всегда берётся из проверенного токена, а не из тела запроса,
    // чтобы нельзя было создать объявление "от чужого имени".
    const newAd = await prisma.ad.create({
      data: { ...parsed.data, authorId: req.auth!.userId },
    });
    res.status(201).json(newAd);
  }),
);

app.patch(
  '/api/ads/:id/toggle',
  requireAuth,
  asyncHandler(async (req, res) => {
    const id = getParam(req, 'id');
    const ad = await prisma.ad.findUnique({ where: { id } });
    if (!ad) return res.status(404).json({ error: 'Объявление не найдено' });
    if (ad.authorId !== req.auth!.userId && req.auth!.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Недостаточно прав' });
    }
    const updated = await prisma.ad.update({
      where: { id },
      data: { isFulfilled: !ad.isFulfilled },
    });
    res.json(updated);
  }),
);

app.delete(
  '/api/ads/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    const id = getParam(req, 'id');
    const ad = await prisma.ad.findUnique({ where: { id } });
    if (!ad) return res.status(404).json({ error: 'Объявление не найдено' });
    if (ad.authorId !== req.auth!.userId && req.auth!.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Недостаточно прав' });
    }
    await prisma.ad.delete({ where: { id } });
    res.status(204).send();
  }),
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
  requireAuth,
  asyncHandler(async (req, res) => {
    const parsed = createReviewSchema.safeParse(req.body);
    if (!parsed.success) {
      return res
        .status(400)
        .json({ error: 'Некорректные данные', details: parsed.error.flatten() });
    }
    const { rating, comment, targetId, adId } = parsed.data;
    const authorId = req.auth!.userId; // автором всегда проверенный пользователь, а не значение из тела запроса
    if (authorId === targetId) {
      return res.status(400).json({ error: 'Нельзя оставить отзыв самому себе' });
    }

    const targetUser = await prisma.user.findUnique({ where: { id: targetId } });
    if (!targetUser) {
      return res.status(404).json({ error: 'Пользователь-получатель не найден' });
    }

    const review = await prisma.review.create({
      data: { rating, comment: comment ?? null, authorId, targetId, adId: adId ?? null },
    });
    res.status(201).json(review);
  }),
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
  requireAuth,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const users = await prisma.user.findMany({
      orderBy: { createdAt: 'desc' },
      select: { id: true, name: true, email: true, role: true, createdAt: true },
    });
    res.json(users);
  }),
);

app.patch(
  '/api/users/:id/role',
  requireAuth,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const parsed = updateRoleSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Неверная роль' });
    }
    const id = getParam(req, 'id');
    if (session) {
      const user = await session.changeRole(id, parsed.data.role);
      if (!user) return res.status(404).json({ error: 'Пользователь не найден' });
      return res.json(user);
    }
    const existing = await prisma.user.findUnique({ where: { id } });
    if (!existing) return res.status(404).json({ error: 'Пользователь не найден' });

    const updatedUser = await prisma.user.update({
      where: { id },
      data: { role: parsed.data.role },
      select: { id: true, name: true, email: true, role: true },
    });
    res.json(updatedUser);
  }),
);

// === Уведомления ===
app.post(
  '/api/notifications/broadcast',
  requireAuth,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const parsed = broadcastSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Заполните заголовок и текст' });
    }
    const { title, message } = parsed.data;

    const users = await prisma.user.findMany({ select: { id: true } });

    await prisma.notification.createMany({
      data: users.map((u) => ({ title, message, userId: u.id })),
    });

    res.status(201).json({ success: true, count: users.length });
  }),
);

app.get(
  '/api/notifications/:userId',
  requireAuth,
  asyncHandler(async (req, res) => {
    const userId = getParam(req, 'userId');
    if (req.auth!.userId !== userId && req.auth!.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Недостаточно прав' });
    }
    const notifications = await prisma.notification.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
    res.json(notifications);
  }),
);

app.patch(
  '/api/notifications/:id/read',
  requireAuth,
  asyncHandler(async (req, res) => {
    const id = getParam(req, 'id');
    const notification = await prisma.notification.findUnique({ where: { id } });
    if (!notification) return res.status(404).json({ error: 'Уведомление не найдено' });
    if (notification.userId !== req.auth!.userId && req.auth!.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Недостаточно прав' });
    }
    await prisma.notification.update({
      where: { id },
      data: { isRead: true },
    });
    res.json({ success: true });
  }),
);

// 404 для неизвестных /api-маршрутов
app.use('/api', (req, res) => {
  res.status(404).json({ error: 'Маршрут не найден' });
});

// Глобальный обработчик ошибок — последний middleware в цепочке.
// Перехватывает всё, что передано через next(err) из asyncHandler,
// а также синхронные ошибки middleware (cors/express.json и т.п.).
if (session) app.use(sessionErrors);
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  console.error('[unhandled]', err);

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2025') {
      return res.status(404).json({ error: 'Запись не найдена' });
    }
    if (err.code === 'P2002') {
      return res.status(409).json({ error: 'Запись с такими данными уже существует' });
    }
  }

  res.status(500).json({ error: 'Внутренняя ошибка сервера' });
});

const host = isE2E ? '127.0.0.2' : '127.0.0.1';
export const server = app.listen(PORT, host, () => {
  console.log(`🚀 Server running on http://${host}:${PORT}`);
});

server.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`❌ Порт ${PORT} уже используется. Остановите другой процесс или задайте PORT.`);
  } else {
    console.error('❌ Не удалось запустить сервер:', err);
  }
  process.exit(1);
});

process.on('unhandledRejection', (reason) => {
  console.error('[unhandledRejection]', session ? 'Session API error' : reason);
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
