'use strict';

/* ==========================================================
   Portal Dulces & Cariñosas - demostración
   Modo estándar (sin cuenta): ve todas las publicaciones.
   Con login (usuario + contraseña): Administrador · Modelo · Local.
   IMPORTANTE: todo vive en memoria del navegador. El acceso y los permisos
   de esta demo no son seguridad real; eso exige backend (siguiente etapa).
   ========================================================== */

const FOTO_ANCHO = 720;
const FOTO_ALTO = 960;                       // formato estándar 3:4
const MAX_FOTOS = { modelo: 6, local: 8 };   // límite de fotos por tipo de cuenta
const MAX_VIDEOS = 2;
const MAX_FOTO_BYTES = 10 * 1024 * 1024;
const MAX_VIDEO_BYTES = 25 * 1024 * 1024;
const MAX_SERVICIOS = 10;
const TIPOS_FOTO = ['image/jpeg', 'image/png', 'image/webp'];
const TIPOS_VIDEO = ['video/mp4', 'video/webm'];

const ROLES = { admin: 'Administrador', modelo: 'Modelo', local: 'Local' };

// Banner principal: Todos · Masajes · Compañía · Locales · Citas y conexiones · Video llamada
const NOMBRES_SERVICIO = {
    Masajes: 'Masajes',
    'Compañia': 'Compañía',
    Locales: 'Locales',
    Citas: 'Citas y conexiones',
    VideoLlamada: 'Video llamada'
};

const CATEGORIAS_POR_ROL = {
    modelo: ['Compañia', 'Masajes', 'Citas', 'VideoLlamada'],
    local: ['Locales', 'Masajes', 'Citas']
};

const ATENCION = {
    hoteles: 'Hoteles',
    depto: 'Departamento propio',
    domicilio: 'Domicilio'
};

// Contraseñas: PBKDF2-SHA256 con sal aleatoria; en memoria solo queda el hash
const PBKDF2_ITERACIONES = 150000;
const CLAVE_MIN = 8;
const CLAVE_MAX = 72;
const MAX_FALLOS = 5;
const BLOQUEO_MS = 30 * 1000;

const POSICIONES_MARCA = ['centro', 'abajo-derecha', 'abajo-izquierda', 'arriba-izquierda', 'diagonal'];
const TAMANOS_MARCA = { S: 0.045, M: 0.07, L: 0.10 };   // alto del texto respecto al alto de la imagen

const estado = {
    cuentas: [],            // sin cuentas de ejemplo: el primer administrador se crea en el primer ingreso
    publicaciones: [],
    sesionId: null,
    panelAbierto: null,
    filtro: 'Todos',
    filtroRegion: '',
    filtroComuna: '',
    siguienteCuenta: 1,
    siguientePub: 1,
    marcaAgua: { activa: false, texto: 'Dulces & Cariñosas', posicion: 'abajo-derecha', tamano: 'M', opacidad: 40 }
};

const intentosLogin = { fallos: 0, bloqueadoHasta: 0 };

// Borradores de edición de la sesión actual
let borradores = nuevosBorradores();

function nuevosBorradores() {
    return {
        modelo: { cargado: false, servicios: [], fotos: [], videos: [] },
        local: { cargado: false, servicios: [], fotos: [] }
    };
}

/* ---------- Utilidades ---------- */

function $(id) {
    return document.getElementById(id);
}

function el(tag, opciones = {}, ...hijos) {
    const nodo = document.createElement(tag);
    if (opciones.class) nodo.className = opciones.class;
    if (opciones.text !== undefined) nodo.textContent = opciones.text;
    if (opciones.attrs) {
        Object.entries(opciones.attrs).forEach(([k, v]) => nodo.setAttribute(k, v));
    }
    if (opciones.on) {
        Object.entries(opciones.on).forEach(([k, fn]) => nodo.addEventListener(k, fn));
    }
    hijos.forEach(h => { if (h) nodo.append(h); });
    return nodo;
}

function mensaje(id, texto, esError) {
    const nodo = $(id);
    nodo.textContent = texto ? (esError ? '⚠ ' : '✓ ') + texto : '';
    nodo.className = 'form-msg' + (esError ? ' error' : '');
}

function formatoPrecio(n) {
    return '$' + Number(n).toLocaleString('es-CL');
}

// Normaliza un celular chileno a 569XXXXXXXX; null si no es válido
function normalizarWhatsapp(valor) {
    const digitos = String(valor || '').replace(/\D/g, '');
    if (/^9\d{8}$/.test(digitos)) return '56' + digitos;
    if (/^569\d{8}$/.test(digitos)) return digitos;
    return null;
}

function enlaceWhatsapp(pub) {
    const texto = 'Hola ' + pub.nombre + ', vi tu publicación en Portal Dulces & Cariñosas y me interesa información.';
    return 'https://wa.me/' + pub.wsp + '?text=' + encodeURIComponent(texto);
}

/* ---------- Ubicación: regiones y comunas de Chile (datos en comunas.js) ---------- */

function regionPorNombre(nombre) {
    return REGIONES_CHILE.find(r => r.nombre === nombre) || null;
}

// La comuna debe existir y pertenecer a la región indicada
function ubicacionValida(region, comuna) {
    const r = regionPorNombre(region);
    return !!r && r.comunas.includes(comuna);
}

function poblarRegiones(select, textoVacio) {
    select.replaceChildren(el('option', { text: textoVacio, attrs: { value: '' } }));
    REGIONES_CHILE.forEach(r => {
        select.appendChild(el('option', { text: r.nombre, attrs: { value: r.nombre } }));
    });
}

function poblarComunas(select, region, textoVacio) {
    select.replaceChildren(el('option', { text: textoVacio, attrs: { value: '' } }));
    const r = regionPorNombre(region);
    select.disabled = !r;
    if (r) {
        r.comunas.forEach(c => select.appendChild(el('option', { text: c, attrs: { value: c } })));
    }
}

function coincideUbicacion(pub) {
    if (estado.filtroRegion && pub.region !== estado.filtroRegion) return false;
    if (estado.filtroComuna && pub.comuna !== estado.filtroComuna) return false;
    return true;
}

function textoUbicacionFiltro() {
    if (estado.filtroComuna) return estado.filtroComuna + ', ' + estado.filtroRegion;
    return estado.filtroRegion;
}

function cambiarRegionFiltro() {
    estado.filtroRegion = $('filtroRegion').value;
    estado.filtroComuna = '';
    poblarComunas($('filtroComuna'), estado.filtroRegion, 'Todas las comunas');
    aplicarFiltroUbicacion();
}

