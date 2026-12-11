### [2026-12-10 21:08] - Bodega con pestañas y filtro por rol en trabajadores

**1. ¿Qué se hizo?**
- Bodega (`/bodega`, `views/produccion/picadura.ejs`) quedó dividida en tres pestañas: "Despacho de material" (incluye las entregas recientes), "Registrar pesada" y "Sacos disponibles".
- La lista de trabajadores (`views/admin/empleados.ejs`) tiene un filtro por rol.

**2. ¿Cómo se hizo?**
- Con el sistema declarativo existente `data-pestanas` / `data-pestana` de `public/js/ui.js`.
- Como los sacos se eligen en una pestaña y se despachan en otra, se agregaron los botones "Elegir sacos" y "Continuar con el despacho" (usan `tabsMostrar`) y una barra con el total seleccionado. El panel de despacho dejó de ser fijo (sticky).
- El filtro usa la opción `filtros` de `UI.tabla` y compara con el `data-rol` de cada fila.

**3. ¿Por qué se hizo?**
- Lo pidió el usuario: separar cada apartado como en el registro de empleados y poder filtrar trabajadores por rol.

**4. Resultado obtenido**
- Cada apartado de Bodega se ve por separado y la selección de sacos se conserva al cambiar de pestaña. La lista se filtra por Fabriquín, Anillador, Envolvedor/a o Empacador y se combina con la búsqueda.

**5. Verificaciones realizadas**
- En el navegador, con un servidor temporal y datos de prueba (sin Supabase ni Telegram): cambio de pestañas, selección de un saco, estado de la meta, cálculo de la pesada y el filtro con cada rol. Sin errores en consola.
- No probado: despacho y registro de pesada contra la base real, ni vista móvil.

### [2026-12-10 20:30] - Migración v4.0 aplicada en Supabase

**1. ¿Qué se hizo?**
- Se aplicó `v4.0_pago_empacadores.sql` en la base de datos de producción (migración `v4_0_pago_empacadores`): tabla `liquidaciones_empaque`, columna `recepciones_empaque.liquidacion_id` y funciones `empaque_liquidar` y `empaque_pagar`.

**2. ¿Cómo se hizo?**
- Con el contenido del archivo, sin la consulta final de comprobación.

**3. ¿Por qué se hizo?**
- El usuario lo autorizó, para poder liquidar y pagar empacadores.

**4. Resultado obtenido**
- La base ya admite la liquidación y el pago. Pendiente: confirmar en git y desplegar el código.
- Hay una entrega sin liquidar registrada por el usuario "Claude" (asignación de 1.250 tabacos en cajas x25); no se modificó.

**5. Verificaciones realizadas**
- Las dos funciones existen; 0 liquidaciones y 339 movimientos, igual que antes.
- Desde supabase-js con la clave de la aplicación: lectura de la tabla y de la columna nuevas, y `empaque_pagar` con un id inexistente responde `ya_pagada`.
- No probado: las pantallas contra la base real.

### [2026-12-10 20:20] - Empaque: liquidación y pago de empacadores

**1. ¿Qué se hizo?**
- Los empacadores ya se pueden liquidar y pagar. En la recepción hay una sección "Por liquidar"; la liquidación genera un comprobante y se paga desde Nómina.
- Archivos: `v4.0_pago_empacadores.sql` (nuevo), `src/routes/empacadores.js`, `src/routes/finanzas.js`, `public/js/empaque_calc.js`, `views/finanzas/formato_liquidacion_empacador.ejs` (nuevo), `views/finanzas/nomina.ejs`, `views/produccion/empaque_recepcion.ejs`, `tests/empaque.test.js`, `CLAUDE.md` y dos documentos.

**2. ¿Cómo se hizo?**
- Pago por caja completa recibida: $140 la de 25 y $400 la de 50 (tarifas de `FINANZAS_Y_FORMULAS.md`). Cada liquidación guarda los precios usados.
- `empaque_liquidar` agrupa las entregas sin liquidar de un empacador y rechaza si el total cambió desde que se mostró. `empaque_pagar` marca la liquidación como pagada y registra la salida de dinero en el Kardex en la misma transacción.

**3. ¿Por qué se hizo?**
- El usuario pidió la liquidación y el pago de los empacadores, que habían quedado fuera.

**4. Resultado obtenido**
- Código listo. Pendiente: aplicar `v4.0_pago_empacadores.sql` en Supabase; mientras tanto la recepción avisa y todo lo demás sigue funcionando.

**5. Verificaciones realizadas**
- `tests/empaque.test.js`, `tests/liquidacion.test.js` y `tests/empleados.test.js`: 69 de 69.
- SQL probado en Supabase con el rol `anon` dentro de una transacción deshecha: 7 comprobaciones correctas (total desactualizado, liquidar, marcar entregas, respaldo, doble liquidación, Kardex, doble pago). No quedó tabla, función ni dato.
- Navegador con base falsa: liquidar, comprobante, Nómina y pagar.
- No probado: las pantallas contra la base real.

