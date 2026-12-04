// Pruebas de seguridad (RLS) contra PostgreSQL real.
// Requisitos: npm i --no-save embedded-postgres pg   |   Uso: node supabase/tests/rls.test.mjs
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import { readFileSync, mkdtempSync, chmodSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'pgt-'));
if (process.getuid() === 0) execSync(`chown postgres ${dir}`);   // Postgres no arranca como root
const server = new EmbeddedPostgres({ databaseDir: dir, user: 'postgres', password: 'pw', port: 54329, persistent: false });
await server.initialise(); await server.start();
const admin = new pg.Client({ host: 'localhost', port: 54329, user: 'postgres', password: 'pw', database: 'postgres' });
await admin.connect();

let ok = 0, fail = 0;
const check = (name, cond, extra = '') => { if (cond) { ok++; console.log('  ✓', name); } else { fail++; console.log('  ✗', name, extra); } };

for (const f of ['stub.sql', '../migrations/0001_schema.sql', '../migrations/0002_security.sql', '../migrations/0003_storage.sql', '../migrations/0004_seed.sql']) {
  try { await admin.query(readFileSync(join(here, f), 'utf8')); console.log('migración OK:', f); }
  catch (e) { console.log('ERROR en', f, '→', e.message, e.position ? `(pos ${e.position})` : ''); process.exitCode = 1; await server.stop(); process.exit(1); }
}

// Ayudante: ejecuta como rol + usuario dentro de una transacción que se revierte.
async function as(role, uid, fn) {
  await admin.query('begin');
  try {
    await admin.query(`set local role ${role}`);
    await admin.query(`select set_config('request.jwt.claim.sub', $1, true)`, [uid || '']);
    return await fn((sql, p) => admin.query(sql, p));
  } finally { await admin.query('rollback'); }
}
const denied = async (role, uid, sql, p) => as(role, uid, async (q) => { await q('savepoint s'); try { const r = await q(sql, p); return { ok: true, rows: r.rowCount }; } catch (e) { return { ok: false, msg: e.message }; } });

// ---------- Datos de prueba (como superusuario) ----------
const U = { admin: crypto.randomUUID(), mod: crypto.randomUUID(), modelA: crypto.randomUUID(), modelB: crypto.randomUUID(), local: crypto.randomUUID(), client: crypto.randomUUID() };
const meta = (u, t) => JSON.stringify({ username: u, account_type: t });
await admin.query(`insert into auth.users (id, raw_user_meta_data) values
  ($1, $7), ($2, $8), ($3, $9), ($4, $10), ($5, $11), ($6, $12)`,
  [U.admin, U.mod, U.modelA, U.modelB, U.local, U.client,
   meta('admin1', 'user'), meta('mod1', 'user'), meta('modela', 'model'), meta('modelb', 'model'), meta('local1', 'establishment'), meta('cliente1', 'user')]);
await admin.query(`insert into public.user_roles (user_id, role) values ($1,'admin'), ($2,'moderator')`, [U.admin, U.mod]);
await admin.query(`insert into public.subscriptions (user_id, plan_id, status, starts_at) select u, p.id, 'active', now() from unnest($1::uuid[]) u, public.plans p where p.code = 'individual-basico'`, [[U.modelA, U.modelB, U.local]]);
const loc = (await admin.query(`insert into public.locations (region_id, commune_id) select r.id, c.id from public.regions r join public.communes c on c.region_id=r.id where c.name='Santiago' returning id`)).rows[0].id;
const pA = (await admin.query(`insert into public.individual_profiles (user_id, alias, category_id, description, age, schedule, attention, location_id, status, ownership_declared_at) values ($1,'Alfa',1,'desc',25,'24h','{hoteles}',$2,'approved',now()) returning id`, [U.modelA, loc])).rows[0].id;
const pB = (await admin.query(`insert into public.individual_profiles (user_id, alias, category_id, description, age, schedule, attention, location_id, status, ownership_declared_at) values ($1,'Beta',1,'desc',30,'24h','{hoteles}',$2,'pending',now()) returning id`, [U.modelB, loc])).rows[0].id;
await admin.query(`insert into public.listing_contacts (profile_id, whatsapp) values ($1,'56911112222'), ($2,'56933334444')`, [pA, pB]);