function cambiarComunaFiltro() {
    estado.filtroComuna = $('filtroComuna').value;
    aplicarFiltroUbicacion();
}

function limpiarFiltroUbicacion() {
    estado.filtroRegion = '';
    estado.filtroComuna = '';
    $('filtroRegion').value = '';
    poblarComunas($('filtroComuna'), '', 'Todas las comunas');
    aplicarFiltroUbicacion();
}

function aplicarFiltroUbicacion() {
    $('filtroLimpiar').hidden = !estado.filtroRegion;
    renderVitrina();
    $('vitrina').scrollIntoView();
}

// Un formulario de publicación o de cuenta: al cambiar la región se recargan sus comunas
function cambiarRegionFormulario(prefijo) {
    poblarComunas($(prefijo + 'Comuna'), $(prefijo + 'Region').value, 'Selecciona una comuna');
}

/* ---------- Cuentas, contraseñas y permisos ---------- */

function cuentaActual() {
    return estado.cuentas.find(c => c.id === estado.sesionId) || null;
}

function rolActual() {
    const c = cuentaActual();
    return c && c.habilitada ? c.rol : null;
}

function hayAdmin() {
    return estado.cuentas.some(c => c.rol === 'admin');
}

function pubDe(cuentaId) {
    return estado.publicaciones.find(p => p.cuentaId === cuentaId) || null;
}

// Solo una cuenta habilitada, del tipo correcto y con suscripción activa puede publicar
function puedePublicar(rol) {
    const c = cuentaActual();
    return !!c && c.habilitada && c.rol === rol && c.suscripcion;
}

function publicacionVisible(pub) {
    const cuenta = estado.cuentas.find(c => c.id === pub.cuentaId);
    return pub.activo && !!cuenta && cuenta.habilitada && cuenta.suscripcion;
}

function cifradoDisponible() {
    return !!(window.crypto && window.crypto.subtle);
}

async function derivarClave(clave, sal) {
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(clave), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits(
        { name: 'PBKDF2', salt: sal, iterations: PBKDF2_ITERACIONES, hash: 'SHA-256' }, base, 256);
    return new Uint8Array(bits);
}

function iguales(a, b) {
    if (a.length !== b.length) return false;
    let dif = 0;
    for (let i = 0; i < a.length; i++) dif |= a[i] ^ b[i];
    return dif === 0;
}

function normalizarUsuario(valor) {
    return String(valor || '').trim().toLowerCase();
}

// Devuelve el texto del error o '' si es válido
function errorUsuario(usuario) {
    if (!/^[a-z0-9._-]{3,30}$/.test(usuario)) {
        return 'El usuario debe tener de 3 a 30 caracteres: letras, números, punto, guion o guion bajo.';
    }
    if (estado.cuentas.some(c => c.usuario === usuario)) return 'Ese usuario ya existe.';
    return '';
}

function errorClave(clave, clave2, usuario) {
    if (clave.length < CLAVE_MIN) return 'La contraseña debe tener al menos ' + CLAVE_MIN + ' caracteres.';
    if (clave.length > CLAVE_MAX) return 'La contraseña no puede superar ' + CLAVE_MAX + ' caracteres.';
    if (!/[A-Za-z]/.test(clave) || !/\d/.test(clave)) return 'La contraseña debe combinar letras y números.';
    if (clave.toLowerCase() === usuario) return 'La contraseña no puede ser igual al usuario.';
    if (clave !== clave2) return 'Las contraseñas no coinciden.';
    return '';
}

async function nuevaCuenta({ nombre, usuario, rol, clave, region = '', comuna = '' }) {
    const sal = crypto.getRandomValues(new Uint8Array(16));
    const hash = await derivarClave(clave, sal);
    // Se vuelve a comprobar justo antes de guardar: durante la derivación otra solicitud
    // (doble clic) pudo crear el administrador o el mismo usuario.
    if (rol === 'admin' && hayAdmin()) throw new Error('Ya existe un administrador.');
    if (estado.cuentas.some(c => c.usuario === usuario)) throw new Error('Ese usuario ya existe.');
    const cuenta = {
        id: estado.siguienteCuenta++,
        nombre,
        usuario,
        rol,
        region,
        comuna,
        habilitada: true,
        suscripcion: rol === 'admin',
        sal,
        hash
    };
    estado.cuentas.push(cuenta);
    return cuenta;
}

/* ---------- Validación de mayoría de edad ---------- */

function esMayorDeEdad(fechaISO) {
    if (!fechaISO) return false;
    const nacimiento = new Date(fechaISO + 'T00:00:00');
    const hoy = new Date();
    if (isNaN(nacimiento) || nacimiento > hoy) return false;
    let edad = hoy.getFullYear() - nacimiento.getFullYear();
    const dm = hoy.getMonth() - nacimiento.getMonth();
    if (dm < 0 || (dm === 0 && hoy.getDate() < nacimiento.getDate())) edad--;
    return edad >= 18 && edad <= 110;
}

function bloquearContenido(bloquear) {
    document.querySelectorAll('header, main, footer').forEach(n => { n.inert = bloquear; });
    document.body.style.overflow = bloquear ? 'hidden' : '';
}

function iniciarValidacionEdad() {
    let confirmada = false;
    try {
        confirmada = sessionStorage.getItem('edadConfirmada') === '1';
    } catch (e) { /* almacenamiento no disponible */ }

    $('ageGate').hidden = confirmada;
    bloquearContenido(!confirmada);
    $('ageFecha').max = new Date().toISOString().slice(0, 10);

    $('ageForm').addEventListener('submit', evento => {
        evento.preventDefault();
        if (!esMayorDeEdad($('ageFecha').value)) {
            mensaje('ageMsg', 'Debes ser mayor de 18 años para ingresar.', true);
            return;
        }
        try {
            sessionStorage.setItem('edadConfirmada', '1');
        } catch (e) { /* ignorar */ }
        $('ageGate').hidden = true;
        bloquearContenido(false);
    });
}

/* ---------- Menú y filtros (modo estándar) ---------- */

function toggleMenu(forzarCierre = false) {
    const menu = $('navMenu');
    const boton = $('menuToggle');
    const abrir = forzarCierre ? false : !menu.classList.contains('active');
    menu.classList.toggle('active', abrir);
    boton.setAttribute('aria-expanded', String(abrir));
    boton.setAttribute('aria-label', abrir ? 'Cerrar menú de servicios' : 'Abrir menú de servicios');
}

