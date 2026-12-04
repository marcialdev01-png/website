// Genera supabase/migrations/0004_seed.sql a partir de comunas.js (regiones y comunas de Chile).
// Uso: node scripts/generar-seed-comunas.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import vm from 'node:vm';

const ctx = {};
vm.createContext(ctx);
vm.runInContext(readFileSync('comunas.js', 'utf8') + '\nthis.R = REGIONES_CHILE;', ctx);
const regiones = ctx.R;
const q = (s) => "'" + String(s).replace(/'/g, "''") + "'";

let sql = `-- =====================================================================
-- Portal Dulces & Cariñosas — 0004: datos iniciales (catálogos reales, SIN usuarios ni fichas falsas)
-- Generado por scripts/generar-seed-comunas.mjs (${regiones.length} regiones, ${regiones.reduce((n, r) => n + r.comunas.length, 0)} comunas).
-- =====================================================================

insert into public.regions (id, code, name, sort) values\n`;
sql += regiones.map((r, i) => `  (${i + 1}, ${q(r.numero)}, ${q(r.nombre)}, ${i + 1})`).join(',\n') + ';\n\n';
sql += 'insert into public.communes (region_id, name) values\n';
const filas = [];
regiones.forEach((r, i) => r.comunas.forEach((c) => filas.push(`  (${i + 1}, ${q(c)})`)));
sql += filas.join(',\n') + ';\n\n';

sql += `insert into public.categories (slug, name, applies_to, sort) values
  ('masajes',       'Masajes',               '{modelo,local}', 1),
  ('compania',      'Compañía',              '{modelo}',       2),
  ('locales',       'Locales',               '{local}',        3),
  ('citas',         'Citas y conexiones',    '{modelo,local}', 4),
  ('video-llamada', 'Video llamada',         '{modelo}',       5);

-- Planes: los PRECIOS de pago están en 0 y los planes de pago INACTIVOS hasta que el dueño defina tarifas reales.
insert into public.plans (code, name, audience, price_clp, duration_days, max_photos, max_videos, is_featured, stats_level, is_active) values
  ('individual-basico',  'Individual básico',  'individual',    0, 30, 6, 0, false, 0, true),
  ('local-basico',       'Local básico',       'establishment', 0, 30, 8, 0, false, 0, true),
  ('individual-premium', 'Individual premium', 'individual',    0, 30, 6, 1, true,  2, false),
  ('local-premium',      'Local premium',      'establishment', 0, 30, 8, 2, true,  2, false);

insert into public.site_settings (id) values (true);
`;
writeFileSync('supabase/migrations/0004_seed.sql', sql);
console.log('ok', regiones.length, filas.length);
