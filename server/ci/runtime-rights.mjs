import assert from 'node:assert/strict';

// Independent of the grants. Enumerate physical columns, including future additions.
const writable = {
  User: 'role',
  Ad: 'isFulfilled',
  Review: null,
  Notification: 'isRead',
  Session: 'revokedAt',
  _prisma_migrations: null,
};
const quote = (value) => '"' + value.replaceAll('"', '""') + '"';

export async function verifyRuntime(db, sql, { app, database, seed, migrator, bootstrap }) {
  assert.match(app, /^api_[0-9a-f]{20}$/);
  assert.equal(database, 'wtb_test_' + app.slice(4));
  assert.deepEqual(
    await db.$queryRaw`SELECT current_database()::text AS db,current_user::text AS actor,session_user::text AS login`,
    [{ db: database, actor: app, login: app }],
  );
  // Bootstrap reads only catalogs and a fingerprint for the independent oracle.
  const check = (query, label) => assert.equal(sql(query), 't', label);
  check(
    `SELECT rolcanlogin AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls OR rolinherit)
    AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member=r.oid)
    AND NOT EXISTS (SELECT FROM pg_roles x WHERE x.oid<>r.oid AND pg_has_role(r.oid,x.oid,'SET'))
    AND NOT EXISTS (SELECT FROM pg_shdepend WHERE refclassid='pg_authid'::regclass AND refobjid=r.oid AND deptype='o')
    FROM pg_roles r WHERE rolname='${app}'`,
    'login, attributes, memberships, ownership',
  );
  check(
    `SELECT bool_and(has_database_privilege('${app}',oid,'CONNECT')=(datname=current_database())
    AND NOT has_database_privilege('${app}',oid,'CREATE,CONNECT WITH GRANT OPTION')
    AND (datname<>current_database() OR NOT has_database_privilege('${app}',oid,'TEMP')))
    FROM pg_database`,
    'only target database',
  );
  check(
    `SELECT has_schema_privilege('${app}','public','USAGE') AND NOT has_schema_privilege('${app}','public','USAGE WITH GRANT OPTION')
    AND NOT EXISTS (SELECT FROM pg_namespace WHERE has_schema_privilege('${app}',oid,'CREATE'))`,
    'schema',
  );
  check(
    `SELECT count(*)=2 AND bool_and(NOT prosecdef AND prorettype='trigger'::regtype
    AND 'search_path=pg_catalog'=ANY(proconfig)
    AND NOT has_function_privilege('${app}',oid,'EXECUTE'))
    FROM pg_proc WHERE pronamespace='public'::regnamespace`,
    'invoker triggers without direct EXECUTE',
  );
  // Effective permission functions include PUBLIC and inherited privileges.
  const tables = sql(`SELECT relname FROM pg_class WHERE relnamespace='public'::regnamespace
     AND relkind IN ('r','p','v','m','f','S') ORDER BY relname`).split('\n');
  assert.deepEqual(tables.sort(), Object.keys(writable).sort());
  const denied = [];
  const digest = () =>
    sql(
      tables
        .map(
          (name) =>
            `SELECT encode(sha256(convert_to(jsonb_agg(to_jsonb(t) ORDER BY id)::text,'UTF8')),'hex') FROM public.${quote(name)} t`,
        )
        .join(';'),
    );
  const before = digest();
  assert.equal(before.split('\n').length, tables.length);
  for (const name of tables) {
    const table = 'public.' + quote(name);
    const history = name === '_prisma_migrations';
    check(`SELECT EXISTS(SELECT FROM ${table})`, 'nonempty ' + name);
    check(
      `SELECT bool_and(has_table_privilege('${app}','${table}',priv)=
      (priv IN ('SELECT','INSERT') AND ${!history} OR priv='DELETE' AND ${name === 'Ad'})
      AND NOT has_table_privilege('${app}','${table}',priv||' WITH GRANT OPTION'))
      FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN']) AS p(priv)`,
      name,
    );
    const columns = sql(
      `SELECT attname FROM pg_attribute WHERE attrelid='${table}'::regclass AND attnum>0 AND NOT attisdropped ORDER BY attnum`,
    ).split('\n');
    if (writable[name]) assert.ok(columns.includes(writable[name]));
    check(
      `SELECT bool_and(has_column_privilege('${app}',attrelid,attnum,priv)=
      ((priv IN ('SELECT','INSERT') AND ${!history}) OR (priv='UPDATE' AND attname='${writable[name] ?? ''}'))
      AND NOT has_column_privilege('${app}',attrelid,attnum,priv||' WITH GRANT OPTION'))
      FROM pg_attribute CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','REFERENCES']) AS p(priv)
      WHERE attrelid='${table}'::regclass AND attnum>0 AND NOT attisdropped`,
      name + ' columns',
    );
    // Even a self-assignment on a populated table must be rejected before row triggers.
    for (const col of columns)
      if (col !== writable[name]) denied.push(`UPDATE ${table} SET ${quote(col)}=${quote(col)}`);
    if (name !== 'Ad') denied.push('DELETE FROM ' + table);
    denied.push('TRUNCATE ' + table + ' CASCADE');
  }
  denied.push(
    'CREATE SCHEMA denied_schema',
    'CREATE TABLE public.denied_table (id int)',
    'CREATE TEMP TABLE denied_temp (id int)',
    'CREATE ROLE denied_role',
    'ALTER TABLE public."User" ADD COLUMN denied int',
    'INSERT INTO public._prisma_migrations DEFAULT VALUES',
    'SELECT * FROM public._prisma_migrations',
    ...[bootstrap, migrator, seed].map((role) => 'SET ROLE ' + quote(role)),
  );
  for (const statement of denied) {
    // Roll back even an unexpected success. Never accept constraint or syntax errors.
    await assert.rejects(
      db.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(statement);
        assert.fail('unexpected SQL success');
      }),
      (error) => error.code === 'P2010' && error.meta?.code === '42501',
      statement,
    );
    assert.ok(digest() === before, 'rows changed after ' + statement);
  }
  console.log(
    'Runtime ACL, ownership, roles, invoker functions and ' +
      denied.length +
      ' denials SQLSTATE 42501 with unchanged rows OK',
  );
}