function filtrarServicio(categoria) {
    estado.filtro = categoria;
    document.querySelectorAll('.tab-btn').forEach(b => {
        b.classList.toggle('active', b.dataset.categoria === categoria);
    });
    toggleMenu(true);
    renderVitrina();
    $('vitrina').scrollIntoView();
}

/* ---------- Login y sesión ---------- */

function abrirLogin() {
    if (cuentaActual()) {
        // Con sesión iniciada, el botón lleva al panel
        abrirPanel(cuentaActual().rol);
        return;
    }
    // Sin administrador se ofrece crearlo; con administrador solo existe el acceso normal,
    // sin selector de tipo de usuario (el tipo lo determina la cuenta).
    const primerUso = !hayAdmin();
    $('formAdminInicial').hidden = !primerUso;
    $('formLogin').hidden = primerUso;
    $('formAdminInicial').reset();
    $('formLogin').reset();
    mensaje('msgAdminInicial', '', false);
    mensaje('msgLogin', '', false);
    $('loginDialog').showModal();
}

function iniciarSesion(cuenta) {
    estado.sesionId = cuenta.id;
    borradores = nuevosBorradores();
    $('loginDialog').close();
    actualizarSesion();
    abrirPanel(cuenta.rol);
}

async function crearAdminInicial(evento) {
    evento.preventDefault();
    if (hayAdmin()) return mensaje('msgAdminInicial', 'Ya existe un administrador.', true);   // solo la primera vez
    if (!cifradoDisponible()) {
        return mensaje('msgAdminInicial', 'Este navegador no permite contraseñas seguras aquí (usa una página HTTPS).', true);
    }
    const nombre = $('adminNombre').value.trim();
    const usuario = normalizarUsuario($('adminUsuario').value);
    const clave = $('adminClave').value;
    const error = (!nombre && 'Ingresa un nombre.') || errorUsuario(usuario) ||
        errorClave(clave, $('adminClave2').value, usuario);
    if (error) return mensaje('msgAdminInicial', error, true);

    let cuenta;
    try {
        cuenta = await nuevaCuenta({ nombre, usuario, rol: 'admin', clave });
    } catch (e) {
        return mensaje('msgAdminInicial', e.message, true);
    }
    $('formAdminInicial').reset();
    iniciarSesion(cuenta);
}

async function entrar(evento) {
    evento.preventDefault();
    if (!cifradoDisponible()) {
        return mensaje('msgLogin', 'Este navegador no permite contraseñas seguras aquí (usa una página HTTPS).', true);
    }
    const restante = intentosLogin.bloqueadoHasta - Date.now();
    if (restante > 0) {
        return mensaje('msgLogin', 'Demasiados intentos. Espera ' + Math.ceil(restante / 1000) + ' segundos.', true);
    }

    const usuario = normalizarUsuario($('loginUsuario').value);
    const clave = $('loginClave').value;
    const cuenta = estado.cuentas.find(c => c.usuario === usuario) || null;

    // Se deriva siempre (aunque el usuario no exista) para no revelar qué usuarios hay
    const hash = await derivarClave(clave, cuenta ? cuenta.sal : new Uint8Array(16));
    if (!cuenta || !iguales(hash, cuenta.hash)) {
        intentosLogin.fallos++;
        if (intentosLogin.fallos >= MAX_FALLOS) {
            intentosLogin.fallos = 0;
            intentosLogin.bloqueadoHasta = Date.now() + BLOQUEO_MS;
        }
        $('loginClave').value = '';
        return mensaje('msgLogin', 'Usuario o contraseña incorrectos.', true);
    }
    intentosLogin.fallos = 0;
    if (!cuenta.habilitada) {
        return mensaje('msgLogin', 'Esta cuenta está deshabilitada. Contacta al administrador.', true);
    }
    $('formLogin').reset();
    iniciarSesion(cuenta);
}

function salir() {
    estado.sesionId = null;
    estado.panelAbierto = null;
    borradores = nuevosBorradores();
    actualizarSesion();
    cerrarPaneles();
    renderVitrina();
}

function actualizarSesion() {
    const c = cuentaActual();
    $('btnLogin').textContent = c ? c.nombre : 'Ingresar';
    $('btnLogin').setAttribute('aria-label', c ? 'Cuenta: ' + c.nombre : 'Ingresar a mi cuenta');
    $('sesionBar').hidden = !c;
    if (c) {
        $('sesionInfo').textContent = 'Sesión iniciada: ' + c.nombre + ' · ' + ROLES[c.rol];
    }
    actualizarBotonPanel();
}

function actualizarBotonPanel() {
    $('btnPanel').textContent = estado.panelAbierto ? 'Cerrar mi panel' : 'Abrir mi panel';
}

/* ---------- Paneles de gestión (sobre la vitrina) ---------- */

function cerrarPaneles() {
    document.querySelectorAll('.gestion-panel').forEach(p => p.classList.remove('active'));
    estado.panelAbierto = null;
    actualizarBotonPanel();
}

function abrirPanel(rol) {
    // Cada panel exige su tipo de cuenta
    if (!rol || rolActual() !== rol) return;
    cerrarPaneles();
    $(rol).classList.add('active');
    estado.panelAbierto = rol;
    actualizarBotonPanel();

    if (rol === 'admin') {
        renderAdmin();
        cargarFormularioMarca();
    } else {
        prepararPanel(rol);
    }
    $(rol).scrollIntoView();
}

function alternarPanel() {
    const c = cuentaActual();
    if (!c) return;
    if (estado.panelAbierto) cerrarPaneles();
    else abrirPanel(c.rol);
}

/* ---------- Administración (solo cuenta Admin) ---------- */

async function crearCuenta(evento) {
    evento.preventDefault();
    if (rolActual() !== 'admin') return;
    if (!cifradoDisponible()) {
        return mensaje('msgCuenta', 'Este navegador no permite contraseñas seguras aquí (usa una página HTTPS).', true);
    }
    const nombre = $('cuentaNombre').value.trim();
    const usuario = normalizarUsuario($('cuentaUsuario').value);
    const clave = $('cuentaClave').value;
    const rol = $('cuentaRol').value;
    const region = $('cuentaRegion').value;
    const comuna = $('cuentaComuna').value;

    if (!nombre) return mensaje('msgCuenta', 'Ingresa un nombre.', true);
    const errU = errorUsuario(usuario);
    if (errU) return mensaje('msgCuenta', errU, true);
    const errC = errorClave(clave, $('cuentaClave2').value, usuario);
    if (errC) return mensaje('msgCuenta', errC, true);
    if (!['modelo', 'local'].includes(rol)) return mensaje('msgCuenta', 'Tipo de cuenta no válido.', true);
    if (!ubicacionValida(region, comuna)) return mensaje('msgCuenta', 'Selecciona una región y una comuna de la lista.', true);

    try {
        await nuevaCuenta({ nombre, usuario, rol, clave, region, comuna });
    } catch (e) {
        return mensaje('msgCuenta', e.message, true);
    }
    $('formCuenta').reset();
    poblarComunas($('cuentaComuna'), '', 'Selecciona una comuna');
    mensaje('msgCuenta', 'Cuenta creada. Entrega el usuario y la contraseña a la persona.', false);
    renderAdmin();
}

