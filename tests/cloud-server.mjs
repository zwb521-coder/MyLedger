// TEST ONLY. Auth is a protocol stub (no real email); database/RLS/RPC execute
// the production migration in actual PostgreSQL. Binds loopback, never deployed.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
const pg = new PGlite(),
  users = new Map(),
  sessions = new Map(),
  recoveryCodes = new Map();
await pg.exec(
  `create role anon;create role authenticated;create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;grant usage on schema auth to anon,authenticated;grant execute on function auth.uid() to anon,authenticated;`,
);
await pg.exec(await readFile('supabase/migrations/202610250001_sync.sql', 'utf8'));
await pg.exec(await readFile('supabase/migrations/202612030001_monthly_rates.sql', 'utf8'));
let previous = Promise.resolve();
function serial(work) {
  const next = previous.then(work);
  previous = next.catch(() => {});
  return next;
}
function token(user) {
  const jwt =
    [
      { alg: 'HS256', typ: 'JWT' },
      {
        sub: user.id,
        exp: Math.floor(Date.now() / 1000) + 3600,
        email: user.email,
        aud: 'authenticated',
        role: 'authenticated',
      },
    ]
      .map((v) => Buffer.from(JSON.stringify(v)).toString('base64url'))
      .join('.') + '.test-signature';
  sessions.set(jwt, user);
  return {
    access_token: jwt,
    refresh_token: jwt,
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user,
  };
}
createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1:4174');
  const json = (status, value) =>
    res
      .writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      .end(JSON.stringify(value));
  try {
    if (url.pathname.startsWith('/auth/v1/') || url.pathname.startsWith('/rest/v1/')) {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const body = raw ? JSON.parse(raw) : {};
      const user = sessions.get(req.headers.authorization?.replace('Bearer ', ''));
      if (url.pathname.startsWith('/auth/v1/')) {
        if (url.pathname.endsWith('/token')) {
          if (url.searchParams.get('grant_type') === 'pkce') {
            const found = recoveryCodes.get(body.auth_code);
            if (!found || typeof body.code_verifier !== 'string' || body.code_verifier.length < 40)
              return json(400, { msg: 'Invalid test PKCE exchange' });
            recoveryCodes.delete(body.auth_code);
            return json(200, token(found));
          }
          if (url.searchParams.get('grant_type') === 'refresh_token') {
            const found = sessions.get(body.refresh_token);
            return json(found ? 200 : 400, found ? token(found) : { msg: 'Invalid refresh token' });
          }
          if (body.password === 'wrong-password')
            return json(400, { code: 'invalid_credentials', msg: 'Invalid login credentials' });
          let next = users.get(body.email);
          if (!next) {
            next = {
              id: randomUUID(),
              email: body.email,
              aud: 'authenticated',
              role: 'authenticated',
              email_confirmed_at: new Date().toISOString(),
              created_at: new Date().toISOString(),
              app_metadata: { provider: 'email' },
              user_metadata: {},
            };
            users.set(body.email, next);
            await serial(async () => {
              await pg.exec('reset role');
              await pg.query('insert into auth.users(id) values($1)', [next.id]);
            });
          }
          return json(200, token(next));
        }
        if (url.pathname.endsWith('/signup'))
          return json(200, { id: randomUUID(), email: body.email, identities: [] });
        if (url.pathname.endsWith('/recover')) {
          if (users.has(body.email)) recoveryCodes.set(body.email, users.get(body.email));
          return json(200, {});
        }
        if (url.pathname.endsWith('/logout')) return json(200, {});
        if (url.pathname.endsWith('/user'))
          return json(user ? 200 : 401, user ?? { msg: 'Auth session missing' });
        return json(400, { msg: 'Unsupported test auth request' });
      }
      return await serial(async () => {
        await pg.exec(`reset role;set role ${user ? 'authenticated' : 'anon'}`);
        await pg.query("select set_config('request.jwt.claim.sub',$1,false)", [user?.id ?? '']);
        let result;
        if (url.pathname.endsWith('/rpc/qj_ensure_ledger'))
          result = await pg.query('select qj_ensure_ledger() value');
        else if (url.pathname.endsWith('/rpc/qj_pull'))
          result = await pg.query('select qj_pull($1,$2,$3) value', [
            body.p_ledger,
            body.p_cursor,
            body.p_limit,
          ]);
        else if (url.pathname.endsWith('/rpc/qj_push'))
          result = await pg.query('select qj_push($1,$2,$3::jsonb) value', [
            body.p_ledger,
            body.p_operation,
            JSON.stringify(body.p_changes),
          ]);
        else if (url.pathname.endsWith('/qj_entities')) {
          const result = await pg.query(
            'select entity_key,kind,entity_id,body,server_version from qj_entities where ledger_id=$1 and entity_key>$2 order by entity_key limit $3',
            [
              url.searchParams.get('ledger_id')?.slice(3),
              url.searchParams.get('entity_key')?.slice(3) ?? '',
              Number(url.searchParams.get('limit') ?? 200),
            ],
          );
          return json(200, result.rows);
        } else return json(404, { message: 'Test endpoint not found' });
        return json(200, result.rows[0].value);
      });
    }
    let path = decodeURIComponent(url.pathname);
    if (path.startsWith('/nested/')) path = path.slice(7);
    if (path.endsWith('/')) path += 'index.html';
    const root = resolve('dist-cloud-test'),
      file = resolve(root, '.' + path);
    if (!file.startsWith(root + sep)) return res.writeHead(403).end();
    const content = await readFile(file);
    res
      .writeHead(200, {
        'Content-Type':
          {
            '.html': 'text/html',
            '.js': 'text/javascript',
            '.css': 'text/css',
            '.svg': 'image/svg+xml',
            '.webmanifest': 'application/manifest+json',
            '.png': 'image/png',
            '.json': 'application/json',
          }[extname(file)] ?? 'application/octet-stream',
        'Cache-Control': 'no-store',
      })
      .end(content);
  } catch (error) {
    json(error.code === '42501' ? 401 : 400, {
      message: error.message,
      code: error.code ?? 'test_error',
    });
  }
}).listen(4174, '127.0.0.1');
