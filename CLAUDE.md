# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

ERP for a tobacco factory (Gato Negro): inventory, piece-rate production, payroll, machine maintenance, plus a Telegram bot. Node 20+, Express 5, EJS server-side rendering, Supabase (Postgres), deployed on Vercel. Code, comments, UI text, table names and commit messages are in Spanish.

## Commands

```bash
npm install
npm start                               # http://localhost:3000 (`npm run dev` is the same; no hot reload)
npm run test:bot                        # bot tests with Telegram, Supabase, Ollama and Gemini all faked
node --test tests/liquidacion.test.js   # fabriquín and anillador settlement, fake in-memory Supabase (add --test-name-pattern="..." for one case)
node --test tests/empleados.test.js     # worker codes and roles, fake Supabase
node --test tests/empaque.test.js       # packing math and route validation, fake Supabase (SQL functions not exercised)
node tests/evaluar_modelos.js llama3.1  # evaluates an Ollama model against the real bot prompt/tools (needs Ollama running)
node --check src/routes/finanzas.js     # syntax check
docker compose up -d --build            # container; rebuild is required to pick up code changes
python -I documentacion/taller/build_pdf.py  # course report PDF from the numbered .md files (needs markdown-it-py, PyMuPDF, Chrome/Edge)
```

- `tests/simular_bot.js` is a single script with no test filter; it runs every case. The only web routes under test are the fabriquín and anillador `liquidar_semana` ones, worker creation / code initials, the packing routes, and the basket return in `/recepcion_diaria_guardar`.
- ESLint is a devDependency but there is no config and no lint script.
- `documentacion/taller/herramientas/auditoria_a11y.js` is an accessibility/contrast audit: paste it into the browser console on a logged-in page and run `JSON.parse(window.__audit())`.

## Running locally touches real services

- `src/lib/shared.js` has a hardcoded fallback Supabase URL and publishable key, so a server started without `SUPABASE_URL`/`SUPABASE_KEY` reads and **writes the real database**. There is no local or staging DB.
- If `.env` has `TELEGRAM_TOKEN`, starting the server makes the real bot start polling (always on Windows, and anywhere outside production Vercel).
- Without `SESSION_SECRET`, a random one is generated (sessions die on restart); in production the server refuses to start.

## Architecture

### Routing

`server.js` mounts every router in `src/routes/` at `/`, with no prefixes. All routers share one URL namespace, so mount order matters, and `equipos.js` owns very generic paths (`/lista`, `/agregar`, `/editar/:id`, `/eliminar/:id`, `/:id/qr`). Check existing paths before adding one.

Auth is per route with `isAdmin` / `isAuth` from `src/lib/middleware.js`. Both answer JSON (401/403) when the request asks for JSON (`quiereJSON`, used by `UI.postJSON`) and a page or redirect otherwise. `usuarios` holds login accounts and roles (password or NFC token); workers are separate records in the `empleados_*` tables.

Form handlers respond with a redirect or with `mostrarAlerta(titulo, texto, icono, rutaDeVuelta)` (a full SweetAlert page). Dates for records come from `obtenerHoraColombia()`.

### Production chain and weekly sheets

The actual flow in code is Fabriquines → Anilladores → Envolvedoras → Empacadores (ringing happens **before** wrapping; the README lists them the other way round). Each stage moves stock in `inventario`, which is looked up by material name string (`'Tabacos'`, `` `Tabacos Anillados (${marca})` ``, `` `Tabacos Envueltos (${marca})` ``, `'Papel de Envoltura'`), and every stock change also inserts a Kardex row into `movimientos`.

| Role | Weekly sheet table | Routes | Pay calculation |
|---|---|---|---|
| Fabriquín | `recepcion_diaria` | `produccion.js`, `finanzas.js` | `src/lib/liquidacion.js` |
| Anillador | `recepcion_diaria_anilladores` | `anilladores.js` | `totalesAnillador` |
| Envolvedora | `recepcion_envolvedoras` | `operario.js` | `totalesEnvolvedora` |
| Empacador | `asignaciones_empaque`, `recepciones_empaque` (not a weekly sheet) | `empacadores.js` | `pago` in `public/js/empaque_calc.js`, per box received |

