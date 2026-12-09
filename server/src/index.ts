import express from 'express';
import cors from 'cors';
import { PrismaClient } from '@prisma/client';
import authRoutes from './auth';

const app = express();
const prisma = new PrismaClient();
const PORT = process.env.PORT || 3001;

app.use(cors());
app.use(express.json());
app.use('/api/auth', authRoutes);

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', message: 'API is running' });
});

app.get('/api/ads', async (req, res) => {
  try {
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
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to fetch ads' });
  }
});

app.post('/api/ads', async (req, res) => {
  try {
    const newAd = await prisma.ad.create({ data: req.body });
    res.status(201).json(newAd);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to create ad' });
  }
});

app.patch('/api/ads/:id/toggle', async (req, res) => {
  try {
    const { id } = req.params;
    const ad = await prisma.ad.findUnique({ where: { id } });
    if (!ad) return res.status(404).json({ error: 'Ad not found' });
    const updated = await prisma.ad.update({
      where: { id },
      data: { isFulfilled: !ad.isFulfilled },
    });
    res.json(updated);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to toggle ad' });
  }
});

app.delete('/api/ads/:id', async (req, res) => {
  try {
    await prisma.ad.delete({ where: { id: req.params.id } });
    res.status(204).send();
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to delete ad' });
  }
});

app.get('/api/users/:userId/ads', async (req, res) => {
  try {
    const ads = await prisma.ad.findMany({
      where: { authorId: req.params.userId },
      orderBy: { createdAt: 'desc' },
    });
    res.json(ads);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to fetch user ads' });
  }
});

app.post('/api/reviews', async (req, res) => {
  try {
    const { rating, comment, targetId, adId, authorId } = req.body;
    if (!authorId) return res.status(401).json({ error: 'Необходимо авторизоваться' });
    if (authorId === targetId)
      return res.status(400).json({ error: 'Нельзя оставить отзыв самому себе' });
    if (!rating || rating < 1 || rating > 5)
      return res.status(400).json({ error: 'Оценка от 1 до 5' });
    const review = await prisma.review.create({
      data: { rating, comment, authorId, targetId, adId },
    });
    res.status(201).json(review);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to create review' });
  }
});

app.get('/api/users/:userId/reviews', async (req, res) => {
  try {
    const reviews = await prisma.review.findMany({
      where: { targetId: req.params.userId },
      orderBy: { createdAt: 'desc' },
      include: { author: { select: { id: true, name: true } } },
    });
    res.json(reviews);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to fetch reviews' });
  }
});

app.get('/api/users', async (req, res) => {
  try {
    const users = await prisma.user.findMany({
      orderBy: { createdAt: 'desc' },
      select: { id: true, name: true, email: true, role: true, createdAt: true },
    });
    res.json(users);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to fetch users' });
  }
});

app.patch('/api/users/:id/role', async (req, res) => {
  try {
    const { role } = req.body;
    if (role !== 'USER' && role !== 'ADMIN' && role !== 'CUSTOMER' && role !== 'SUPPLIER') {
      return res.status(400).json({ error: 'Неверная роль' });
    }
    const updatedUser = await prisma.user.update({
      where: { id: req.params.id },
      data: { role },
      select: { id: true, name: true, email: true, role: true },
    });
    res.json(updatedUser);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to update user role' });
  }
});

// === Уведомления ===
app.post('/api/notifications/broadcast', async (req, res) => {
  try {
    const { title, message } = req.body;
    if (!title || !message) return res.status(400).json({ error: 'Заполните заголовок и текст' });

    const users = await prisma.user.findMany({ select: { id: true } });

    await prisma.notification.createMany({
      data: users.map((u) => ({ title, message, userId: u.id })),
    });

    res.status(201).json({ success: true, count: users.length });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to broadcast notification' });
  }
});

app.get('/api/notifications/:userId', async (req, res) => {
  try {
    const notifications = await prisma.notification.findMany({
      where: { userId: req.params.userId },
      orderBy: { createdAt: 'desc' },
    });
    res.json(notifications);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to fetch notifications' });
  }
});

app.patch('/api/notifications/:id/read', async (req, res) => {
  try {
    await prisma.notification.update({
      where: { id: req.params.id },
      data: { isRead: true },
    });
    res.json({ success: true });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to mark as read' });
  }
});

app.listen(PORT, () => {
  console.log(`🚀 Server running on http://localhost:${PORT}`);
});
