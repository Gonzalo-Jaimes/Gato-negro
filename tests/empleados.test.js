/**
 * Códigos y roles de trabajadores con una base de datos FALSA en memoria (no toca Supabase).
 *
 * Uso:  node --test tests/empleados.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

// ---------- Supabase falso ----------
let tablas = {};
let funciones = {};          // funciones SQL disponibles (vacío = migración v3.7 sin ejecutar)
let ultimoId = 100;
function query(tabla) {
    const filtros = [];
    let cambios = null, nuevas = null, upsert = null, uno = false;
    const q = {
        select: () => q,
        order: () => q,
        limit: () => q,
        eq: (c, v) => (filtros.push(f => String(f[c]) === String(v)), q),
        single: () => ((uno = true), q),
        maybeSingle: () => ((uno = true), q),
        ilike: (c, v) => { const t = String(v).replaceAll('%', '').toLowerCase(); return (filtros.push(f => String(f[c] || '').toLowerCase().includes(t)), q); },
        in: (c, v) => (filtros.push(f => v.includes(f[c])), q),
        update: v => ((cambios = v), q),
        insert: v => ((nuevas = v), q),
        upsert: v => ((upsert = v), q),
        then(ok, mal) {
            return Promise.resolve().then(() => {
                const filas = (tablas[tabla] = tablas[tabla] || []);
                if (upsert) {
                    upsert.forEach(u => { const f = filas.find(x => x.rol === u.rol); f ? Object.assign(f, u) : filas.push({ ...u }); });
                    return { data: upsert, error: null };
                }
                if (nuevas) {
                    const con = nuevas.map(n => ({ id: ++ultimoId, ...n }));
                    filas.push(...con);
                    return { data: uno ? con[0] : con, error: null };
                }
                const halladas = filas.filter(f => filtros.every(cumple => cumple(f)));
                if (cambios) halladas.forEach(f => Object.assign(f, cambios));
                const copia = structuredClone(halladas);
                return { data: uno ? copia[0] || null : copia, error: null };
            }).then(ok, mal);
        },
    };
    return q;
}
async function rpc(nombre, args) {
    if (!funciones[nombre]) return { data: null, error: { code: 'PGRST202', message: `Could not find the function public.${nombre}` } };
    return funciones[nombre](args);
}

const rutaShared = require.resolve(path.join(__dirname, '../src/lib/shared.js'));
require.cache[rutaShared] = {
    id: rutaShared, filename: rutaShared, loaded: true,
    exports: {
        supabase: { from: query, rpc },
        bcrypt: {},
        mostrarAlerta: titulo => 'ALERTA: ' + titulo,
        obtenerHoraColombia: () => ({ fecha: '2026-12-10', hora: '10:00' }),
        registrarAuditoria: async () => {},
    },
};

const { siguienteCodigo, planRenumeracion, REGEX_INICIAL } = require('../src/lib/empleados');
const admin = require('../src/routes/admin');
const anilladores = require('../src/routes/anilladores');
const produccion = require('../src/routes/produccion');

const INICIALES = { fabriquin: 'F', anillador: 'A', envolvedora: 'E', empacador: 'P' };
const gente = (rol, ...codigos) => codigos.map((codigo, i) => ({ rol, id: `${rol}-${i + 1}`, codigo, nombre: `${rol} ${i + 1}`, created_at: `2026-01-${String(i + 1).padStart(2, '0')}` }));
const serie = (letra, desde, hasta) => Array.from({ length: hasta - desde + 1 }, (_, i) => letra + String(desde + i).padStart(2, '0'));
const nuevos = (plan, rol) => plan.filter(c => c.rol === rol).map(c => c.despues);

// ---------- Siguiente consecutivo ----------
test('letra sin trabajadores: empieza en 01', () => {
    assert.strictEqual(siguienteCodigo([], 'E'), 'E01');
});

test('el consecutivo se comparte entre roles con la misma letra', () => {
    const todos = [...gente('fabriquin', 'F01', 'F66'), ...gente('anillador', 'F67'), ...gente('envolvedora', 'F68')];
    assert.strictEqual(siguienteCodigo(todos, 'F'), 'F69');
});

test('no rellena huecos y pasa de F99 a F100', () => {
    assert.strictEqual(siguienteCodigo(gente('fabriquin', 'F01', 'F05'), 'F'), 'F06');
    assert.strictEqual(siguienteCodigo(gente('fabriquin', 'F99'), 'F'), 'F100');
});

test('la inicial es de una sola letra', () => {
    assert.ok(REGEX_INICIAL.test('F'));
    assert.ok(!REGEX_INICIAL.test('AN'));
});

// ---------- Cambio de letra ----------
test('cambiar a una letra libre: numera desde 01 y no toca a los demás roles', () => {
    const todos = [...gente('fabriquin', 'A01', 'A02'), ...gente('anillador', 'B01'), ...gente('envolvedora', 'E01', 'E02')];
    const antes = { fabriquin: 'A', anillador: 'B', envolvedora: 'E', empacador: 'P' };
    const plan = planRenumeracion(todos, antes, { ...antes, envolvedora: 'F' });
    assert.deepStrictEqual(nuevos(plan, 'envolvedora'), ['F01', 'F02']);
    assert.strictEqual(plan.length, 2);
});

test('anillador pasa a F: continúa después del último fabriquín', () => {
    const todos = [...gente('fabriquin', ...serie('F', 1, 66)), ...gente('anillador', 'A01', 'A02', 'A03')];
    const plan = planRenumeracion(todos, INICIALES, { ...INICIALES, anillador: 'F' });
    assert.deepStrictEqual(nuevos(plan, 'anillador'), ['F67', 'F68', 'F69']);
    assert.deepStrictEqual(nuevos(plan, 'fabriquin'), []);
});

test('los roles inferiores que ya compartían la letra continúan en orden jerárquico', () => {
    const antes = { fabriquin: 'F', anillador: 'A', envolvedora: 'F', empacador: 'F' };
    const todos = [...gente('fabriquin', 'F01', 'F02'), ...gente('anillador', 'A01', 'A02'), ...gente('envolvedora', 'F03'), ...gente('empacador', 'F04')];
    const plan = planRenumeracion(todos, antes, { ...antes, anillador: 'F' });
    assert.deepStrictEqual(nuevos(plan, 'anillador'), ['F03', 'F04']);
    assert.deepStrictEqual(nuevos(plan, 'envolvedora'), ['F05']);
    assert.deepStrictEqual(nuevos(plan, 'empacador'), ['F06']);
});

test('si el rol de mayor jerarquía llega a una letra ocupada, va primero', () => {
    const todos = [...gente('fabriquin', 'F01', 'F02'), ...gente('anillador', 'A01', 'A02')];
    const plan = planRenumeracion(todos, INICIALES, { ...INICIALES, fabriquin: 'A' });
    assert.deepStrictEqual(nuevos(plan, 'fabriquin'), ['A01', 'A02']);
    assert.deepStrictEqual(nuevos(plan, 'anillador'), ['A03', 'A04']);
});

test('trabajadores sin código o duplicados reciben número sin mover a los que ya lo tienen', () => {
    const todos = [...gente('fabriquin', 'F01', 'F01', null, 'F07'), ...gente('anillador', null, 'A01')];
    const plan = planRenumeracion(todos, INICIALES, { ...INICIALES, anillador: 'F' });
    assert.deepStrictEqual(plan.filter(c => c.rol === 'fabriquin').map(c => [c.id, c.despues]), [['fabriquin-2', 'F08'], ['fabriquin-3', 'F09']]);
    assert.deepStrictEqual(plan.filter(c => c.rol === 'anillador').map(c => [c.id, c.despues]), [['anillador-2', 'F10'], ['anillador-1', 'F11']]);
});

test('no repite un código que usa a mano un rol de otra letra', () => {
    const todos = [...gente('anillador', 'A01', 'A02'), ...gente('envolvedora', 'F01')];
    const plan = planRenumeracion(todos, INICIALES, { ...INICIALES, anillador: 'F' });
    assert.deepStrictEqual(nuevos(plan, 'anillador'), ['F02', 'F03']);
});

test('sin cambio de letra no hay cambios, y aplicar dos veces no altera nada', () => {
    const todos = [...gente('fabriquin', 'F01'), ...gente('anillador', 'A01')];
    assert.deepStrictEqual(planRenumeracion(todos, INICIALES, INICIALES), []);
    const despues = { ...INICIALES, anillador: 'F' };
    const plan = planRenumeracion(todos, INICIALES, despues);
    plan.forEach(c => { todos.find(e => e.id === c.id).codigo = c.despues; });
    assert.deepStrictEqual(planRenumeracion(todos, despues, despues), []);
});

// ---------- Rutas ----------
function llamar(router, camino, body) {
    const capa = router.stack.find(c => c.route && c.route.path === camino && c.route.methods.post);
    const handler = capa.route.stack.at(-1).handle;
    return new Promise((resolve, reject) => {
        const res = {
            codigo: 200,
            status(c) { this.codigo = c; return this; },
            json(cuerpo) { resolve({ status: this.codigo, cuerpo }); },
            send(texto) { resolve({ status: this.codigo, texto }); },
            redirect(url) { resolve({ status: 302, url }); },
        };
        const req = { body, params: {}, session: { usuario: 'prueba' }, headers: { accept: 'application/json' } };
        Promise.resolve(handler(req, res)).catch(reject);
    });
}
function base(iniciales = INICIALES) {
    funciones = {};
    tablas = {
        config_codigos: Object.entries(iniciales).map(([rol, inicial]) => ({ rol, inicial })),
        empleados_fabriquines: [{ id: 1, codigo: 'F01', nombre: 'Uno' }],
        empleados_anilladores: [{ id: 'a1', codigo: 'A01', nombre: 'Dos' }],
        empleados_envolvedoras: [],
        empleados_empacadores: [],
    };
}
const persona = { nombre: 'Persona Nueva', cedula: 'CC-12345678' };

for (const [rol, tabla, codigo] of [
    ['fabriquin', 'empleados_fabriquines', 'F02'],
    ['anillador', 'empleados_anilladores', 'A02'],
    ['envolvedora', 'empleados_envolvedoras', 'E01'],
    ['empacador', 'empleados_empacadores', 'P01'],
]) {
    test(`alta de ${rol}: se guarda en su tabla con su letra`, async () => {
        base();
        const antes = tablas[tabla].length;
        const r = await llamar(admin, '/agregar_empleado', { ...persona, rol });
        assert.strictEqual(r.status, 201);
        assert.strictEqual(r.cuerpo.empleado.rol, rol);
        assert.strictEqual(r.cuerpo.empleado.codigo, codigo);
        assert.strictEqual(tablas[tabla].length, antes + 1);
    });
}

test('alta sin rol: se rechaza y no se guarda como fabriquín', async () => {
    base();
    const r = await llamar(admin, '/agregar_empleado', persona);
    assert.strictEqual(r.status, 422);
    assert.strictEqual(tablas.empleados_fabriquines.length, 1);
});

test('alta con letra compartida: toma el siguiente libre de todos los roles', async () => {
    base({ fabriquin: 'F', anillador: 'F', envolvedora: 'F', empacador: 'F' });
    tablas.empleados_anilladores[0].codigo = 'F02';
    const r = await llamar(admin, '/agregar_empleado', { ...persona, rol: 'fabriquin' });
    assert.strictEqual(r.cuerpo.empleado.codigo, 'F03');
});

test('alta con la función SQL: si otro tomó el código, calcula el siguiente', async () => {
    base();
    const pedidos = [];
    funciones.crear_trabajador = async ({ p_codigo }) => {
        pedidos.push(p_codigo);
        if (pedidos.length === 1) {
            tablas.empleados_fabriquines.push({ id: 2, codigo: p_codigo, nombre: 'Otro' });
            return { data: null, error: { message: 'codigo_en_uso' } };
        }
        return { data: { id: 3, codigo: p_codigo, ...persona }, error: null };
    };
    const r = await llamar(admin, '/agregar_empleado', { ...persona, rol: 'fabriquin' });
    assert.deepStrictEqual(pedidos, ['F02', 'F03']);
    assert.strictEqual(r.cuerpo.empleado.codigo, 'F03');
});

test('alta desde Inventario de anilladores: también asigna código', async () => {
    base();
    const r = await llamar(anilladores, '/api/anilladores/empleados', persona);
    assert.match(r.url, /ok=empleado_creado/);
    assert.strictEqual(tablas.empleados_anilladores.at(-1).codigo, 'A02');
});

const letrasAF = { ...INICIALES, anillador: 'F' };

test('cambiar iniciales: primero muestra la vista previa y no cambia nada', async () => {
    base();
    const r = await llamar(admin, '/empleados/iniciales', letrasAF);
    assert.strictEqual(r.cuerpo.requiereConfirmacion, true);
    assert.deepStrictEqual(r.cuerpo.cambios.map(c => [c.antes, c.despues]), [['A01', 'F02']]);
    assert.strictEqual(tablas.empleados_anilladores[0].codigo, 'A01');
    assert.strictEqual(tablas.config_codigos.find(c => c.rol === 'anillador').inicial, 'A');
});

test('cambiar iniciales sin la migración: no aplica nada a medias', async () => {
    base();
    const previa = await llamar(admin, '/empleados/iniciales', letrasAF);
    const r = await llamar(admin, '/empleados/iniciales', { ...letrasAF, confirmar: previa.cuerpo.firma });
    assert.strictEqual(r.status, 500);
    assert.match(r.cuerpo.mensaje, /v3\.7/);
    assert.strictEqual(tablas.empleados_anilladores[0].codigo, 'A01');
    assert.strictEqual(tablas.config_codigos.find(c => c.rol === 'anillador').inicial, 'A');
});

test('cambiar iniciales confirmado: envía todo a la función SQL en una sola llamada', async () => {
    base();
    const llamadas = [];
    funciones.aplicar_codigos = async args => { llamadas.push(args); return { data: null, error: null }; };
    const previa = await llamar(admin, '/empleados/iniciales', letrasAF);
    const r = await llamar(admin, '/empleados/iniciales', { ...letrasAF, confirmar: previa.cuerpo.firma });
    assert.strictEqual(r.cuerpo.ok, true);
    assert.strictEqual(llamadas.length, 1);
    assert.deepStrictEqual(llamadas[0].p_iniciales, letrasAF);
    assert.deepStrictEqual(llamadas[0].p_cambios, [{ rol: 'anillador', id: 'a1', antes: 'A01', despues: 'F02' }]);
});

test('cambiar iniciales sin trabajadores afectados: se guarda sin confirmación', async () => {
    base();
    const r = await llamar(admin, '/empleados/iniciales', { ...INICIALES, empacador: 'Q' });
    assert.strictEqual(r.cuerpo.ok, true);
    assert.strictEqual(tablas.config_codigos.find(c => c.rol === 'empacador').inicial, 'Q');
});

// ---------- Historial ----------
test('cestas devueltas: el color sale del despacho del trabajador, no del texto con su código', async () => {
    base();
    tablas.despachos_registro = [{ id: 1, empleado_id: 1, estado: 'entregado', color_cesta: 'Cestas Rojas' }];
    // Movimiento antiguo de OTRA persona que tuvo el código F01 antes de una renumeración
    tablas.movimientos = [{ id: 1, material: 'Cestas Azules', descripcion: 'Registro Diario (Retorno Bulto): F01 - Otra' }];
    await llamar(produccion, '/recepcion_diaria_guardar', { empleado_id: 1, lun_cestas: 2 });
    const retorno = tablas.movimientos.filter(m => m.id !== 1 && /^Cestas/.test(m.material));
    assert.deepStrictEqual(retorno.map(m => m.material), ['Cestas Rojas']);
});