function cambiarHabilitada(id) {
    if (rolActual() !== 'admin') return;
    const c = estado.cuentas.find(x => x.id === id);
    if (!c) return;
    if (c.id === estado.sesionId) return mensaje('msgAdmin', 'No puedes deshabilitar tu propia cuenta.', true);
    c.habilitada = !c.habilitada;
    mensaje('msgAdmin', '', false);
    renderAdmin();
    renderVitrina();
}

function cambiarSuscripcion(id) {
    if (rolActual() !== 'admin') return;
    const c = estado.cuentas.find(x => x.id === id);
    if (!c || !['modelo', 'local'].includes(c.rol)) return;
    c.suscripcion = !c.suscripcion;
    mensaje('msgAdmin', '', false);
    renderAdmin();
    renderVitrina();
}

function renderAdmin() {
    const tbody = $('adminLista');
    tbody.replaceChildren();

    estado.cuentas.forEach(c => {
        const etiquetaEstado = el('span', {
            class: 'status ' + (c.habilitada ? 'active' : 'inactive'),
            text: c.habilitada ? 'Habilitada' : 'Deshabilitada'
        });

        let textoSub = 'No aplica';
        if (c.rol !== 'admin') textoSub = c.suscripcion ? 'Activa' : 'Pendiente de pago';

        const acciones = el('div', { class: 'acciones' },
            el('button', {
                class: 'btn-outline',
                text: c.habilitada ? 'Deshabilitar' : 'Habilitar',
                attrs: { type: 'button' },
                on: { click: () => cambiarHabilitada(c.id) }
            })
        );
        if (c.rol !== 'admin') {
            acciones.append(el('button', {
                class: 'btn-outline',
                text: c.suscripcion ? 'Quitar suscripción' : 'Confirmar pago',
                attrs: { type: 'button' },
                on: { click: () => cambiarSuscripcion(c.id) }
            }));
        }

        tbody.appendChild(el('tr', {},
            el('td', { text: c.nombre }),
            el('td', { text: c.usuario }),
            el('td', { text: ROLES[c.rol] }),
            el('td', { text: c.comuna ? c.comuna + ', ' + c.region : '—' }),
            el('td', {}, etiquetaEstado),
            el('td', { text: textoSub }),
            el('td', {}, acciones)
        ));
    });
}

/* ---------- Sello de agua (configurado por el Administrador) ---------- */

function dibujarMarca(ctx, ancho, alto, cfg) {
    const texto = cfg.texto;
    let tamano = Math.round(TAMANOS_MARCA[cfg.tamano] * alto);
    const margen = Math.round(ancho * 0.04);

    ctx.save();
    ctx.globalAlpha = cfg.opacidad / 100;
    const fuente = px => `bold ${px}px "Segoe UI", Arial, sans-serif`;
    ctx.font = fuente(tamano);
    if (cfg.posicion !== 'diagonal') {
        // El texto nunca debe salirse de la foto
        while (tamano > 10 && ctx.measureText(texto).width > ancho - margen * 2) {
            tamano -= 2;
            ctx.font = fuente(tamano);
        }
    }
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.65)';
    ctx.lineWidth = Math.max(2, tamano / 10);
    ctx.lineJoin = 'round';
    ctx.textBaseline = 'middle';

    const sello = (x, y, alineacion) => {
        ctx.textAlign = alineacion;
        ctx.strokeText(texto, x, y);
        ctx.fillText(texto, x, y);
    };

    switch (cfg.posicion) {
        case 'centro':
            sello(ancho / 2, alto / 2, 'center');
            break;
        case 'abajo-derecha':
            sello(ancho - margen, alto - margen - tamano / 2, 'right');
            break;
        case 'abajo-izquierda':
            sello(margen, alto - margen - tamano / 2, 'left');
            break;
        case 'arriba-izquierda':
            sello(margen, margen + tamano / 2, 'left');
            break;
        case 'diagonal': {
            ctx.translate(ancho / 2, alto / 2);
            ctx.rotate(-Math.PI / 6);
            const anchoTexto = ctx.measureText(texto).width;
            const pasoY = tamano * 3.2;
            const pasoX = anchoTexto + tamano * 2;
            const radio = Math.hypot(ancho, alto) / 2;
            let fila = 0;
            for (let y = -radio; y <= radio; y += pasoY, fila++) {
                const desfase = (fila % 2) * pasoX / 2;
                for (let x = -radio - desfase; x <= radio; x += pasoX) sello(x, y, 'left');
            }
            break;
        }
    }
    ctx.restore();
}

const cacheMarca = new Map();

function claveMarca() {
    const m = estado.marcaAgua;
    return [m.texto, m.posicion, m.tamano, m.opacidad].join('|');
}

// Devuelve la URL de la foto con el sello aplicado (o la original si el sello está desactivado)
function urlConMarca(url) {
    if (!estado.marcaAgua.activa) return Promise.resolve(url);
    const llave = claveMarca() + '#' + url;
    if (cacheMarca.has(llave)) return cacheMarca.get(llave);

    const cfg = { ...estado.marcaAgua };
    const promesa = new Promise((resolver, rechazar) => {
        const img = new Image();
        img.onload = () => {
            const lienzo = document.createElement('canvas');
            lienzo.width = FOTO_ANCHO;
            lienzo.height = FOTO_ALTO;
            const ctx = lienzo.getContext('2d');
            ctx.drawImage(img, 0, 0, FOTO_ANCHO, FOTO_ALTO);
            dibujarMarca(ctx, FOTO_ANCHO, FOTO_ALTO, cfg);
            lienzo.toBlob(blob => {
                if (blob) resolver(URL.createObjectURL(blob));
                else rechazar(new Error('No se pudo aplicar el sello.'));
            }, 'image/jpeg', 0.88);
        };
        img.onerror = () => rechazar(new Error('No se pudo leer la foto.'));
        img.src = url;
    });
    cacheMarca.set(llave, promesa);
    return promesa;
}

