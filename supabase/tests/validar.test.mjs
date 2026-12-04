// Prueba la validación del servidor (Node 22+: --experimental-strip-types). Uso: node --experimental-strip-types supabase/tests/validar.test.mjs
import { validarContacto, escaparHtml } from '../functions/contacto/validar.ts';
let ok = 0, fail = 0; const t = (n, c) => { c ? ok++ : fail++; console.log(c ? '  ✓' : '  ✗', n); };
const base = { tipo: 'modelo', nombre: 'Camila', region: 'Metropolitana de Santiago', comuna: 'Santiago', descripcion: 'hola', valores: '$50.000', whatsapp: '56912345678', email: 'A@B.cl', consentimiento: true };
t('válido y normaliza email', validarContacto(base).ok && validarContacto(base).datos.email === 'a@b.cl');
for (const [n, c] of [['tipo malo', { tipo: 'admin' }], ['sin nombre', { nombre: '   ' }], ['nombre largo', { nombre: 'x'.repeat(61) }], ['descripción larga', { descripcion: 'x'.repeat(601) }],
  ['valores vacíos', { valores: '' }], ['wsp sin 569', { whatsapp: '12345678' }], ['wsp con letras', { whatsapp: '56912345abc' }], ['email malo', { email: 'a@b' }], ['email con salto', { email: 'a@b.cl\nBcc: x@y.cl' }],
  ['sin consentimiento', { consentimiento: false }], ['consentimiento string', { consentimiento: 'true' }], ['sin región', { region: '' }], ['nombre no-string', { nombre: { $ne: 1 } }]])
  t('rechaza ' + n, !validarContacto({ ...base, ...c }).ok);
t('rechaza null/array', !validarContacto(null).ok && !validarContacto([]).ok);
t('quita caracteres de control y bidi', validarContacto({ ...base, nombre: 'Ca‮mila\u0000' }).datos.nombre === 'Camila');
t('escapa HTML', escaparHtml('<img src=x onerror="a()">&\'') === '&lt;img src=x onerror=&quot;a()&quot;&gt;&amp;&#39;');
console.log(ok, 'OK,', fail, 'fallos'); process.exit(fail ? 1 : 0);