### [2026-12-10 20:05] - Migración v3.8 aplicada en Supabase

**1. ¿Qué se hizo?**
- Se aplicó `v3.8_cantidades_numeric.sql` en la base de datos de producción (migración `v3_8_cantidades_numeric`): `inventario.cantidad` y `movimientos.cantidad` pasaron de `real` a `numeric(14,3)`.

**2. ¿Cómo se hizo?**
- Con el bloque `DO` del archivo, sin cambios, más la recarga del esquema de la API.

**3. ¿Por qué se hizo?**
- El usuario lo pidió. `real` perdía unidades en cantidades grandes.

**4. Resultado obtenido**
- Las dos columnas son `numeric(14,3)`. `Tabacos` ahora se lee con su valor guardado, 785.068.480 (antes 785.068.000).
- Pendiente: corregir ese valor con un conteo físico; la migración no cambia existencias.

**5. Verificaciones realizadas**
- Mismas filas (43 de inventario, 334 movimientos) y huella de cantidades idéntica antes y después.
- Asignación y recepción de Empaque probadas con el rol `anon` sobre las columnas nuevas, en un bloque deshecho con una excepción: resultados correctos.
- supabase-js devuelve `cantidad` como número.
- No probado: las pantallas desplegadas contra las columnas convertidas.

### [2026-12-10 19:52] - Empaque descuenta cajas vacías; migración v3.9 aplicada en Supabase

**1. ¿Qué se hizo?**
- Al asignar trabajo ahora se descuentan las cajas vacías (`Cajas Vacías x25/x50 (marca)`) además del tabaco.
- Se aplicó `v3.9_empaque.sql` en la base de datos de producción (migración `v3_9_empaque`), con autorización del usuario: tablas `asignaciones_empaque` y `recepciones_empaque`, cuatro funciones y ocho filas nuevas de inventario en cero.
- Archivos: `v3.9_empaque.sql`, `src/routes/empacadores.js`, `public/js/empaque_calc.js`, `views/produccion/empaque_despacho.ejs`, `tests/empaque.test.js`, `CLAUDE.md`, `LINEA_DE_PRODUCCION_PLATAFORMA.md`.

**2. ¿Cómo se hizo?**
- `empaque_asignar` descuenta `cantidad ÷ presentación` cajas completas; `empaque_anular` devuelve las no usadas; una recepción con exceso autorizado descuenta las cajas adicionales. Si faltan cajas, la operación completa se rechaza (`sin_cajas`).
- La pantalla de asignación muestra las cajas vacías disponibles y cuántas faltan.

**3. ¿Por qué se hizo?**
- El usuario pidió que al asignar trabajo se descuenten las cajas vacías entregadas. Reemplaza lo anotado como pendiente en la entrada anterior.

**4. Resultado obtenido**
- La base de datos ya tiene lo necesario para Empaque. Las cajas vacías están en cero: hay que ingresarlas en el Kardex (Insumos) antes de poder asignar.
- Pendiente: confirmar en git y desplegar el código.

**5. Verificaciones realizadas**
- Funciones SQL probadas en Supabase con el rol `anon`, dentro de un bloque deshecho con una excepción: 24 comprobaciones correctas, 0 fallos (asignar, parciales, completar, sobrante, anular, exceso, falta de cajas o tabaco, envíos repetidos, empleado inválido).
- Después de la prueba: existencias anteriores idénticas, 334 movimientos como antes, 0 asignaciones y 0 recepciones.
- Lectura de las tablas y llamada a una función desde supabase-js con la clave de la aplicación.
- `node --test tests/empaque.test.js`: 30 de 30. Navegador con base falsa: aviso de cajas faltantes, bloqueo y asignación correcta.
- No probado: la pantalla desplegada escribiendo en la base real.

### [2026-12-10 19:40] - Empaque: asignación y recepción ligadas al inventario; cajas vacías en el Kardex

**1. ¿Qué se hizo?**
- Se rehízo el módulo de Empaque en dos operaciones: asignación de trabajo (`/despachos_empaque`) y recepción de producción (`/empacadores/recepcion`), con entregas parciales, historial y anulación.
- Archivos nuevos: `v3.9_empaque.sql`, `public/js/empaque_calc.js`, `tests/empaque.test.js`.
- Reescritos: `src/routes/empacadores.js`, `views/produccion/empaque_despacho.ejs`, `views/produccion/empaque_recepcion.ejs`.
- Eliminadas de `src/routes/operario.js` las rutas viejas (`/despachos_empaque`, `/asignar_despacho`, `/recibir_empaque/:id`).
- Kardex: en Insumos se pueden ingresar `Cajas Vacías x25` y `x50`, de Gato e Intabaca.
- Corrección en `src/routes/admin.js`: retiros y ventas guardaban en el Kardex el nombre recortado, sin la marca.
- Documentación actualizada: línea de producción, diccionario, fórmulas y `CLAUDE.md`.