function vaciarCacheMarca() {
    cacheMarca.forEach(p => p.then(u => URL.revokeObjectURL(u)).catch(() => {}));
    cacheMarca.clear();
}

// Fotos públicas: si el sello está activo no se muestra jamás la foto sin sello (ni como respaldo)
function ponerFoto(img, url) {
    urlConMarca(url).then(u => { img.src = u; }).catch(() => { img.removeAttribute('src'); });
}

function leerFormularioMarca() {
    const pos = document.querySelector('input[name="marcaPos"]:checked');
    const tam = document.querySelector('input[name="marcaTam"]:checked');
    return {
        activa: $('marcaActiva').checked,
        texto: $('marcaTexto').value.trim(),
        posicion: pos ? pos.value : 'abajo-derecha',
        tamano: tam ? tam.value : 'M',
        opacidad: Number($('marcaOpacidad').value)
    };
}

function cargarFormularioMarca() {
    const m = estado.marcaAgua;
    $('marcaActiva').checked = m.activa;
    $('marcaTexto').value = m.texto;
    document.querySelector('input[name="marcaPos"][value="' + m.posicion + '"]').checked = true;
    document.querySelector('input[name="marcaTam"][value="' + m.tamano + '"]').checked = true;
    $('marcaOpacidad').value = m.opacidad;
    $('marcaOpacidadVal').textContent = m.opacidad + '%';
    mensaje('msgMarca', '', false);
    dibujarVistaPreviaMarca();
}

