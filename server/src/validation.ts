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

export const jwtPayloadSchema = z
  .object({
    userId: z
      .string()
      .regex(/^\S+$/)
      .refine((id) => !id.includes('\0')),
    role: roleSchema,
    iat: z.number().int().positive(),
    exp: z.number().int().positive(),
  })
  .refine(({ iat, exp }) => {
    const now = Math.floor(Date.now() / 1000);
    return iat <= now && exp > now;
  });

export type AuthPayload = Pick<z.infer<typeof jwtPayloadSchema>, 'userId' | 'role'>;

export const updateRoleSchema = z.object({
  role: roleSchema,
});

export const broadcastSchema = z.object({
  title: z.string().trim().min(1).max(200),
  message: z.string().trim().min(1).max(2000),
});