For the first three, a sheet goes `pendiente` → `liquidado` (production counted into stock, receipt printable) → `pagado_y_archivado` (paid from `/nomina`). `GET /nomina` in `finanzas.js` merges all three tables and **recomputes the anillador and envolvedora totals inline**, so a change to those formulas must be made in both places.

Worker roles, their tables and their code prefixes (F01, A01, E01, P01) are defined in `src/lib/empleados.js`. The order of `ROLES` is the numbering hierarchy, and roles sharing a letter share one sequence. A new worker takes the next free number; only changing a role's letter renumbers (`planRenumeracion`, previewed and then applied atomically by the SQL function in `v3.7_codigos_atomicos.sql`). Always create workers through `crearTrabajador`. Codes change over time, so look workers up by id, never by a code stored in historical text.

`UI.form` only sends the fields listed in its `campos`; a field without a rule is silently dropped.

Packing is the exception to the weekly-sheet flow: work is assigned (discounting `Tabacos Envueltos (marca)` and the empty boxes `Cajas Vacías x25/x50 (marca)`) and received in parts into `Cajas de 25/50 (marca)`. Stock and Kardex move inside the SQL functions of `v3.9_empaque.sql`; the unit rules (1 bulto = 1250) live in both that file and `public/js/empaque_calc.js`. Settlement and payment (`v4.0_pago_empacadores.sql`) group unsettled receptions into `liquidaciones_empaque`, listed in `/nomina`.

Elsewhere there are no DB transactions: multi-step operations are sequential Supabase calls. supabase-js returns `{ error }` instead of throwing, so check it before the next write. To guard against double submits, change state with a conditional update first (`.eq('estado', 'pendiente').select('id')`, see `/liquidar_envolvedora/:id`).

### Database changes

The schema lives in Supabase. The `*.sql` files in the repo root are applied **by hand** in the Supabase SQL Editor and do not describe the full schema. Add a new `vX.Y_*.sql` (idempotent), and make the code keep working if it has not been run yet, as `empleados.js` does for `config_codigos` and the liquidation routes do for `fecha_liquidacion`.

### Frontend

- `public/css/theme.css` is the design system: views use its tokens and component classes (`.btn` + modifiers), never hand-written colors, spacing, radii or shadows. Live catalogue at `/guia_estilos`; rationale in `documentacion/taller/05_sistema_de_diseno.md`.
- `public/js/ui.js` provides `UI.toast`, `UI.confirm`, `UI.setLoading`, `UI.postJSON`, `UI.estado`, `UI.form`, `UI.tabla`. Use these (or `data-confirm="..."` on a form or link) instead of native `confirm()`.
- The CSP is set in `server.js` with helmet. Inline scripts and handlers are allowed, but a new external origin must be added there. In EJS, escape anything interpolated into a `<script>` block (see `jsonParaScript` in `shared.js`).

### Telegram bot

`src/bot/bot_core.js` runs in the same process: polling locally, webhook (`POST /api/bot`) on Vercel. `equipos.js` also imports it to send maintenance notifications. Chat and tool calling use **Ollama** (`OLLAMA_HOST`, `OLLAMA_MODEL`); Gemini only transcribes voice notes. Access is limited to the admin IDs in the code plus `ADMIN_IDS`, and production records (typed or requested by the AI) are only written after an inline-button confirmation.

The bot's knowledge base is a fixed set of files in `documentacion/` (`EMPRESA_GATO_NEGRO.md`, `SISTEMA_ERP_Y_BOT.md`, `PERSONAL_Y_ORGANIGRAMA.md`, `FINANZAS_Y_FORMULAS.md`, `DICCIONARIO_FABRICA.md`), so renaming or moving them breaks it.

`tools/` holds one-off data migration scripts meant to be run manually; they are not part of the app.

# REGLA OBLIGATORIA: BITÁCORA DE CAMBIOS DEL PROYECTO

Siempre que realices modificaciones en el proyecto, debes registrar una entrada en la bitácora de cambios.

