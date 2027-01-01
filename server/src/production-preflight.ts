import type { PrismaClient } from '@prisma/client';

// One catalog snapshot. No application rows or migration history are read.
export async function preflight(db: PrismaClient) {
  const result = await db.$queryRaw<{ ready: boolean }[]>`
 WITH expected(tbl, writable, cols) AS (VALUES
 ('User','role','id email passwordHash name role createdAt'),
 ('Ad','isFulfilled','id title description category budget contact location urgency isFulfilled createdAt authorId'),
 ('Review','','id rating comment createdAt authorId targetId adId'),
 ('Notification','isRead','id title message createdAt isRead userId'),
 ('Session','revokedAt','id tokenHash userId createdAt expiresAt revokedAt'),
 ('_prisma_migrations','','')
 ), objects AS (
 SELECT c.oid,c.relowner, e.*, e.tbl <> '_prisma_migrations' AS app
 FROM pg_catalog.pg_class c JOIN expected e ON c.relname=e.tbl
 WHERE c.relnamespace='public'::regnamespace AND c.relkind='r' AND NOT c.relrowsecurity
 ), cols AS (
 SELECT o.*, a.attname::text AS col,a.attnum
 FROM objects o JOIN pg_catalog.pg_attribute a ON a.attrelid=o.oid
 WHERE a.attnum>0 AND NOT a.attisdropped
 )
 SELECT current_database()='want_to_buy' AND current_user='wtb_api' AND session_user=current_user
 AND current_schema()='public' AND current_setting('server_version_num')::int/10000=18
 AND inet_server_port()=5432
 AND NOT pg_is_in_recovery() AND current_setting('transaction_read_only')='off'
 AND EXISTS (SELECT FROM pg_catalog.pg_roles r WHERE rolname=current_user AND rolcanlogin
 AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls OR rolinherit)
 AND NOT EXISTS(SELECT FROM pg_catalog.pg_auth_members WHERE member=r.oid)
 AND NOT EXISTS(SELECT FROM pg_catalog.pg_shdepend WHERE refclassid='pg_authid'::regclass AND refobjid=r.oid AND deptype='o'))
 AND has_database_privilege(current_database(),'CONNECT')
 AND NOT has_database_privilege(current_database(),'CREATE,TEMP,CONNECT WITH GRANT OPTION')
 AND NOT EXISTS(SELECT FROM pg_catalog.pg_database WHERE datname<>current_database() AND datallowconn
 AND has_database_privilege(oid,'CONNECT'))
 AND has_schema_privilege('public','USAGE') AND NOT has_schema_privilege('public','USAGE WITH GRANT OPTION')
 AND NOT EXISTS(SELECT FROM pg_catalog.pg_namespace WHERE has_schema_privilege(oid,'CREATE'))
 AND (SELECT count(*)=6 AND count(DISTINCT relowner)=1 FROM objects)
 AND NOT EXISTS(SELECT FROM objects o JOIN pg_catalog.pg_roles r ON r.oid=o.relowner
 WHERE r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolreplication)
 AND NOT EXISTS(SELECT FROM pg_catalog.pg_proc p WHERE p.pronamespace='public'::regnamespace
 AND p.proowner NOT IN (SELECT relowner FROM objects))
 AND NOT EXISTS(SELECT FROM pg_catalog.pg_class WHERE relnamespace='public'::regnamespace
 AND relkind IN ('r','p','m','v','f','S') AND oid NOT IN (SELECT oid FROM objects))
 AND NOT EXISTS(SELECT FROM objects o CROSS JOIN LATERAL unnest(string_to_array(o.cols,' ')) AS wanted(key)
 WHERE o.app AND NOT EXISTS(SELECT FROM cols c WHERE c.oid=o.oid AND c.col=wanted.key))
 AND NOT EXISTS(SELECT FROM cols c WHERE app AND NOT (col=ANY(string_to_array(c.cols,' '))))
 AND NOT EXISTS(SELECT FROM objects CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN']) p(priv)
 WHERE has_table_privilege(oid,priv) IS DISTINCT FROM
 ((app AND priv IN ('SELECT','INSERT')) OR (tbl='Ad' AND priv='DELETE'))
 OR has_table_privilege(oid,priv||' WITH GRANT OPTION') IS NOT FALSE)
 AND NOT EXISTS(SELECT FROM cols CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','REFERENCES']) p(priv)
 WHERE has_column_privilege(oid,attnum,priv) IS DISTINCT FROM
 ((app AND priv IN ('SELECT','INSERT')) OR (priv='UPDATE' AND col=writable))
 OR has_column_privilege(oid,attnum,priv||' WITH GRANT OPTION') IS NOT FALSE)
 AND (SELECT count(*)=2 FROM pg_catalog.pg_proc WHERE pronamespace='public'::regnamespace)
 AND (SELECT count(*)=2 FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_proc f ON f.oid=t.tgfoid
 JOIN objects o ON o.oid=t.tgrelid
 WHERE t.tgenabled='O' AND NOT t.tgisinternal AND NOT f.prosecdef
 AND f.pronamespace='public'::regnamespace AND f.proname=t.tgname
 AND 'search_path=pg_catalog'=ANY(f.proconfig) AND NOT has_function_privilege(f.oid,'EXECUTE')
 AND ((o.tbl='User' AND t.tgtype=17 AND t.tgname='revoke_sessions_on_role_change')
 OR (o.tbl='Session' AND t.tgtype=19 AND t.tgname='prevent_session_revocation_change')))
 AND (SELECT count(*)=6 FROM pg_catalog.pg_constraint WHERE convalidated AND contype='f'
 AND conrelid IN (SELECT oid FROM objects) AND conname IN ('Ad_authorId_fkey','Review_authorId_fkey',
 'Review_targetId_fkey','Review_adId_fkey','Notification_userId_fkey','Session_userId_fkey'))
 AND (SELECT count(*)=9 FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class c ON c.oid=i.indexrelid
 WHERE i.indisvalid AND i.indisready AND i.indrelid IN (SELECT oid FROM objects WHERE app)
 AND c.relname IN ('User_pkey','Ad_pkey','Review_pkey','Notification_pkey','Session_pkey','User_email_key',
 'Session_tokenHash_key','Session_userId_revokedAt_idx','Session_expiresAt_idx')) AS ready`;
  if (result.length !== 1 || result[0].ready !== true)
    throw new Error('Database preflight refused');
}
