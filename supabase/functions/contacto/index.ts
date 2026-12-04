// Edge Function "contacto" (Supabase, Deno). Recibe el formulario, lo valida, lo guarda y lo envía al correo del equipo.
// Secretos (supabase secrets set ...): RESEND_API_KEY, CONTACT_TO_EMAIL, CONTACT_FROM_EMAIL, ALLOWED_ORIGIN, IP_SALT
// SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY los inyecta Supabase. NADA de esto va al navegador.
import { escaparHtml, validarContacto } from './validar.ts';

const env = (k: string) => Deno.env.get(k) ?? '';
const ORIGEN = env('ALLOWED_ORIGIN');              // ej. https://www.tudominio.cl (sin barra final)
const MAX_BYTES = 8 * 1024;
const LIMITE_HORA = 3, LIMITE_DIA = 8;

const cabeceras = (origin: string) => ({
  'Access-Control-Allow-Origin': origin === ORIGEN ? origin : 'null',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'content-type',
  'Access-Control-Max-Age': '600', 'Vary': 'Origin',
  'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
});
const responder = (origin: string, estado: number, cuerpo: Record<string, unknown>) =>
  new Response(JSON.stringify(cuerpo), { status: estado, headers: cabeceras(origin) });

async function hashIp(ip: string) {
  const datos = new TextEncoder().encode(ip + env('IP_SALT'));
  const h = await crypto.subtle.digest('SHA-256', datos);
  return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('');
}

async function rest(ruta: string, init: RequestInit = {}) {
  const r = await fetch(`${env('SUPABASE_URL')}/rest/v1/${ruta}`, {
    ...init,
    headers: { apikey: env('SUPABASE_SERVICE_ROLE_KEY'), Authorization: `Bearer ${env('SUPABASE_SERVICE_ROLE_KEY')}`,
      'Content-Type': 'application/json', ...(init.headers ?? {}) },
  });
  return r;
}

Deno.serve(async (req) => {
  const origin = req.headers.get('origin') ?? '';
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cabeceras(origin) });
  if (req.method !== 'POST') return responder(origin, 405, { ok: false });
  if (!ORIGEN || origin !== ORIGEN) return responder(origin, 403, { ok: false });          // solo desde nuestro sitio
  if (!(req.headers.get('content-type') ?? '').includes('application/json')) return responder(origin, 415, { ok: false });
  if (Number(req.headers.get('content-length') ?? 0) > MAX_BYTES) return responder(origin, 413, { ok: false });

  let cuerpo: unknown;
  try { const txt = await req.text(); if (txt.length > MAX_BYTES) return responder(origin, 413, { ok: false }); cuerpo = JSON.parse(txt); }
  catch { return responder(origin, 400, { ok: false }); }

  const v = validarContacto(cuerpo);
  if (!v.ok) return responder(origin, 400, { ok: false, campo: v.error });
  const d = v.datos;

  // Límite por IP (hash con sal secreta; nunca se guarda la IP)
  const ip = (req.headers.get('x-forwarded-for') ?? 'desconocida').split(',')[0].trim();
  const ipHash = await hashIp(ip);
  const desde = (ms: number) => encodeURIComponent(new Date(Date.now() - ms).toISOString());
  const contar = async (ms: number) => {
    const r = await rest(`contact_requests?select=id&ip_hash=eq.${ipHash}&created_at=gte.${desde(ms)}`, { headers: { Prefer: 'count=exact', Range: '0-0' } });
    return Number((r.headers.get('content-range') ?? '*/0').split('/')[1] ?? 0);
  };
  if (await contar(3600_000) >= LIMITE_HORA || await contar(86400_000) >= LIMITE_DIA) return responder(origin, 429, { ok: false });

  // Resolver región/comuna contra el catálogo (rechaza combinaciones inexistentes)
  const rc = await rest(`communes?select=id,region_id,regions!inner(name)&name=eq.${encodeURIComponent(d.comuna)}&regions.name=eq.${encodeURIComponent(d.region)}`);
  const filas = rc.ok ? await rc.json() : [];
  if (!Array.isArray(filas) || filas.length !== 1) return responder(origin, 400, { ok: false, campo: 'ubicacion' });

  const ins = await rest('contact_requests', {
    method: 'POST', headers: { Prefer: 'return=representation' },
    body: JSON.stringify({ kind: d.tipo, name: d.nombre, region_id: filas[0].region_id, commune_id: filas[0].id,
      description: d.descripcion, pricing: d.valores, whatsapp: d.whatsapp, email: d.email,
      consent_at: new Date().toISOString(), ip_hash: ipHash }),
  });
  if (!ins.ok) { console.error('insert falló', ins.status); return responder(origin, 500, { ok: false }); }
  const [fila] = await ins.json();

  // Correo al equipo (Resend). Todo texto del usuario se escapa; reply-to permite responder directo.
  let enviado = false;
  if (env('RESEND_API_KEY') && env('CONTACT_TO_EMAIL') && env('CONTACT_FROM_EMAIL')) {
    const asunto = `Nuevo contacto (${d.tipo}): ${d.nombre}`.replace(/[\r\n]+/g, ' ').slice(0, 120);
    const html = `<h2>Nuevo contacto — ${escaparHtml(d.tipo)}</h2>
      <p><b>Nombre:</b> ${escaparHtml(d.nombre)}<br><b>Ubicación:</b> ${escaparHtml(d.comuna)}, ${escaparHtml(d.region)}<br>
      <b>WhatsApp:</b> +${escaparHtml(d.whatsapp)}<br><b>Correo:</b> ${escaparHtml(d.email)}</p>
      <p><b>Descripción:</b><br>${escaparHtml(d.descripcion).replace(/\n/g, '<br>')}</p>
      <p><b>Valores:</b><br>${escaparHtml(d.valores).replace(/\n/g, '<br>')}</p>
      <p style="color:#777">ID ${fila.id}. Solicitud con consentimiento de mayoría de edad y tratamiento de datos.</p>`;
    try {
      const r = await fetch('https://api.resend.com/emails', {
        method: 'POST', headers: { Authorization: `Bearer ${env('RESEND_API_KEY')}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: env('CONTACT_FROM_EMAIL'), to: [env('CONTACT_TO_EMAIL')], reply_to: d.email, subject: asunto, html }),
        signal: AbortSignal.timeout(10000),
      });
      enviado = r.ok;
      if (!r.ok) console.error('correo falló', r.status);
    } catch (e) { console.error('correo error', (e as Error).name); }
  }
  await rest(`contact_requests?id=eq.${fila.id}`, { method: 'PATCH', body: JSON.stringify({ email_status: enviado ? 'sent' : 'failed' }) });
  // El mensaje queda guardado aunque el correo falle (panel de administración); respondemos recibido.
  return responder(origin, 200, { ok: true });
});
