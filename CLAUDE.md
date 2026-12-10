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
node tests/evaluar_modelos.js llama3.1  # evaluates an Ollama model against the real bot prompt/tools (needs Ollama running)
node --check src/routes/finanzas.js     # syntax check
docker compose up -d --build            # container; rebuild is required to pick up code changes
python -I documentacion/taller/build_pdf.py  # course report PDF from the numbered .md files (needs markdown-it-py, PyMuPDF, Chrome/Edge)
```

- `tests/simular_bot.js` is a single script with no test filter; it runs every case. The only web routes under test are the fabriquín and anillador `liquidar_semana` ones.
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
| Empacador | `recepcion_empacadores` | `empacadores.js` | |

For the first three, a sheet goes `pendiente` → `liquidado` (production counted into stock, receipt printable) → `pagado_y_archivado` (paid from `/nomina`). `GET /nomina` in `finanzas.js` merges all three tables and **recomputes the anillador and envolvedora totals inline**, so a change to those formulas must be made in both places.

Worker roles, their tables and their code prefixes (F01, A01, E01, P01) are defined in `src/lib/empleados.js`.

There are no DB transactions: multi-step operations are sequential Supabase calls. supabase-js returns `{ error }` instead of throwing, so check it before the next write. To guard against double submits, change state with a conditional update first (`.eq('estado', 'pendiente').select('id')`, see `/liquidar_envolvedora/:id`).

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
