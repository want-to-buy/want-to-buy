import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { updateRoleSchema, type AuthPayload } from '../validation.js';

const lifetime = 7 * 24 * 60 * 60 * 1000;
const digest = (token: string) => createHash('sha256').update(token).digest('hex');
type Snapshot = { verifiedAt: number; id: string; role: string; passwordHash: string };
type Identity = AuthPayload & { sessionId: string };
declare const verified: unique symbol;
type Proof = { readonly [verified]: true };

export class AccessDenied extends Error {
  constructor(readonly status: 401 | 403) {
    super('Access denied');
  }
}

export type Policy = { admin?: boolean; targetUser?: string; ad?: string; notice?: string };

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
    proofs.set(proof, { ...user, verifiedAt: performance.now() });
    return proof;
  }

  async function lockUser(tx: Prisma.TransactionClient, id: string) {
    if (sqlite) return tx.user.findUnique({ where: { id }, select: { id: true } });
    const [user] = await tx.$queryRaw<
      { id: string }[]
    >`SELECT id FROM public."User" WHERE id = ${id} FOR NO KEY UPDATE`;
    return user;
  }

  const safeUser = { id: true, name: true, email: true, role: true } as const;
  const fresh = (snapshot: Snapshot) => performance.now() - snapshot.verifiedAt < 60000;

  async function issue(tx: Prisma.TransactionClient, userId: string, previous: Identity | null) {
    const createdAt = new Date();
    const token = randomBytes(32).toString('base64url');
    const session = await tx.session.create({
      data: {
        id: randomUUID(),
        userId,
        tokenHash: digest(token),
        createdAt,
        expiresAt: new Date(createdAt.getTime() + lifetime),
      },
      select: { id: true, expiresAt: true },
    });
    if (previous)
      await tx.session.updateMany({
        where: { id: previous.sessionId, userId: previous.userId, revokedAt: null },
        data: { revokedAt: createdAt },
      });
    return { sessionId: session.id, expiresAt: session.expiresAt, token };
  }

  async function redeem(proof: Proof, oldToken?: unknown) {
    const snapshot = proofs.get(proof);
    if (!snapshot) return null;
    proofs.delete(proof);
    if (!fresh(snapshot)) return null;
    const previous = await validateSession(oldToken);
    return db.$transaction(async (tx) => {
      // Account switches lock both owners in stable order before touching sessions.
      const ids = new Set([snapshot.id, previous?.userId ?? snapshot.id]);
      for (const id of [...ids].sort()) {
        if (!(await lockUser(tx, id)) && id === snapshot.id) return null;
      }
      if (!fresh(snapshot)) return null;
      const current = await tx.user.findUnique({
        where: { id: snapshot.id },
        select: { ...safeUser, passwordHash: true },
      });
      if (
        !current ||
        current.passwordHash !== snapshot.passwordHash ||
        current.role !== snapshot.role ||
        !updateRoleSchema.safeParse(current).success ||
        !fresh(snapshot)
      )
        return null;
      const { id, name, email, role } = current;
      return { user: { id, name, email, role }, session: await issue(tx, id, previous) };
    });
  }

  async function createSession(proof: Proof) {
    return (await redeem(proof))?.session ?? null;
  }

  async function login(email: string, password: string, oldToken?: unknown) {
    const proof = await verifyCredentials(email, password);
    return proof ? redeem(proof, oldToken) : null;
  }

  async function register(
    input: { email: string; name: string; password: string; role?: 'CUSTOMER' | 'SUPPLIER' },
    oldToken?: unknown,
  ) {
    const passwordHash = await bcrypt.hash(input.password, 10);
    const previous = await validateSession(oldToken);
    return db.$transaction(async (tx) => {
      if (previous) await lockUser(tx, previous.userId);
      const user = await tx.user.create({
        data: {
          email: input.email,
          name: input.name,
          passwordHash,
          role: input.role === 'SUPPLIER' ? 'SUPPLIER' : 'CUSTOMER',
        },
        select: safeUser,
      });
      return { user, session: await issue(tx, user.id, previous) };
    });
  }

  async function setRole(tx: Prisma.TransactionClient, id: string, role: AuthPayload['role']) {
    const previous = await tx.user.findUnique({ where: { id }, select: { role: true } });
    if (!previous) return null;
    const user = await tx.user.update({ where: { id }, data: { role }, select: safeUser });
    // PostgreSQL performs the same revocation in its existing trigger.
    if (sqlite && previous.role !== role)
      await tx.session.updateMany({
        where: { userId: id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    return user;
  }
  async function changeRole(id: string, role: AuthPayload['role']) {
    return db.$transaction(async (tx) => {
      await lockUser(tx, id);
      return setRole(tx, id, role);
    });
  }

  async function validateSession(
    token: unknown,
    dbClient: Prisma.TransactionClient = db,
  ): Promise<Identity | null> {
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
      ? await dbClient.$queryRaw<Rows>`SELECT s.id AS "sessionId",s."userId",u.role,s."expiresAt"
          FROM "Session" s JOIN "User" u ON u.id=s."userId"
          WHERE s."tokenHash"=${hash} AND s."revokedAt" IS NULL`
      : await dbClient.$queryRaw<Rows>`SELECT s.id AS "sessionId",s."userId",u.role,s."expiresAt"
          FROM public."Session" s JOIN public."User" u ON u.id=s."userId"
          WHERE s."tokenHash"=${hash} AND s."revokedAt" IS NULL`;
    if (!row || !(row.expiresAt.getTime() > Date.now())) return null;
    const role = updateRoleSchema.safeParse(row);
    return role.success
      ? { sessionId: row.sessionId, userId: row.userId, role: role.data.role }
      : null;
  }

  // All writers lock users in JS lexical order. NO KEY UPDATE excludes other
  // writers but permits FK KEY SHARE (reviews and broadcast recipients).
  async function authorized<T>(
    token: unknown,
    policy: Policy,
    action: (tx: Prisma.TransactionClient, auth: Identity) => Promise<T>,
  ) {
    return db.$transaction(async (tx) => {
      const hint = await validateSession(token, tx);
      if (!hint) throw new AccessDenied(401);
      const { userId, sessionId } = hint;
      for (const id of [...new Set([userId, policy.targetUser ?? userId])].sort()) {
        if (!(await lockUser(tx, id)) && id === userId) throw new AccessDenied(401);
      }
      if (!sqlite) {
        await tx.$queryRaw`SELECT id FROM public."Session" WHERE id=${sessionId} AND "userId"=${userId} FOR UPDATE`;
        if (policy.ad)
          await tx.$queryRaw`SELECT id FROM public."Ad" WHERE id=${policy.ad} FOR UPDATE`;
        if (policy.notice)
          await tx.$queryRaw`SELECT id FROM public."Notification" WHERE id=${policy.notice} FOR UPDATE`;
      }
      // Re-read the cookie binding and role after waiting, not at transaction start.
      const current = await validateSession(token, tx);
      if (!current || current.userId !== userId || current.sessionId !== sessionId)
        throw new AccessDenied(401);
      if (policy.admin && current.role !== 'ADMIN') throw new AccessDenied(403);
      const { expiresAt } = await tx.session.findUniqueOrThrow({
        where: { id: sessionId },
        select: { expiresAt: true },
      });
      if (expiresAt.getTime() <= Date.now()) throw new AccessDenied(401);
      const result = await action(tx, current);
      // Roll back late writes, even if an implicit FK wait crossed expiry.
      if (expiresAt.getTime() <= Date.now()) throw new AccessDenied(401);
      return result;
    });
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
    register,
    login,
    changeRole,
    setRole,
    authorized,
    verifyCredentials,
    createSession,
    validateSession,
    revokeSession: (userId: string, sessionId: string) =>
      typeof sessionId === 'string' && sessionId ? revoke(userId, sessionId) : Promise.resolve(0),
    revokeAllSessions: (userId: string) => revoke(userId),
  };
}