Esta regla es obligatoria para cualquier modificación, independientemente de su tamaño o complejidad, incluyendo correcciones de errores, nuevas funcionalidades, refactorizaciones, modificaciones de interfaz, cambios en la base de datos, ajustes de configuración y optimizaciones.

## 1. Ubicación de la bitácora

Mantén un único archivo de registro en:

`documentacion\Bitacoras\BITACORA.md`

Si el archivo o la carpeta no existen, créalos.

No elimines ni sobrescribas entradas anteriores. La bitácora debe conservar un historial cronológico acumulativo de los cambios realizados en el proyecto.

## 2. Información obligatoria de cada entrada

Cada vez que realices cambios, agrega una nueva entrada al inicio de la bitácora con la siguiente estructura:

### [AAAA-MM-DD HH:MM] - Título descriptivo del cambio

**1. ¿Qué se hizo?**
- Describe claramente los cambios realizados.
- Identifica las funcionalidades afectadas.
- Indica los archivos, componentes, módulos o servicios modificados.

**2. ¿Cómo se hizo?**
- Explica brevemente la solución técnica implementada.
- Describe la lógica aplicada.
- Menciona los métodos, funciones, estructuras o tecnologías relevantes.
- Explica cómo interactúan los componentes modificados cuando sea necesario.

**3. ¿Por qué se hizo?**
- Explica el problema que originó el cambio o la necesidad que se buscaba resolver.
- Describe la causa del problema cuando se trate de una corrección.
- Justifica las decisiones técnicas tomadas.

**4. Resultado obtenido**
- Describe el comportamiento final después de implementar el cambio.
- Indica qué problema se solucionó o qué funcionalidad se incorporó.
- Señala cualquier limitación o comportamiento pendiente.

**5. Verificaciones realizadas**
- Indica las pruebas ejecutadas.
- Registra si las pruebas fueron satisfactorias o si presentaron errores.
- Menciona si se verificó la compilación, ejecución, integración o funcionamiento de la funcionalidad.
- No afirmes que una prueba fue exitosa si realmente no se ejecutó.

## 3. Reglas de actualización

1. Registra los cambios inmediatamente después de completar cada implementación y sus verificaciones.
2. Si una tarea comprende varias modificaciones relacionadas, puedes agruparlas en una sola entrada, siempre que queden documentadas claramente.
3. Si una tarea se desarrolla en varias etapas independientes, registra cada etapa por separado.
4. Nunca modifiques entradas históricas para hacerlas coincidir con cambios posteriores.
5. Si corriges un cambio documentado anteriormente, crea una nueva entrada que explique la corrección.
6. Si una implementación queda incompleta, documenta qué se realizó y qué quedó pendiente.
7. Si se revierte una modificación, registra también la reversión y su motivo.
8. No registres como implementados cambios que solamente fueron propuestos, diagnosticados o incluidos en un plan.
9. No registres como realizados cambios que no llegaron a ejecutarse.
10. Mantén las descripciones técnicas claras, concisas y suficientemente detalladas para que otro desarrollador pueda comprender el historial sin tener que reconstruir toda la conversación.

## 4. Flujo de trabajo obligatorio

Cada vez que trabajes en una tarea que implique modificar el proyecto, sigue este procedimiento:

1. Analiza el problema o requerimiento.
2. Identifica los archivos y componentes involucrados.
3. Presenta un plan cuando el usuario solicite aprobación previa.
4. Espera la autorización correspondiente cuando sea necesaria.
5. Implementa los cambios autorizados.
6. Ejecuta las verificaciones pertinentes.
7. Registra los cambios realizados en `docs/BITACORA.md`.
8. Comprueba que la entrada haya quedado guardada correctamente.
9. Informa al usuario que la bitácora fue actualizada y resume brevemente lo documentado.

**IMPORTANTE:** La bitácora no sustituye la documentación técnica del proyecto ni los comentarios del código. Su propósito es mantener un historial comprensible de qué se cambió, cómo se implementó y por qué fue necesario.

Esta instrucción tiene carácter permanente y debe cumplirse en todas las sesiones de trabajo sobre este proyecto.