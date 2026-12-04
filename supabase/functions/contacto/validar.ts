// Validación del formulario de contacto (pura, sin APIs de Deno: se prueba con Node).
export const REGIONES_MAX = 16;
export interface Contacto {
  tipo: 'modelo' | 'local'; nombre: string; region: string; comuna: string;
  descripcion: string; valores: string; whatsapp: string; email: string;
}

const limpiar = (v: unknown, max: number) =>
  typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F‪-‮⁦-⁩]/g, '').trim() : '';

export function validarContacto(b: any): { ok: true; datos: Contacto } | { ok: false; error: string } {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return { ok: false, error: 'cuerpo inválido' };
  const tipo = b.tipo;
  if (tipo !== 'modelo' && tipo !== 'local') return { ok: false, error: 'tipo' };
  const nombre = limpiar(b.nombre, 60).replace(/\s+/g, ' ');
  if (nombre.length < 1 || nombre.length > 60) return { ok: false, error: 'nombre' };
  const descripcion = limpiar(b.descripcion, 600);
  if (descripcion.length < 1 || descripcion.length > 600) return { ok: false, error: 'descripcion' };
  const valores = limpiar(b.valores, 400);
  if (valores.length < 1 || valores.length > 400) return { ok: false, error: 'valores' };
  const whatsapp = typeof b.whatsapp === 'string' ? b.whatsapp : '';
  if (!/^569\d{8}$/.test(whatsapp)) return { ok: false, error: 'whatsapp' };
  const email = limpiar(b.email, 120).toLowerCase();
  if (email.length > 120 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { ok: false, error: 'email' };
  if (b.consentimiento !== true) return { ok: false, error: 'consentimiento' };
  const region = limpiar(b.region, 60), comuna = limpiar(b.comuna, 60);
  if (!region || !comuna) return { ok: false, error: 'ubicacion' };
  return { ok: true, datos: { tipo, nombre, descripcion, valores, whatsapp, email, region, comuna } };
}

export const escaparHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