function dibujarVistaPreviaMarca() {
    const lienzo = $('marcaPreview');
    const ctx = lienzo.getContext('2d');
    const degradado = ctx.createLinearGradient(0, 0, lienzo.width, lienzo.height);
    degradado.addColorStop(0, '#5a4a2a');
    degradado.addColorStop(1, '#1d1d1d');
    ctx.fillStyle = degradado;
    ctx.fillRect(0, 0, lienzo.width, lienzo.height);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.beginPath();
    ctx.arc(lienzo.width / 2, lienzo.height * 0.38, lienzo.width * 0.22, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(lienzo.width * 0.22, lienzo.height * 0.58, lienzo.width * 0.56, lienzo.height * 0.4);

    const cfg = leerFormularioMarca();
    if (cfg.texto) dibujarMarca(ctx, lienzo.width, lienzo.height, cfg);
}

function aplicarMarca(evento) {
    evento.preventDefault();
    if (rolActual() !== 'admin') return;
    const cfg = leerFormularioMarca();
    if (cfg.activa && !cfg.texto) return mensaje('msgMarca', 'Ingresa el texto del sello.', true);
    if (!POSICIONES_MARCA.includes(cfg.posicion) || !(cfg.tamano in TAMANOS_MARCA)) {
        return mensaje('msgMarca', 'Configuración no válida.', true);
    }
    if (!(cfg.opacidad >= 10 && cfg.opacidad <= 80)) return mensaje('msgMarca', 'La opacidad debe estar entre 10% y 80%.', true);

    estado.marcaAgua = { ...cfg, texto: cfg.texto || estado.marcaAgua.texto };
    vaciarCacheMarca();
    renderVitrina();
    mensaje('msgMarca', cfg.activa
        ? 'Sello aplicado a las fotos de la vitrina y las fichas.'
        : 'Sello desactivado: las fotos se muestran sin sello.', false);
}

/* ---------- Paneles de Modelo y Local ---------- */

function poblarSelect(id, categorias) {
    const select = $(id);
    select.replaceChildren();
    categorias.forEach(cat => {
        select.appendChild(el('option', { text: NOMBRES_SERVICIO[cat], attrs: { value: cat } }));
    });
}

function leerAtencion(rol) {
    return Array.from(document.querySelectorAll('input[name="' + rol + 'Atencion"]:checked'))
        .map(i => i.value)
        .filter(v => v in ATENCION);
}

function prepararPanel(rol) {
    const cuenta = cuentaActual();
    if (!cuenta || cuenta.rol !== rol) return;

    const activa = cuenta.suscripcion;
    $(rol + 'Bloqueo').hidden = activa;
    $(rol === 'modelo' ? 'formModelo' : 'formLocal').hidden = !activa;
    if (!activa) return;

    const borrador = borradores[rol];
    if (!borrador.cargado) {
        // Parte de un formulario limpio para no arrastrar datos de otra cuenta
        $(rol === 'modelo' ? 'formModelo' : 'formLocal').reset();
        poblarComunas($(rol + 'Comuna'), '', 'Selecciona una comuna');

        const pub = pubDe(cuenta.id);
        if (pub) {
            $(rol + 'Nombre').value = pub.nombre;
            $(rol + 'Region').value = pub.region;
            poblarComunas($(rol + 'Comuna'), pub.region, 'Selecciona una comuna');
            $(rol + 'Comuna').value = pub.comuna;
            $(rol + 'Servicio').value = pub.categoria;
            $(rol + 'Desc').value = pub.desc;
            $(rol + 'Wsp').value = pub.wsp;
            $(rol + 'Productos').value = pub.productos;
            $(rol + 'Horarios').value = pub.horarios;
            document.querySelectorAll('input[name="' + rol + 'Atencion"]').forEach(i => {
                i.checked = pub.atencion.includes(i.value);
            });
            $(rol + 'Consent').checked = !!pub.consent;
            borrador.servicios = pub.servicios.map(s => ({ ...s }));
            borrador.fotos = [...pub.fotos];
            if (rol === 'local') $('localPromo').value = pub.promo || '';
            if (rol === 'modelo') {
                $('modeloEdad').value = pub.edad;
                $('modeloMedidas').value = pub.medidas;
                borrador.videos = pub.videos.map(v => ({ ...v }));
            }
        } else if (ubicacionValida(cuenta.region, cuenta.comuna)) {
            // Primera publicación: parte con la ubicación con que se registró la cuenta
            $(rol + 'Region').value = cuenta.region;
            poblarComunas($(rol + 'Comuna'), cuenta.region, 'Selecciona una comuna');
            $(rol + 'Comuna').value = cuenta.comuna;
        }
        borrador.cargado = true;
    }
    renderServicios(rol);
    renderMedios(rol);
}

function renderServicios(rol) {
    const lista = $(rol + 'ServLista');
    lista.replaceChildren();
    borradores[rol].servicios.forEach((s, i) => {
        lista.appendChild(el('li', {},
            el('span', { text: s.nombre }),
            el('span', { class: 'precio', text: formatoPrecio(s.precio) }),
            el('button', {
                class: 'btn-outline',
                text: 'Quitar',
                attrs: { type: 'button', 'aria-label': 'Quitar ' + s.nombre },
                on: { click: () => { borradores[rol].servicios.splice(i, 1); renderServicios(rol); } }
            })
        ));
    });
}

function agregarServicio(rol) {
    if (!puedePublicar(rol)) return;
    const msgId = rol === 'modelo' ? 'msgModelo' : 'msgLocal';
    const nombre = $(rol + 'ServNombre').value.trim();
    const textoPrecio = $(rol + 'ServPrecio').value;
    const precio = Number(textoPrecio);

    if (!nombre) return mensaje(msgId, 'Ingresa el nombre del servicio.', true);
    if (textoPrecio === '' || !Number.isInteger(precio) || precio < 0 || precio > 10000000) {
        return mensaje(msgId, 'Ingresa un precio válido en pesos chilenos.', true);
    }
    if (borradores[rol].servicios.length >= MAX_SERVICIOS) {
        return mensaje(msgId, 'Máximo ' + MAX_SERVICIOS + ' servicios.', true);
    }

    borradores[rol].servicios.push({ nombre, precio });
    $(rol + 'ServNombre').value = '';
    $(rol + 'ServPrecio').value = '';
    mensaje(msgId, '', false);
    renderServicios(rol);
}

/* --- Fotos: recorte centrado 3:4 + 720x960 + JPEG optimizado --- */

function procesarFoto(archivo) {
    return new Promise((resolver, rechazar) => {
        const origen = URL.createObjectURL(archivo);
        const img = new Image();
        img.onload = () => {
            const lienzo = document.createElement('canvas');
            lienzo.width = FOTO_ANCHO;
            lienzo.height = FOTO_ALTO;
            const ctx = lienzo.getContext('2d');
            const escala = Math.max(FOTO_ANCHO / img.width, FOTO_ALTO / img.height);
            const w = img.width * escala;
            const h = img.height * escala;
            ctx.imageSmoothingQuality = 'high';
            ctx.filter = 'contrast(1.04) saturate(1.05)'; // mejora suave; se ignora si el navegador no lo soporta
            ctx.drawImage(img, (FOTO_ANCHO - w) / 2, (FOTO_ALTO - h) / 2, w, h);
            URL.revokeObjectURL(origen);
            lienzo.toBlob(blob => {
                if (blob) resolver(URL.createObjectURL(blob));
                else rechazar(new Error('No se pudo procesar la imagen.'));
            }, 'image/jpeg', 0.85);
        };
        img.onerror = () => {
            URL.revokeObjectURL(origen);
            rechazar(new Error('No se pudo leer la imagen.'));
        };
        img.src = origen;
    });
}

// Mismo procesamiento para Modelo (máx. 6) y Local (máx. 8)
async function subirFotos(rol, evento) {
    const input = evento.currentTarget;
    const archivos = Array.from(input.files);
    input.value = '';
    if (!puedePublicar(rol)) return;

    const msgId = rol === 'modelo' ? 'msgModelo' : 'msgLocal';
    const maximo = MAX_FOTOS[rol];
    const fotos = borradores[rol].fotos;
    for (const archivo of archivos) {
        if (fotos.length >= maximo) {
            mensaje(msgId, 'Máximo ' + maximo + ' fotos.', true);
            break;
        }
        if (!TIPOS_FOTO.includes(archivo.type)) {
            mensaje(msgId, 'Las fotos deben ser JPG, PNG o WebP.', true);
            continue;
        }
        if (archivo.size > MAX_FOTO_BYTES) {
            mensaje(msgId, 'Una foto supera los 10 MB.', true);
            continue;
        }
        try {
            fotos.push(await procesarFoto(archivo));
            mensaje(msgId, '', false);
        } catch (e) {
            mensaje(msgId, e.message, true);
        }
    }
    renderMedios(rol);
}

function subirVideo(evento) {
    const input = evento.currentTarget;
    const archivo = input.files[0];
    input.value = '';
    if (!archivo || !puedePublicar('modelo')) return;

    const videos = borradores.modelo.videos;
    if (videos.length >= MAX_VIDEOS) return mensaje('msgModelo', 'Máximo ' + MAX_VIDEOS + ' videos.', true);
    if (!TIPOS_VIDEO.includes(archivo.type)) return mensaje('msgModelo', 'El video debe ser MP4 o WebM.', true);
    if (archivo.size > MAX_VIDEO_BYTES) return mensaje('msgModelo', 'El video supera los 25 MB.', true);

    videos.push({ url: URL.createObjectURL(archivo), nombre: archivo.name });
    mensaje('msgModelo', '', false);
    renderMedios('modelo');
}

function renderMedios(rol) {
    const contFotos = $(rol + 'Fotos');
    contFotos.replaceChildren();

    borradores[rol].fotos.forEach((url, i) => {
        const marco = el('div', { class: 'media-frame' },
            el('img', { attrs: { src: url, alt: 'Foto ' + (i + 1) } }));
        contFotos.appendChild(el('div', { class: 'thumb' }, marco,
            el('button', {
                class: 'btn-outline',
                text: 'Quitar',
                attrs: { type: 'button', 'aria-label': 'Quitar foto ' + (i + 1) },
                on: { click: () => { borradores[rol].fotos.splice(i, 1); renderMedios(rol); } }
            })
        ));
    });

    if (rol !== 'modelo') return;
    const contVideos = $('modeloVideos');
    contVideos.replaceChildren();

    borradores.modelo.videos.forEach((v, i) => {
        const marco = el('div', { class: 'media-frame' },
            el('video', { attrs: { src: v.url, muted: '', preload: 'metadata' } }));
        contVideos.appendChild(el('div', { class: 'thumb' }, marco,
            el('button', {
                class: 'btn-outline',
                text: 'Quitar',
                attrs: { type: 'button', 'aria-label': 'Quitar video ' + (i + 1) },
                on: { click: () => { borradores.modelo.videos.splice(i, 1); renderMedios('modelo'); } }
            })
        ));
    });
}

/* --- Guardar publicación --- */

function guardarPublicacion(rol, evento) {
    evento.preventDefault();
    const msgId = rol === 'modelo' ? 'msgModelo' : 'msgLocal';
    if (!puedePublicar(rol)) {
        return mensaje(msgId, 'Tu cuenta no puede publicar (revisa estado y suscripción).', true);
    }

    const nombre = $(rol + 'Nombre').value.trim();
    const region = $(rol + 'Region').value;
    const comuna = $(rol + 'Comuna').value;
    const categoria = $(rol + 'Servicio').value;
    const desc = $(rol + 'Desc').value.trim();
    const productos = $(rol + 'Productos').value.trim();
    const horarios = $(rol + 'Horarios').value.trim();
    const atencion = leerAtencion(rol);
    const wsp = normalizarWhatsapp($(rol + 'Wsp').value);
    const borrador = borradores[rol];

    if (!nombre) return mensaje(msgId, 'Ingresa un nombre.', true);
    if (!ubicacionValida(region, comuna)) return mensaje(msgId, 'Selecciona una región y una comuna de la lista.', true);
    if (!desc) return mensaje(msgId, 'Ingresa una descripción.', true);
    if (!CATEGORIAS_POR_ROL[rol].includes(categoria)) return mensaje(msgId, 'Categoría no válida.', true);
    if (!horarios) return mensaje(msgId, 'Ingresa los horarios de atención.', true);
    if (atencion.length === 0) return mensaje(msgId, 'Marca al menos un tipo de atención.', true);
    if (!wsp) return mensaje(msgId, 'Ingresa un celular chileno válido (ej: 987654321).', true);

    const datos = {
        cuentaId: estado.sesionId,
        tipo: rol,
        nombre,
        region,
        comuna,
        categoria,
        desc,
        productos,
        horarios,
        atencion,
        wsp,
        servicios: borrador.servicios.map(s => ({ ...s })),
        activo: true
    };

    if (rol === 'modelo') {
        const edad = Number($('modeloEdad').value);
        if ($('modeloEdad').value === '' || !Number.isInteger(edad) || edad < 18 || edad > 99) {
            return mensaje(msgId, 'La edad debe ser un número entre 18 y 99.', true);
        }
        if (borrador.fotos.length === 0) return mensaje(msgId, 'Sube al menos una foto.', true);
        if (!$('modeloConsent').checked) return mensaje(msgId, 'Debes aceptar la declaración para publicar.', true);
        datos.edad = edad;
        datos.medidas = $('modeloMedidas').value.trim();
        datos.fotos = [...borrador.fotos];
        datos.videos = borrador.videos.map(v => ({ ...v }));
        datos.consent = true;
    } else {
        // Las fotos del local son opcionales; si hay, exigen la misma declaración
        if (borrador.fotos.length > 0 && !$('localConsent').checked) {
            return mensaje(msgId, 'Para publicar fotos debes aceptar la declaración.', true);
        }
        datos.promo = $('localPromo').value.trim();
        datos.fotos = [...borrador.fotos];
        datos.videos = [];
        datos.consent = borrador.fotos.length > 0;
    }

    const existente = pubDe(estado.sesionId);
    if (existente) Object.assign(existente, datos);
    else estado.publicaciones.push({ id: estado.siguientePub++, ...datos });

    let aviso = 'Publicación guardada. Ya aparece en la vitrina (esta sesión del navegador).';
    if (!coincideUbicacion(datos)) {
        aviso += ' Ojo: hoy el filtro de ubicación (' + textoUbicacionFiltro() + ') la oculta; usa "Limpiar" para verla.';
    }
    mensaje(msgId, aviso, false);
    renderVitrina();
}

/* ---------- Vitrina (modo estándar, siempre visible) ---------- */

// Datos que se muestran al pasar el cursor sobre la foto y en la ficha
function filasInfo(pub) {
    const filas = [];
    if (pub.tipo === 'modelo') {
        filas.push(['Edad', pub.edad + ' años']);
        if (pub.medidas) filas.push(['Medidas', pub.medidas]);
    }
    const servicios = pub.servicios.map(s => s.nombre + ' ' + formatoPrecio(s.precio)).join(' · ');
    filas.push(['Servicio', NOMBRES_SERVICIO[pub.categoria] + (servicios ? ': ' + servicios : '')]);
    if (pub.productos) filas.push(['Productos', pub.productos]);
    filas.push(['Horarios', pub.horarios]);
    filas.push(['Atención', pub.atencion.map(a => ATENCION[a]).join(', ')]);
    return filas;
}

function crearInfoFlotante(pub) {
    const lista = el('dl');
    filasInfo(pub).forEach(([clave, valor]) => lista.append(el('dt', { text: clave }), el('dd', { text: valor })));
    return el('div', { class: 'media-info', attrs: { role: 'group', 'aria-label': 'Datos de ' + pub.nombre } }, lista);
}

function crearTarjeta(pub) {
    // Marco con foto + contador arriba a la derecha + datos flotantes al pasar el cursor / tocar
    const marco = el('div', { class: 'media-frame con-info', attrs: { tabindex: '0' } });
    if (pub.fotos.length > 0) {
        const img = el('img', { attrs: { alt: 'Foto de ' + pub.nombre, loading: 'lazy' } });
        ponerFoto(img, pub.fotos[0]);
        marco.appendChild(img);
        marco.appendChild(el('span', {
            class: 'badge-fotos',
            text: pub.fotos.length + (pub.fotos.length === 1 ? ' foto' : ' fotos')
        }));
    } else {
        marco.classList.add('monograma');
        marco.appendChild(el('span', { class: 'monograma-letra', text: pub.nombre.charAt(0).toUpperCase() }));
    }
    if (pub.tipo === 'local' && pub.promo) marco.appendChild(el('span', { class: 'badge-promo', text: 'PROMO' }));
    marco.appendChild(crearInfoFlotante(pub));
    marco.addEventListener('click', () => marco.classList.toggle('abierto'));
    marco.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            marco.classList.toggle('abierto');
        }
    });

    const meta = [pub.tipo === 'modelo' ? 'Modelo' : 'Local', pub.comuna];

    const cuerpo = el('div', { class: 'banner-body' },
        el('span', { class: 'badge-servicio', text: NOMBRES_SERVICIO[pub.categoria] }),
        el('h3', { class: 'banner-title', text: pub.nombre }),
        el('p', { class: 'banner-meta', text: meta.join(' · ') }),
        el('p', { class: 'banner-desc', text: pub.desc }),
        el('div', { class: 'card-actions' },
            el('button', {
                class: 'btn-outline',
                text: 'Ver ficha',
                attrs: { type: 'button' },
                on: { click: () => abrirFicha(pub) }
            })
        ),
        el('a', {
            class: 'btn-whatsapp',
            text: 'Contactar por WhatsApp',
            attrs: { href: enlaceWhatsapp(pub), target: '_blank', rel: 'noopener noreferrer' }
        })
    );

    return el('article', { class: 'banner-card' }, marco, cuerpo);
}

