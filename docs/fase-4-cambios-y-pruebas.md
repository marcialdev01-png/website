# Fase 4 — Requerimientos (cambios y guía de pruebas)

Rama: `feature/fase-4-requerimientos` (parte de `main` con la Fase 3 ya incorporada).
Versión de demostración: todo vive en memoria del navegador; al recargar se pierde.

## Cambios por requerimiento

| N° | Requerimiento | Qué se hizo |
|---|---|---|
| 1 | Login con usuario y contraseña | Ingreso con usuario + contraseña. El administrador crea cuentas de Modelo/Local con usuario y contraseña. Contraseña: 8–72 caracteres, letras y números, distinta del usuario. Se guarda solo un hash (PBKDF2-SHA256, sal aleatoria, 150.000 iteraciones). Tras 5 fallos seguidos se bloquea el ingreso 30 s. Mensaje único "Usuario o contraseña incorrectos". |
| 2 | Tras crear el admin, no volver a mostrar "Administrador" | Se eliminó el selector de tipo de perfil: el tipo lo determina la cuenta. Solo si aún no existe administrador, el diálogo ofrece "Crear administrador" (una única vez). Luego solo aparece el ingreso normal. |
| 3 | Hasta 8 fotos de locales | Límite de 8 fotos por Local. |
| 4 | Hasta 6 fotos de modelos | Límite de 6 fotos por Modelo. |
| 5 | Cantidad de fotos arriba a la derecha de la imagen | Insignia "N fotos" en la esquina superior derecha de cada tarjeta (modelos y locales). La etiqueta PROMO pasó a la izquierda para no taparla. |
| 6 | Datos flotantes al pasar el cursor | Al pasar el cursor (o enfocar con teclado, o tocar en móvil) sobre la foto aparece un panel con: Edad, Medidas, Servicio (con precios), Productos, Horarios y Atención (Hoteles / Departamento propio / Domicilio). Los mismos datos van en la ficha. |
| 7 | Sellos de agua desde el administrador | Panel "Sello de agua en fotos" (solo admin): activar, texto, posición (centro, 3 esquinas, repetido en diagonal), tamaño, opacidad, vista previa y botón "Aplicar sello". Se estampa en las fotos públicas (tarjetas y fichas), no en videos. Si está activo, nunca se muestra la foto sin sello. |
| 8 | Banner principal | Pestañas: Todos · Masajes · Compañía · Locales · Citas y conexiones · Video llamada. El menú móvil tiene las mismas opciones (se agregó "Todos", que faltaba). |

## Ajustes y decisiones a confirmar

- **Cuentas de ejemplo eliminadas.** Ya no existen "Administrador / Modelo de prueba / Local de prueba": con contraseña no puede haber credenciales escritas en el código. Al recargar hay que crear de nuevo el administrador.
- **Categorías Packs y Videos eliminadas** (por el requerimiento 8). Las modelos siguen pudiendo subir videos (hasta 2) en su perfil. "Relajación" pasó a llamarse "Masajes". Categorías por tipo de cuenta: Modelo = Compañía, Masajes, Citas, Video llamada; Local = Locales, Masajes, Citas.
- **Datos nuevos obligatorios al publicar:** horarios de atención y al menos un tipo de atención (ambos tipos de cuenta); edad 18–99 (solo modelos). Opcionales: medidas (modelos) y productos.
- **Local y "Atención":** se ofrecen las mismas tres opciones que a las modelos. Si para locales debe ser otra lista (por ejemplo "En el local"), se cambia.
- **Edad y medidas** solo se piden a modelos.

## Limitaciones (importante)

- La contraseña y el sello de agua de esta demo corren en el navegador: **no son seguridad real**. Cualquiera puede alterar el código de la página. El control real de acceso, el sello aplicado en el servidor (para que la foto original nunca se entregue) y el guardado permanente llegan con el backend.
- El bloqueo por intentos fallidos es solo de cortesía; en producción lo aplica el servidor.
- Se requiere HTTPS (o archivo local) para las contraseñas: el navegador exige un contexto seguro para el cifrado.

## Guía de pruebas manuales

1. **Admin (req. 1 y 2):** abrir la página → "Ingresar" → debe pedir "Crear administrador". Probar contraseña corta, solo letras, sin coincidencia. Crear con `admin.portal` / `Admin2026x`. Cerrar sesión → "Ingresar": ya no aparece crear administrador ni tipo de perfil. Probar contraseña errónea y correcta.
2. **Cuentas (req. 1):** como admin, crear un Local (`spa.sur`) y una Modelo (`camila`) con región y comuna, y "Confirmar pago" para ambas. Probar usuario duplicado.
3. **Local (req. 3 y 6):** ingresar como `spa.sur`; completar datos, horarios y atención; subir 9 fotos → debe quedar en 8 con aviso. Guardar.
4. **Modelo (req. 4 y 6):** ingresar como `camila`; subir 7 fotos → quedan 6. Probar edad 17 (rechazada). Guardar.
5. **Vitrina (req. 5 y 6):** insignia "N fotos" arriba a la derecha; pasar el cursor (o tocar) sobre la foto para ver los datos; abrir "Ver ficha".
6. **Banner (req. 8):** probar cada pestaña; en celular, el menú ☰ con "Todos".
7. **Sello (req. 7):** como admin activar sello, cambiar texto/posición/tamaño/opacidad, mirar la vista previa, "Aplicar sello", y revisar tarjetas y fichas. Desactivar y comprobar que desaparece. Un Local o Modelo no ve este panel.
8. **Móvil:** repetir 3 a 7 en un ancho de ~360 px, sin scroll horizontal.

Pruebas automáticas ejecutadas en esta fase: 127 verificaciones en escritorio (1280 px) y móvil (360 px), todas correctas.