**2. ¿Cómo se hizo?**
- Tablas `asignaciones_empaque` y `recepciones_empaque`. Las funciones `empaque_asignar`, `empaque_recibir` y `empaque_anular` mueven inventario y Kardex en una sola transacción, bloqueando filas; cada formulario envía una clave única para no registrar dos veces.
- El tabaco se descuenta de `Tabacos Envueltos (marca)` al asignar; al recibir se suman cajas completas a `Cajas de 25/50 (marca)`, contadas sobre el acumulado. Al completar, el sobrante que no llena caja vuelve al origen.
- Solo se listan empacadores activos de `empleados_empacadores`. El exceso sobre lo asignado requiere casilla de autorización y motivo.

**3. ¿Por qué se hizo?**
- La liquidación de empaque fallaba (la consulta pedía una relación inexistente en la base), la asignación usaba cuentas de usuario en vez de empleados, el bulto valía 2.100 en vez de 1.250 y la recepción no tocaba el inventario.

**4. Resultado obtenido**
- Flujo completo de asignación a recepción con dos tipos: Envuelto Gato y Envuelto Intabaca.
- **Pendiente:** ejecutar `v3.9_empaque.sql` en Supabase (sin él las pantallas muestran un aviso y no guardan) y desplegar.
- Las tablas viejas `recepcion_empacadores` y `pedidos` no se borran. Empaque sigue sin cálculo de pago. La asignación no descuenta cajas vacías.

**5. Verificaciones realizadas**
- `node --test tests/empaque.test.js`: 29 de 29 (cálculos y validaciones de rutas, con base falsa).
- Navegador con servidor y base falsos: los casos de la tabla de cajas, una asignación, una recepción parcial, el bloqueo de un exceso sin autorizar, ingreso de cajas vacías y vista móvil.
- **No probado:** las funciones SQL de `v3.9_empaque.sql` contra una base de datos real.

### [2026-12-10 19:26] - Migración v3.8 propuesta: cantidades de inventario y Kardex a `numeric`

**1. ¿Qué se hizo?**
- Se diagnosticó la pérdida de precisión de `inventario.cantidad` y `movimientos.cantidad` (tipo `real`).
- Se creó `v3.8_cantidades_numeric.sql`, que convierte ambas columnas a `numeric(14,3)`. **No se ha aplicado en la base real.**
- No se modificó código de la aplicación.

**2. ¿Cómo se hizo?**
- Bloque `DO` que solo altera la columna si todavía es `real` (idempotente). Los enteros conservan el valor exacto guardado; los decimales se convierten con los dígitos justos (`extra_float_digits = 1`).
- Al final recarga el esquema de la API (`NOTIFY pgrst`) y muestra el tipo resultante.

**3. ¿Por qué se hizo?**
- `real` solo guarda enteros exactos hasta 16.777.216, y además la API lo devuelve con 6 cifras significativas: `Tabacos` guarda 785.068.480 y la aplicación lee 785.068.000, así que sumar o restar cientos de unidades puede perderse. El redondeo de lectura afecta desde 1.000.000 (`Anillos (Gato)`, 1.049.000).
- Se eligió escala 3 porque el código calcula en JavaScript y un `numeric` sin escala guardaría residuos como 18724.799999999996.

**4. Resultado obtenido**
- Solo una fila supera 16.777.216: `Tabacos` (id 15). El Kardex explica un neto de unas 149.500 unidades y su mayor movimiento es de 20.000, así que los 785 millones no son existencias reales. El mayor movimiento de toda la tabla es 1.000.000 (`Anillos (Gato)`, "Ingreso manual" del usuario "Claude", 2026-11-19, aparentemente de prueba).
- Leen o escriben estas columnas: `admin.js`, `anilladores.js`, `finanzas.js`, `operario.js`, `produccion.js` y `bot_core.js`. Ninguno necesita cambios: `numeric` llega como número.
- Pendiente: ejecutar el SQL en el SQL Editor; corregir con un conteo físico el valor de `Tabacos` (la migración no cambia existencias). `historial_ingresos.cantidad` y `pedidos.cantidad` siguen en `real`.

**5. Verificaciones realizadas**
- Ensayo en Supabase sobre copias temporales de las dos tablas (35 y 334 filas), deshecho con una excepción: dos pasadas hicieron solo 2 `ALTER`, ninguna fila cambió de valor al compararla como `real`, y `Tabacos + 7` dio 785068487.
- Lectura con supabase-js de columnas `numeric` existentes (`sacos_picadura.peso_kg`, `recepcion_envolvedoras.precio_cesta`): devuelven `number`.
- `npm run test:bot`: 25 ok, 0 fallos. `node --test tests/liquidacion.test.js`: 6 de 6.
- No probado: la aplicación contra las columnas ya convertidas.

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