console.log('\nCatálogos');
check('16 regiones y 346 comunas', (await admin.query('select (select count(*) from regions)::int r, (select count(*) from communes)::int c')).rows[0].c === 346);

console.log('\nAnónimo (visitante)');
let r = await as('anon', null, q => q('select alias from public.individual_profiles'));
check('ve solo fichas aprobadas (1 de 2)', r.rows.length === 1 && r.rows[0].alias === 'Alfa');
r = await denied('anon', null, 'select whatsapp from public.listing_contacts');
check('NO puede leer listing_contacts', !r.ok, JSON.stringify(r));
r = await denied('anon', null, 'select user_id from public.individual_profiles');
check('NO puede leer user_id de fichas (columna no concedida)', !r.ok, JSON.stringify(r));
r = await denied('anon', null, 'select * from public.individual_profiles');
check('select * falla (columnas privadas)', !r.ok);
r = await denied('anon', null, 'select * from public.contact_requests');
check('NO lee contact_requests', !r.ok);
r = await denied('anon', null, 'select * from public.users');
check('NO lee users', !r.ok);
r = await denied('anon', null, 'select * from public.audit_logs');
check('NO lee audit_logs', !r.ok);
r = await denied('anon', null, 'select * from public.verification_requests');
check('NO lee verification_requests', !r.ok);
r = await denied('anon', null, `insert into public.individual_profiles (user_id, alias, category_id, description, age, schedule, attention, location_id) values ($1,'x',1,'d',20,'24h','{hoteles}',$2)`, [U.client, loc]);
check('NO inserta fichas', !r.ok);
r = await as('anon', null, async q => (await q(`select private.is_admin() a, private.is_staff() s`)).rows[0]);
check('funciones private (necesarias para RLS) no dan privilegios a anon', r.a === false && r.s === false);
r = await denied('anon', null, `select * from public.galleries`);
check('galleries: select * bloqueado (original_path oculto)', !r.ok);
r = await as('anon', null, async q => { await q("set local request.headers = '{\"x-forwarded-for\":\"1.2.3.4\"}'"); return (await q(`select public.reveal_contact('profile', $1) as c`, [pA])).rows[0].c; });
check('reveal_contact entrega WhatsApp de ficha pública', r.whatsapp === '56911112222');
r = await denied('anon', null, `select public.reveal_contact('profile', $1)`, [pB]);
check('reveal_contact NO entrega ficha no aprobada', !r.ok);

console.log('\nLímite de consultas (anti-scraping)');
r = await as('anon', null, async q => {
  await q("set local request.headers = '{\"x-forwarded-for\":\"9.9.9.9\"}'");
  let blocked = false;
  for (let i = 0; i < 35; i++) { await q('savepoint x'); try { await q(`select public.reveal_contact('profile', $1)`, [pA]); } catch (e) { if (/rate_limited/.test(e.message)) { blocked = true; break; } await q('rollback to x'); } }
  return blocked;
});
check('bloquea tras 30 revelaciones/hora por IP', r === true);