function renderVitrina() {
    const contenedor = $('contenedorBanners');
    contenedor.replaceChildren();

    const visibles = estado.publicaciones.filter(p =>
        publicacionVisible(p) && coincideUbicacion(p) && (estado.filtro === 'Todos' || p.categoria === estado.filtro)
    );

    const ubicacion = textoUbicacionFiltro();
    const resumen = [];
    if (estado.filtro !== 'Todos') resumen.push(NOMBRES_SERVICIO[estado.filtro]);
    if (ubicacion) resumen.push(ubicacion);
    $('vitrinaResumen').textContent = visibles.length + (visibles.length === 1 ? ' publicación' : ' publicaciones') +
        (resumen.length ? ' · ' + resumen.join(' · ') : '');

    if (visibles.length === 0) {
        let texto;
        if (ubicacion) {
            texto = 'No hay publicaciones activas' +
                (estado.filtro === 'Todos' ? '' : ' en "' + NOMBRES_SERVICIO[estado.filtro] + '"') +
                ' en ' + ubicacion + '. Prueba con otra comuna o región, o usa "Limpiar".';
        } else if (estado.filtro === 'Todos') {
            texto = 'Aún no hay publicaciones. Una modelo o un local con suscripción activa debe publicar para verlas aquí.';
        } else {
            texto = 'No hay publicaciones activas en "' + NOMBRES_SERVICIO[estado.filtro] + '".';
        }
        contenedor.appendChild(el('p', { class: 'muted', text: texto }));
        return;
    }
    visibles.forEach(p => contenedor.appendChild(crearTarjeta(p)));
}

