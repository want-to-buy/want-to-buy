import { z } from 'zod';

export const registerSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(6).max(200),
  name: z.string().trim().min(1).max(120),
  role: z.enum(['CUSTOMER', 'SUPPLIER']).optional(),
});

export const loginSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(1).max(200),
});

export const createAdSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().min(1).max(5000),
  category: z.enum([
    'electronics',
    'transport',
    'realty',
    'clothing',
    'books',
    'sports',
    'pets',
    'services',
    'other',
  ]),
  budget: z.string().trim().min(1).max(100),
  contact: z.string().trim().min(1).max(200),
  location: z.string().trim().min(1).max(200),
  urgency: z.enum(['low', 'medium', 'high']),
});

export const createReviewSchema = z.object({
  rating: z.number().int().min(1).max(5),
  comment: z.string().trim().max(2000).optional().nullable(),
  targetId: z.string().min(1),
  adId: z.string().min(1).optional().nullable(),
});

const roleSchema = z.enum(['USER', 'ADMIN', 'CUSTOMER', 'SUPPLIER']);

export type Principal = { userId: string; role: z.infer<typeof roleSchema> };

export const updateRoleSchema = z.object({
  role: roleSchema,
});

export const broadcastSchema = z.object({
  title: z.string().trim().min(1).max(200),
  message: z.string().trim().min(1).max(2000),
});
