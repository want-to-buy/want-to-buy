import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { updateRoleSchema, type AuthPayload } from '../validation.js';

const lifetime = 7 * 24 * 60 * 60 * 1000;
const digest = (token: string) => createHash('sha256').update(token).digest('hex');
type Snapshot = { id: string; role: string; passwordHash: string };
type Identity = AuthPayload & { sessionId: string };
declare const verified: unique symbol;
type Proof = { readonly [verified]: true };

export function createSessionService(
  db: PrismaClient,
  mode: 'postgresql' | 'sqlite-test' = 'postgresql',
) {
  const sqlite = mode === 'sqlite-test';
  if (sqlite && process.env.NODE_ENV !== 'test') throw new Error('SQLite sessions require tests');

  // Only an in-process object from verifyCredentials can redeem a snapshot.
  const proofs = new WeakMap<Proof, Snapshot>();

  async function verifyCredentials(email: string, password: string): Promise<Proof | null> {
    if (typeof email !== 'string' || typeof password !== 'string') return null;
    const user = await db.user.findUnique({
      where: { email },
      select: { id: true, role: true, passwordHash: true },
    });
    if (!user || !(await bcrypt.compare(password, user.passwordHash))) return null;
    const proof = Object.freeze({}) as Proof;
    proofs.set(proof, user);
    return proof;
  }

  // SQLite interactive transactions serialize writes. Conflicts abort the entire
  // operation. SQLite role changes must revoke in the same transaction at integration.
  async function lockUser(tx: Prisma.TransactionClient, id: string) {
    if (sqlite) return tx.user.findUnique({ where: { id }, select: { id: true } });
    const [user] = await tx.$queryRaw<
      { id: string }[]
    >`SELECT id FROM public."User" WHERE id = ${id} FOR UPDATE`;
    return user;
  }

  async function createSession(proof: Proof) {
    const snapshot = proofs.get(proof);
    if (!snapshot) return null;
    proofs.delete(proof);
    const token = randomBytes(32).toString('base64url');
    const session = await db.$transaction(async (tx) => {
      if (!(await lockUser(tx, snapshot.id))) return null;
      const current = await tx.user.findUnique({
        where: { id: snapshot.id },
        select: { role: true, passwordHash: true },
      });
      if (
        !current ||
        current.passwordHash !== snapshot.passwordHash ||
        current.role !== snapshot.role ||
        !updateRoleSchema.safeParse(current).success
      )
        return null;
      const createdAt = new Date();
      return tx.session.create({
        data: {
          id: randomUUID(),
          userId: snapshot.id,
          tokenHash: digest(token),
          createdAt,
          expiresAt: new Date(createdAt.getTime() + lifetime),
        },
        select: { id: true, expiresAt: true },
      });
    });
    return session && { sessionId: session.id, expiresAt: session.expiresAt, token };
  }

  async function validateSession(token: unknown): Promise<Identity | null> {
    if (
      typeof token !== 'string' ||
      token.length !== 43 ||
      !/^[A-Za-z0-9_-]+$/.test(token) ||
      Buffer.from(token, 'base64url').toString('base64url') !== token
    )
      return null;
    const hash = digest(token);
    // One statement, one snapshot. No authorization from cached user data.
    type Rows = { sessionId: string; userId: string; role: string; expiresAt: Date }[];
    const [row] = sqlite
      ? await db.$queryRaw<Rows>`SELECT s.id AS "sessionId",s."userId",u.role,s."expiresAt"
          FROM "Session" s JOIN "User" u ON u.id=s."userId"
          WHERE s."tokenHash"=${hash} AND s."revokedAt" IS NULL`
      : await db.$queryRaw<Rows>`SELECT s.id AS "sessionId",s."userId",u.role,s."expiresAt"
          FROM public."Session" s JOIN public."User" u ON u.id=s."userId"
          WHERE s."tokenHash"=${hash} AND s."revokedAt" IS NULL`;
    if (!row || !(row.expiresAt.getTime() > Date.now())) return null;
    const role = updateRoleSchema.safeParse(row);
    return role.success
      ? { sessionId: row.sessionId, userId: row.userId, role: role.data.role }
      : null;
  }

  async function revoke(userId: string, sessionId?: string) {
    if (typeof userId !== 'string' || !userId) return 0;
    return db.$transaction(async (tx) => {
      if (!(await lockUser(tx, userId))) return 0;
      const result = await tx.session.updateMany({
        where: { userId, ...(sessionId === undefined ? {} : { id: sessionId }), revokedAt: null },
        data: { revokedAt: new Date() },
      });
      return result.count;
    });
  }

  return {
    verifyCredentials,
    createSession,
    validateSession,
    revokeSession: (userId: string, sessionId: string) =>
      typeof sessionId === 'string' && sessionId ? revoke(userId, sessionId) : Promise.resolve(0),
    revokeAllSessions: (userId: string) => revoke(userId),
  };
}