function abrirFicha(pub) {
    const cont = $('perfilContenido');
    cont.replaceChildren();

    cont.append(
        el('h2', { class: 'perfil-titulo', text: pub.nombre }),
        el('p', {
            class: 'banner-meta',
            text: [NOMBRES_SERVICIO[pub.categoria], pub.comuna + ', ' + pub.region].join(' · ')
        }),
        el('p', { text: pub.desc })
    );

    const datos = el('dl', { class: 'ficha-datos' });
    filasInfo(pub).forEach(([clave, valor]) => datos.append(el('dt', { text: clave }), el('dd', { text: valor })));
    cont.append(datos);

    if (pub.tipo === 'local' && pub.promo) {
        cont.append(el('p', { class: 'lock-box', text: 'Promoción: ' + pub.promo }));
    }

    if (pub.fotos.length > 0) {
        const grid = el('div', { class: 'perfil-grid' });
        pub.fotos.forEach((url, i) => {
            const img = el('img', { attrs: { alt: 'Foto ' + (i + 1) + ' de ' + pub.nombre, loading: 'lazy' } });
            ponerFoto(img, url);
            grid.appendChild(el('div', { class: 'media-frame' }, img));
        });
        cont.append(el('h3', { class: 'perfil-titulo', text: 'Fotos (' + pub.fotos.length + ')' }), grid);
    }

    if (pub.videos.length > 0) {
        const grid = el('div', { class: 'perfil-grid' });
        pub.videos.forEach(v => grid.appendChild(el('div', { class: 'media-frame' },
            el('video', { attrs: { src: v.url, controls: '', preload: 'metadata', playsinline: '' } }))));
        cont.append(el('h3', { class: 'perfil-titulo', text: 'Videos' }), grid);
    }

    cont.append(el('a', {
        class: 'btn-whatsapp',
        text: 'Contactar por WhatsApp',
        attrs: { href: enlaceWhatsapp(pub), target: '_blank', rel: 'noopener noreferrer' }
    }));

    $('perfilDialog').showModal();
}

/* ---------- Inicio ---------- */

document.addEventListener('DOMContentLoaded', () => {
    iniciarValidacionEdad();

    poblarSelect('modeloServicio', CATEGORIAS_POR_ROL.modelo);
    poblarSelect('localServicio', CATEGORIAS_POR_ROL.local);

    poblarRegiones($('filtroRegion'), 'Todas las regiones');
    poblarComunas($('filtroComuna'), '', 'Todas las comunas');
    ['cuenta', 'modelo', 'local'].forEach(prefijo => {
        poblarRegiones($(prefijo + 'Region'), 'Selecciona una región');
        poblarComunas($(prefijo + 'Comuna'), '', 'Selecciona una comuna');
        $(prefijo + 'Region').addEventListener('change', () => cambiarRegionFormulario(prefijo));
    });
    $('filtroRegion').addEventListener('change', cambiarRegionFiltro);
    $('filtroComuna').addEventListener('change', cambiarComunaFiltro);
    $('filtroLimpiar').addEventListener('click', limpiarFiltroUbicacion);
    actualizarSesion();

    $('menuToggle').addEventListener('click', () => toggleMenu());
    $('btnLogin').addEventListener('click', abrirLogin);
    $('btnSalir').addEventListener('click', salir);
    $('btnPanel').addEventListener('click', alternarPanel);
    $('loginCerrar').addEventListener('click', () => $('loginDialog').close());
    $('perfilCerrar').addEventListener('click', () => $('perfilDialog').close());
    $('formLogin').addEventListener('submit', entrar);
    $('formAdminInicial').addEventListener('submit', crearAdminInicial);

    document.querySelectorAll('[data-categoria]').forEach(nodo => {
        nodo.addEventListener('click', evento => {
            evento.preventDefault();
            filtrarServicio(nodo.dataset.categoria);
        });
    });

    $('formCuenta').addEventListener('submit', crearCuenta);
    $('formMarca').addEventListener('submit', aplicarMarca);
    $('formMarca').addEventListener('input', () => {
        $('marcaOpacidadVal').textContent = $('marcaOpacidad').value + '%';
        dibujarVistaPreviaMarca();
    });
    $('formModelo').addEventListener('submit', e => guardarPublicacion('modelo', e));
    $('formLocal').addEventListener('submit', e => guardarPublicacion('local', e));
    $('modeloServAdd').addEventListener('click', () => agregarServicio('modelo'));
    $('localServAdd').addEventListener('click', () => agregarServicio('local'));
    $('modeloFoto').addEventListener('change', e => subirFotos('modelo', e));
    $('localFoto').addEventListener('change', e => subirFotos('local', e));
    $('modeloVideo').addEventListener('change', subirVideo);

    // Al tocar fuera de una foto se cierran los datos abiertos (pantallas táctiles)
    document.addEventListener('click', e => {
        document.querySelectorAll('.media-frame.abierto').forEach(m => {
            if (!m.contains(e.target)) m.classList.remove('abierto');
        });
    });

    renderVitrina();
});
