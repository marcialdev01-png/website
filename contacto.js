'use strict';
/* Formulario "Contacto": modelos y locales escriben al portal; el mensaje llega al correo del equipo.
   No simula envíos: si el servidor no está configurado, lo dice y bloquea el botón. */

const CONTACTO_LIMITES = { nombre: 60, descripcion: 600, valores: 400, email: 120 };

function contactoNormalizarWsp(valor) {
    const d = String(valor || '').replace(/\D/g, '');
    if (/^9\d{8}$/.test(d)) return '56' + d;
    if (/^569\d{8}$/.test(d)) return d;
    return null;
}

// Devuelve { errores: [...], datos } ; usa las mismas reglas que la función de servidor.
function contactoValidar(f) {
    const errores = [];
    const t = s => String(s || '').trim().replace(/\s+/g, ' ');
    const datos = {
        tipo: f.tipo,
        nombre: t(f.nombre),
        region: f.region,
        comuna: f.comuna,
        descripcion: String(f.descripcion || '').trim(),
        valores: String(f.valores || '').trim(),
        whatsapp: contactoNormalizarWsp(f.whatsapp),
        email: t(f.email).toLowerCase(),
        consentimiento: f.consentimiento === true
    };
    if (!['modelo', 'local'].includes(datos.tipo)) errores.push('Elige si eres modelo o local.');
    if (!datos.nombre || datos.nombre.length > CONTACTO_LIMITES.nombre) errores.push('Ingresa tu nombre o el del local (máx. 60).');
    if (!ubicacionValida(datos.region, datos.comuna)) errores.push('Elige región y comuna.');
    if (!datos.descripcion || datos.descripcion.length > CONTACTO_LIMITES.descripcion) errores.push('Escribe la descripción (máx. 600 caracteres).');
    if (!datos.valores || datos.valores.length > CONTACTO_LIMITES.valores) errores.push('Indica tus valores (máx. 400 caracteres).');
    if (!datos.whatsapp) errores.push('El WhatsApp debe ser un celular chileno (9 dígitos, ej. 9 1234 5678).');
    if (datos.email.length > CONTACTO_LIMITES.email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(datos.email)) errores.push('Ingresa un correo válido.');
    if (!datos.consentimiento) errores.push('Debes confirmar que eres mayor de 18 años y aceptar el tratamiento de tus datos.');
    return { errores, datos };
}

function contactoConfigurado() {
    const url = (window.PORTAL_CONFIG && window.PORTAL_CONFIG.CONTACT_ENDPOINT) || '';
    return /^https:\/\//.test(url) ? url : '';
}

function contactoMensaje(texto, error) {
    const nodo = $('msgContacto');
    nodo.textContent = texto ? (error ? '⚠ ' : '✓ ') + texto : '';
    nodo.className = 'form-msg' + (error ? ' error' : '');
}

function abrirContacto() {
    poblarRegiones($('contRegion'), 'Selecciona región');
    poblarComunas($('contComuna'), '', 'Selecciona comuna');
    const url = contactoConfigurado();
    $('contAviso').hidden = !!url;
    $('contEnviar').disabled = !url;
    contactoMensaje('');
    $('contactoDialog').showModal();
}

async function enviarContacto(evento) {
    evento.preventDefault();
    const url = contactoConfigurado();
    if (!url) return contactoMensaje('El envío aún no está activado en este sitio.', true);
    if ($('contWeb').value) return contactoMensaje('Mensaje recibido.', false);   // señuelo anti-bots: se ignora en silencio

    const { errores, datos } = contactoValidar({
        tipo: $('contTipo').value, nombre: $('contNombre').value, region: $('contRegion').value,
        comuna: $('contComuna').value, descripcion: $('contDescripcion').value, valores: $('contValores').value,
        whatsapp: $('contWsp').value, email: $('contEmail').value, consentimiento: $('contConsent').checked
    });
    if (errores.length) return contactoMensaje(errores[0], true);

    const boton = $('contEnviar');
    boton.disabled = true;
    contactoMensaje('Enviando…', false);
    const ctrl = new AbortController();
    const corte = setTimeout(() => ctrl.abort(), 15000);
    try {
        const resp = await fetch(url, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(datos), signal: ctrl.signal, credentials: 'omit', referrerPolicy: 'no-referrer'
        });
        if (resp.status === 429) return contactoMensaje('Demasiados envíos. Intenta de nuevo más tarde.', true);
        if (!resp.ok) return contactoMensaje('No pudimos enviar tu mensaje. Revisa los datos e intenta otra vez.', true);
        $('formContacto').reset();
        poblarComunas($('contComuna'), '', 'Selecciona comuna');
        $('contDescCuenta').textContent = '0/600'; $('contValCuenta').textContent = '0/400';
        contactoMensaje('¡Listo! Recibimos tu mensaje y te responderemos al correo indicado.', false);
    } catch (e) {
        contactoMensaje('No hay conexión con el servidor. Intenta más tarde.', true);
    } finally {
        clearTimeout(corte);
        boton.disabled = !contactoConfigurado();
    }
}

document.addEventListener('DOMContentLoaded', () => {
    $('btnContacto').addEventListener('click', abrirContacto);
    $('footContacto').addEventListener('click', abrirContacto);
    $('contCerrar').addEventListener('click', () => $('contactoDialog').close());
    $('contRegion').addEventListener('change', () => poblarComunas($('contComuna'), $('contRegion').value, 'Selecciona comuna'));
    $('formContacto').addEventListener('submit', enviarContacto);
    $('contDescripcion').addEventListener('input', () => { $('contDescCuenta').textContent = $('contDescripcion').value.length + '/600'; });
    $('contValores').addEventListener('input', () => { $('contValCuenta').textContent = $('contValores').value.length + '/400'; });
});