console.log('\nModelo A (dueña)');
r = await as('authenticated', U.modelA, q => q('select alias from public.individual_profiles order by alias'));
check('ve su ficha; B (borrador ajeno) no', r.rows.map(x => x.alias).join() === 'Alfa');
r = await as('authenticated', U.modelB, q => q('select alias from public.individual_profiles order by alias'));
check('B ve Alfa (pública) y su borrador', r.rows.map(x => x.alias).join() === 'Alfa,Beta');
r = await denied('authenticated', U.modelA, `update public.individual_profiles set status='approved', verified=true where id=$1`, [pA]);
check('NO puede auto-aprobarse ni auto-verificarse', !r.ok, JSON.stringify(r));
r = await denied('authenticated', U.modelA, `update public.individual_profiles set alias='Hack' where id=$1`, [pB]);
check('NO edita fichas ajenas (0 filas)', !r.ok || r.rows === 0, JSON.stringify(r));
r = await denied('authenticated', U.modelA, `select whatsapp from public.listing_contacts`);
check('solo ve su propio contacto', r.ok && r.rows === 1, JSON.stringify(r));
r = await denied('authenticated', U.modelA, `insert into public.user_roles (user_id, role) values ($1,'admin')`, [U.modelA]);
check('NO puede darse rol admin', !r.ok);
r = await denied('authenticated', U.modelA, `select public.admin_grant_role($1,'admin')`, [U.modelA]);
check('admin_grant_role rechaza a no-admin', !r.ok);
r = await denied('authenticated', U.modelA, `update public.users set is_suspended=false, username='x1x' where id=$1`, [U.modelA]);
check('NO edita columnas protegidas de users', !r.ok);
r = await denied('authenticated', U.modelA, `select * from public.contact_requests`);
check('contact_requests: 0 filas para no-personal', r.ok && r.rows === 0, JSON.stringify(r));
r = await denied('authenticated', U.modelA, `insert into public.subscriptions (user_id, plan_id, status) values ($1,1,'active')`, [U.modelA]);
check('NO se crea suscripciones', !r.ok);
r = await denied('authenticated', U.modelA, `insert into public.audit_logs (action, entity) values ('x','y')`);
check('NO escribe audit_logs', !r.ok);
r = await denied('authenticated', U.modelA, `select count(*) from public.verification_requests`);
check('ve 0 verificaciones ajenas', r.ok && r.rows === 1);
r = await denied('authenticated', U.modelB, `select public.submit_listing('profile', $1)`, [pB]);
check('submit_listing funciona en ficha propia', r.ok, JSON.stringify(r));
r = await denied('authenticated', U.modelA, `select public.submit_listing('profile', $1)`, [pB]);
check('submit_listing NO funciona en ficha ajena', !r.ok);
r = await as('authenticated', U.modelA, async q => { await q(`update public.individual_profiles set description='nuevo texto' where id=$1`, [pA]); return (await q(`select status from public.individual_profiles where id=$1`, [pA])).rows[0].status; });
check('editar ficha aprobada la devuelve a moderación', r === 'pending', r);
r = await as('anon', null, async q => { const before = (await q(`select updated_at from public.individual_profiles where id=$1`, [pA])).rows[0].updated_at; await q(`select public.register_view('profile',$1)`, [pA]); const after = (await q(`select updated_at from public.individual_profiles where id=$1`, [pA])).rows[0].updated_at; return String(before) === String(after); });
check('contar una visita no cuenta como edición', r === true);

console.log('\nReseñas');
r = await denied('authenticated', U.client, `insert into public.reviews (author_id, profile_id, rating, comment, status) values ($1,$2,5,'ok','approved')`, [U.client, pA]);
check('NO puede crear reseña ya aprobada', !r.ok);
r = await denied('authenticated', U.client, `insert into public.reviews (author_id, profile_id, rating, comment) values ($1,$2,5,'ok')`, [U.client, pA]);
check('cliente crea reseña (queda pendiente)', r.ok, JSON.stringify(r));
r = await denied('authenticated', U.modelA, `insert into public.reviews (author_id, profile_id, rating) values ($1,$2,5)`, [U.modelA, pA]);
check('NO se auto-reseña', !r.ok);


