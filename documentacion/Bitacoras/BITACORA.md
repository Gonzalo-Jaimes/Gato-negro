### [2026-12-10 16:12] - Instalación de la migración v3.7 en Supabase

**1. ¿Qué se hizo?**
- Se instalaron en la base de datos de producción las funciones `tabla_de_rol`, `codigo_ocupado`, `crear_trabajador` y `aplicar_codigos`.

**2. ¿Cómo se hizo?**
- Se aplicó el contenido de `v3.7_codigos_atomicos.sql` como migración `v3_7_codigos_atomicos`.

**3. ¿Por qué se hizo?**
- La aplicación las necesita para renumerar códigos sin estados a medias y para evitar códigos repetidos en altas simultáneas. El usuario autorizó la instalación.

**4. Resultado obtenido**
- Las funciones están disponibles desde la API de Supabase. No cambió ningún trabajador, código ni inicial.
- Pendiente: confirmar en git y desplegar los cambios de código.

**5. Verificaciones realizadas**
- Las cuatro funciones existen en el esquema `public`.
- Huellas de las cuatro tablas de trabajadores, iniciales y secuencia de ids idénticas a las anteriores.
- Llamadas por la API con la clave publicable: `crear_trabajador` con un rol inexistente devolvió `rol_invalido`; `aplicar_codigos` sin cambios terminó sin error.
- No probado: la pantalla desplegada usando estas funciones (el código nuevo aún no está desplegado).

### [2026-12-10 16:11] - Prueba de las funciones SQL de v3.7 en Supabase, sin cambios permanentes

**1. ¿Qué se hizo?**
- Se probaron las funciones de `v3.7_codigos_atomicos.sql` contra la base de datos real. No se instalaron ni se modificaron datos o archivos de código.

**2. ¿Cómo se hizo?**
- Un bloque `DO` creó las funciones, las ejecutó con el rol `anon` (el que usa la aplicación) y terminó siempre con `RAISE EXCEPTION`, de modo que Postgres deshizo todo, incluida la secuencia de ids de fabriquines.

**3. ¿Por qué se hizo?**
- Las pruebas anteriores usaban una base falsa y el SQL no se había ejecutado. El usuario autorizó esta prueba.

**4. Resultado obtenido**
- Las funciones se comportaron como se esperaba.
- Pendiente: ejecutar `v3.7_codigos_atomicos.sql` en el SQL Editor de Supabase para instalarlas.

**5. Verificaciones realizadas**
- Alta en los cuatro roles: correcta.
- Código repetido en otra tabla: rechazado (`codigo_en_uso`).
- Renumeración de anilladores a F (F65 en adelante) e intercambio de códigos entre dos fabriquines: correcto, sin códigos temporales sobrantes.
- Vista previa desactualizada y código destino ocupado: rechazados sin cambios parciales.
- Después de la prueba: huellas de las cuatro tablas, iniciales y secuencia idénticas a las previas; 0 funciones instaladas.
- No probado: dos altas realmente simultáneas, y la llamada desde la aplicación a través de la API de Supabase.

### [2026-12-10 16:09] - Rol correcto al crear trabajadores y consecutivos compartidos por letra

**1. ¿Qué se hizo?**
- Se corrigió que todo trabajador nuevo quedara como Fabriquín.
- El consecutivo ahora se comparte entre los roles que usan la misma letra.
- Cambiar la inicial de un rol renumera a sus trabajadores, con vista previa y confirmación.
- El alta desde Inventario de anilladores ahora asigna código.
- El color de las cestas devueltas se toma del despacho del trabajador y no de su código escrito en el Kardex.
- Las iniciales y los códigos manuales pasan a usar una sola letra.
- Cambio de datos en Supabase (producción): en `config_codigos` se devolvieron las iniciales de anillador, envolvedora y empacador a A, E y P (las tres estaban en F). No se modificó ningún código de trabajador.
- Archivos: `src/lib/empleados.js`, `src/routes/admin.js`, `src/routes/anilladores.js`, `src/routes/produccion.js`, `views/admin/empleados.ejs`, `v3.7_codigos_atomicos.sql` (nuevo), `tests/empleados.test.js` (nuevo), `CLAUDE.md`.

**2. ¿Cómo se hizo?**
- El formulario declara la regla del campo `rol` (`UI.form` solo envía los campos con regla) y el servidor rechaza el alta sin rol en vez de asumir Fabriquín.
- `siguienteCodigo` busca el número mayor de la letra entre las cuatro tablas. Un trabajador nuevo recibe el siguiente libre y nadie más cambia.
- `planRenumeracion` ordena los roles de cada letra por jerarquía (Fabriquín, Anillador, Envolvedor, Empacador). El primero conserva sus números si ya tenía la letra y los demás continúan después.
- `POST /empleados/iniciales` devuelve la lista de cambios y solo la aplica al confirmarla, mediante la función SQL `aplicar_codigos` (todo o nada). `crear_trabajador` bloquea altas simultáneas.

**3. ¿Por qué se hizo?**
- El formulario no enviaba el rol y el servidor usaba `fabriquin` por defecto.
- El consecutivo se calculaba por tabla, así que dos roles con la misma letra chocaban.
- Al poder renumerar, buscar el historial por el texto del código podía devolver datos de otra persona.

**4. Resultado obtenido**
- Cada trabajador se guarda en el rol elegido con la letra de ese rol.
- Pendiente: ejecutar `v3.7_codigos_atomicos.sql` en el SQL Editor de Supabase. Sin ella las altas funcionan (sin protección contra altas simultáneas) y los cambios de letra que renumeran se rechazan sin modificar nada.
- Limitación: los textos del historial (Kardex, auditoría) conservan los códigos anteriores.
- Los cambios no están confirmados en git ni desplegados.

**5. Verificaciones realizadas**
- `node --test tests/empleados.test.js tests/liquidacion.test.js`: 30 de 30 correctas (base de datos falsa).
- `npm run test:bot`: 25 correctas, 0 fallos.
- `node --check` en los archivos JS modificados: sin errores.
- Navegador, con servidor y base falsos: alta de un empacador (quedó como Empacador P03) y cambio de Anillador a F (vista previa y aplicación F06–F08), sin errores de consola.
- No ejecutado: la función SQL de v3.7 contra una base de datos real (no hay Postgres local; Docker no estaba encendido).

