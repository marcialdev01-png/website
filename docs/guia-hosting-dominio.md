# Guía: comprar dominio y hosting, y dónde alojar página y base de datos

> No soy abogado: antes de lanzar, una revisión legal breve (contenido para adultos, Ley 21.719 de datos personales, términos) vale más que cualquier ajuste técnico.
> Los precios cambian: **no los fijo aquí**; verifícalos en cada sitio el día de la compra.

## 1. Arquitectura recomendada (simple y portable)

| Pieza | Qué es | Dónde |
|---|---|---|
| Página (HTML/CSS/JS) | Archivos estáticos | Cloudflare Pages, Netlify o Vercel (o GitHub Pages mientras pruebas) |
| Base de datos + login + fotos | PostgreSQL con RLS, Auth y Storage | Supabase, región **São Paulo (sa-east-1)**, la más cercana a Chile |
| Función de contacto + correo | `supabase/functions/contacto` + Resend | Supabase Edge Functions |
| Correo del equipo | `contacto@tudominio` | Zoho Mail, Google Workspace o Proton (el que prefieras) |

Todo usa **PostgreSQL estándar y archivos estáticos**: si un proveedor te suspende, migras con `pg_dump` y subes los archivos a otro lado en horas.

## 2. Riesgo clave: políticas de contenido para adultos
Mi revisión de las políticas públicas (diciembre 2026):
- Vercel y Supabase no mencionan explícitamente contenido adulto consensuado, pero prohíben contenido obsceno/gráfico e ilegal, y Supabase puede suspender por riesgo reputacional.
- Hetzner prohíbe expresamente "material pornográfico u obsceno" (§8.2): **no lo uses**.
- DigitalOcean y Cloudflare: poco claro según el producto (CDN vs. hosting).

**Qué hacer:** (1) mantén el sitio como directorio **no explícito** (sin desnudos ni descripciones sexuales); (2) antes de pagar, escribe a soporte de Supabase y del hosting estático: *"directorio de servicios de masajes/compañía para mayores de 18, sin contenido explícito, ¿permitido?"* y **guarda la respuesta**; (3) la prohibición de servicios ilegales (trata, menores, coerción) ya está cubierta por la moderación, verificación y denuncias del diseño.

## 3. Dominio "privado"
- **.cl (NIC Chile, nic.cl):** exige RUT y **publica el nombre del titular**; no hay opción de ocultarlo. Para privacidad: inscríbelo a nombre de una **empresa/SpA** (no de tu persona) o usa un dominio internacional.
- **.com / .net / .lat (registrador internacional):** con **WHOIS privacy** (Cloudflare Registrar, Namecheap o Porkbun la incluyen; verifica) tus datos no se publican.
- Pasos: (1) busca disponibilidad; (2) elige 1 registrador y crea la cuenta con un correo propio **y 2FA**; (3) compra el dominio con privacidad WHOIS activa y **bloqueo de transferencia** (registrar lock); (4) activa renovación automática; (5) activa DNSSEC si el registrador lo ofrece; (6) apunta los DNS a Cloudflare o al hosting.
- Guarda las claves en un gestor de contraseñas; nunca en el repositorio.

## 4. Paso a paso de despliegue
1. **Supabase:** crea el proyecto (región São Paulo, contraseña fuerte del DB en el gestor). En *SQL Editor* ejecuta en orden `0001`, `0002`, `0003`, `0004` de `supabase/migrations/`.
2. **Ajustes de seguridad en Supabase:** *Settings → API → Exposed schemas* = solo `public`; **Max rows = 50**; *Auth →* desactiva "Allow new users to sign up" si las cuentas las crea el admin (o exige confirmación de correo), activa protección contra contraseñas filtradas y MFA para admin.
3. **Primer administrador:** crea el usuario en *Auth → Users* y asígnale rol en SQL: `insert into public.user_roles (user_id, role) values ('<uuid>', 'admin');`
4. **Sal anti-abuso:** `alter database postgres set app.ip_salt = '<texto-aleatorio-largo>';`
5. **Correo:** crea cuenta en Resend, verifica tu dominio (registros SPF/DKIM en el DNS) y genera una API key.
6. **Función de contacto:**
   ```
   supabase link --project-ref <ref>
   supabase secrets set RESEND_API_KEY=... CONTACT_TO_EMAIL=contacto@tudominio CONTACT_FROM_EMAIL="Portal <no-responder@tudominio>" ALLOWED_ORIGIN=https://www.tudominio IP_SALT=<otro-texto-aleatorio>
   supabase functions deploy contacto --no-verify-jwt
   ```
7. **Página:** en `config.js` pon `CONTACT_ENDPOINT` con la URL de la función. Sube el sitio al hosting estático; el archivo `_headers` aplica las cabeceras de seguridad (Cloudflare Pages/Netlify).
8. **Prueba real:** envía un contacto desde el sitio y confirma que llega el correo y que la fila queda en `contact_requests`.
9. **Respaldos:** activa backups en Supabase (los diarios vienen según plan; PITR es de pago) y haz un `pg_dump` mensual a un lugar tuyo.

## 5. Estado honesto
- El front de **demostración** sigue guardando cuentas/fichas en memoria del navegador: conectarlo a Supabase (Auth + tablas) es el siguiente paso de desarrollo. La base de datos y las políticas ya están listas y probadas.
- La purga automática de documentos de verificación (columna `purge_after`) está modelada, **pero el trabajo programado que borra los archivos aún no está escrito**.
- No hay pagos reales: los planes de pago están inactivos y en $0 hasta que definas tarifas y pasarela (Flow, Webpay, MercadoPago).
