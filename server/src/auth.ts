import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { PrismaClient } from '@prisma/client';
import { getJwtSecret } from './config.js';
import { loginSchema, registerSchema } from './validation.js';

const router = Router();
const prisma = new PrismaClient();

router.post('/register', async (req, res) => {
  try {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      return res
        .status(400)
        .json({ error: 'Некорректные данные', details: parsed.error.flatten() });
    }
    const { email, password, name, role } = parsed.data;

    const existingUser = await prisma.user.findUnique({ where: { email } });
    if (existingUser) {
      return res.status(409).json({ error: 'Пользователь с таким email уже существует' });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const finalRole = role === 'SUPPLIER' ? 'SUPPLIER' : 'CUSTOMER';

    const user = await prisma.user.create({
      data: { email, passwordHash, name, role: finalRole },
    });

    const token = jwt.sign({ userId: user.id, role: user.role }, getJwtSecret(), {
      expiresIn: '7d',
      algorithm: 'HS256',
    });

    res.status(201).json({
      token,
      user: { id: user.id, email: user.email, name: user.name, role: user.role },
    });
  } catch (error) {
    console.error('[auth.register]', error);
    res.status(500).json({ error: 'Ошибка при регистрации' });
  }
});

router.post('/login', async (req, res) => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Некорректные данные' });
    }
    const { email, password } = parsed.data;

    const user = await prisma.user.findUnique({ where: { email } });
    if (!user) {
      return res.status(401).json({ error: 'Неверный email или пароль' });
    }

    const isValid = await bcrypt.compare(password, user.passwordHash);
    if (!isValid) {
      return res.status(401).json({ error: 'Неверный email или пароль' });
    }

    const token = jwt.sign({ userId: user.id, role: user.role }, getJwtSecret(), {
      expiresIn: '7d',
      algorithm: 'HS256',
    });

    res.json({
      token,
      user: { id: user.id, email: user.email, name: user.name, role: user.role },
    });
  } catch (error) {
    console.error('[auth.login]', error);
    res.status(500).json({ error: 'Ошибка при входе' });
  }
});

export default router;
