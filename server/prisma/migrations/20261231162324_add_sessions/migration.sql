BEGIN;

-- CreateTable
CREATE TABLE "Session" (
    "id" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Session_tokenHash_key" ON "Session"("tokenHash");

-- CreateIndex
CREATE INDEX "Session_userId_revokedAt_idx" ON "Session"("userId", "revokedAt");

-- CreateIndex
CREATE INDEX "Session_expiresAt_idx" ON "Session"("expiresAt");

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Revoke sessions in the same transaction as the role change.
CREATE FUNCTION public.revoke_sessions_on_role_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $$
BEGIN
    UPDATE public."Session"
    SET "revokedAt" = clock_timestamp() AT TIME ZONE 'UTC'
    WHERE "userId" = NEW."id" AND "revokedAt" IS NULL;
    RETURN NEW;
END;
$$;

CREATE TRIGGER revoke_sessions_on_role_change
AFTER UPDATE ON public."User"
FOR EACH ROW
WHEN (OLD."role" IS DISTINCT FROM NEW."role")
EXECUTE FUNCTION public.revoke_sessions_on_role_change();

CREATE FUNCTION public.prevent_session_revocation_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $$
BEGIN
    RAISE EXCEPTION 'Session revocation is immutable' USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER prevent_session_revocation_change
BEFORE UPDATE ON public."Session"
FOR EACH ROW
WHEN (OLD."revokedAt" IS NOT NULL AND NEW."revokedAt" IS DISTINCT FROM OLD."revokedAt")
EXECUTE FUNCTION public.prevent_session_revocation_change();

COMMIT;