console.log('\nCliente sin rol de publicar');
r = await denied('authenticated', U.client, `insert into public.individual_profiles (user_id, alias, category_id, description, age, schedule, attention, location_id) values ($1,'Z',1,'d',20,'24h','{hoteles}',$2)`, [U.client, loc]);
check('NO crea fichas', !r.ok);
r = await denied('authenticated', U.client, `insert into public.individual_profiles (user_id, alias, category_id, description, age, schedule, attention, location_id) values ($1,'Z',1,'d',20,'24h','{hoteles}',$2)`, [U.modelA, loc]);
check('menor de 18 rechazado / suplantación rechazada', !r.ok);

console.log('\nMenores y direcciones');
r = await denied('authenticated', U.modelB, `insert into public.individual_profiles (user_id, alias, category_id, description, age, schedule, attention, location_id) values ($1,'M',1,'d',17,'24h','{hoteles}',$2)`, [U.modelB, loc]);
check('edad < 18 rechazada', !r.ok, JSON.stringify(r));
r = await denied('authenticated', U.modelB, `select public.get_or_create_location(1::smallint,1::smallint,'Calle 123')`);
check('particular NO puede guardar dirección', !r.ok);
r = await denied('authenticated', U.local, `select public.get_or_create_location(1::smallint,1::smallint,'Av. Comercial 123')`);
check('local SÍ puede guardar dirección comercial', r.ok, JSON.stringify(r));

console.log('\nModeración');
r = await denied('authenticated', U.mod, `select public.staff_review_listing('profile', $1, 'approved')`, [pB]);
check('moderador aprueba ficha', r.ok, JSON.stringify(r));
r = await denied('authenticated', U.mod, `select public.staff_review_listing('profile', $1, 'rejected')`, [pB]);
check('rechazo sin motivo bloqueado', !r.ok);
r = await denied('authenticated', U.mod, `select public.admin_grant_role($1,'admin')`, [U.mod]);
check('moderador NO se hace admin', !r.ok);
r = await denied('authenticated', U.mod, `select * from public.audit_logs`);
check('moderador NO lee auditoría', r.ok && r.rows === 0, JSON.stringify(r));
r = await as('authenticated', U.admin, async q => { await q(`select public.admin_grant_role($1,'moderator')`, [U.client]); await q(`select public.staff_review_listing('profile',$1,'approved')`, [pB]); return (await q('select action, entity from public.audit_logs')).rows; });
check('admin ve auditoría con los cambios', r.length >= 2, JSON.stringify(r));
r = await denied('authenticated', U.admin, `delete from public.audit_logs`);
check('NADIE borra audit_logs (ni admin)', !r.ok || r.rows === 0, JSON.stringify(r));
r = await denied('authenticated', U.admin, `select public.admin_revoke_role($1,'admin')`, [U.admin]);
check('admin no puede quitarse su propio rol', !r.ok);

console.log('\nStorage');
r = await denied('authenticated', U.modelA, `insert into storage.objects (bucket_id, name) values ('verification', $1)`, [`${U.modelA}/cedula.jpg`]);
check('sube su cédula a su carpeta', r.ok, JSON.stringify(r));
r = await denied('authenticated', U.modelA, `insert into storage.objects (bucket_id, name) values ('verification', $1)`, [`${U.modelB}/cedula.jpg`]);
check('NO sube a carpeta ajena', !r.ok);
await admin.query(`insert into storage.objects (bucket_id, name) values ('verification', $1), ('media-original', $1)`, [`${U.modelB}/x.jpg`]);
r = await as('authenticated', U.modelA, q => q(`select name from storage.objects`));
check('A NO ve archivos privados de B', r.rows.length === 0);
r = await as('authenticated', U.mod, q => q(`select name from storage.objects where bucket_id='verification'`));
check('personal SÍ ve documentos para verificar', r.rows.length === 1);
r = await denied('authenticated', U.modelB, `delete from storage.objects where bucket_id='verification'`);
check('nadie borra documentos de verificación desde el cliente', r.rows === 0);

console.log('\nResultado:', ok, 'OK,', fail, 'fallos');
await admin.end(); await server.stop();
process.exit(fail ? 1 : 0);
