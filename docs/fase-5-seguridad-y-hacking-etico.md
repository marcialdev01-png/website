# Fase 5 — Seguridad y hacking ético

## Qué se reforzó
| Capa | Medida | Dónde |
|---|---|---|
| Navegador | CSP estricta (solo scripts propios, sin inline), sin referrer, sin `innerHTML`, texto siempre como `textContent` | `index.html`, `_headers` |
| Datos | RLS en **todas** las tablas; permisos por columna; ficha pública sin `user_id`, sin WhatsApp, sin rutas de originales | `0002_security.sql` |
| Anti-extracción | WhatsApp separado de la ficha y entregado solo con `reveal_contact` (30/hora por IP); `statement_timeout`; *Max rows* = 50 | `0001`, `0002` |
| Privilegios | Nadie se auto-aprueba/verifica/destaca; roles solo vía función de admin; auditoría append-only | `0001`, `0002` |
| Archivos | Originales y cédulas en buckets **privados** por carpeta de usuario; públicos solo copias con sello | `0003_storage.sql` |
| Contacto | Validación en front **y** servidor, origen permitido, tamaño máx. 8 KB, señuelo anti-bots, límite 3/hora y 8/día por IP (hash con sal), correo con HTML escapado | `contacto.js`, `functions/contacto` |
| Secretos | Ninguna clave en el código; `.gitignore` bloquea `.env`/llaves | `.gitignore`, `config.js` |

## Pruebas que ya pasan
- `node supabase/tests/rls.test.mjs` → **51/51** contra PostgreSQL real (visitante no lee contactos, usuarios, auditoría ni documentos; nadie se auto-aprueba; límite por IP; storage por carpeta).
- `node --experimental-strip-types supabase/tests/validar.test.mjs` → **17/17** (inyección, saltos de línea en correo, tipos, límites).
- Playwright (escritorio y móvil): 127 comprobaciones de fases 1–4 + formulario de contacto, con CSP activa y sin errores.

## Límites que conviene saber
- Lo que es público (fotos, descripción, comuna) **se puede copiar con captura de pantalla**; ninguna técnica lo impide. Se mitiga con sello de agua, límites de consulta, ocultar el contacto y términos de uso.
- La *anon key* de Supabase es pública por diseño: la protección son las políticas RLS.

## Autoevaluación de hacking ético (solo sobre TU proyecto)
Hazlo sobre tu propio entorno, nunca sobre terceros.
1. **Visitante hostil:** con la URL y *anon key* de tu proyecto, prueba `curl "$URL/rest/v1/listing_contacts?select=*" -H "apikey: $ANON"` → debe dar error o `[]`; igual con `users`, `contact_requests`, `verification_requests`, `audit_logs`.
2. **Escalada:** como usuario común intenta `PATCH` a tu ficha con `status=approved` o `verified=true`, y `POST` a `user_roles` → deben fallar.
3. **IDOR:** con la cuenta A intenta leer/editar ids de la cuenta B y archivos `verification/<id-de-B>/...` → deben fallar.
4. **Fuerza bruta/scraping:** llama 40 veces `reveal_contact` → debe bloquear tras 30.
5. **Cabeceras:** pega tu URL en securityheaders.com y observatory.mozilla.org.
6. **Escaneo:** OWASP ZAP *baseline* contra tu sitio de pruebas.
7. **Secretos y dependencias:** `gitleaks detect` y `npm audit` (si agregas paquetes).
8. **Cuentas:** 2FA en GitHub, registrador, hosting, Supabase y correo; mínimo de personas con rol admin.

## Pendiente antes de lanzar
Redactar términos, privacidad y canal de denuncias; Turnstile/captcha en el formulario; tarea de purga de documentos; revisión legal (Ley 21.719); prueba de restauración de respaldo.
