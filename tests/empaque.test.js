/**
 * Empaque: cálculos y validaciones de las rutas con una base de datos FALSA (no toca Supabase).
 * El movimiento de inventario ocurre dentro de las funciones SQL de v3.9_empaque.sql, que aquí no se ejecutan:
 * estas pruebas solo comprueban qué se les envía y cómo se interpreta su respuesta.
 *
 * Uso:  node --test tests/empaque.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

const calc = require('../public/js/empaque_calc');

// ---------- Supabase falso ----------
let tablas = {};
let llamadas = [];
let respuestaRpc = null;
function query(tabla) {
    const filtros = [];
    const q = {
        select: () => q,
        order: () => q,
        limit: () => q,
        eq: (c, v) => (filtros.push(f => String(f[c]) === String(v)), q),
        in: (c, v) => (filtros.push(f => v.includes(f[c])), q),
        is: (c, v) => (filtros.push(f => (f[c] ?? null) === v), q),
        then(ok, mal) {
            const filas = tablas[tabla];
            const r = filas
                ? { data: filas.filter(f => filtros.every(cumple => cumple(f))), error: null }
                : { data: null, error: { code: 'PGRST205', message: `Could not find the table 'public.${tabla}'` } };
            return Promise.resolve(r).then(ok, mal);
        },
    };
    return q;
}
async function rpc(nombre, args) {
    llamadas.push({ nombre, args });
    return respuestaRpc || { data: { id: 'a1', repetida: false }, error: null };
}

const rutaShared = require.resolve(path.join(__dirname, '../src/lib/shared.js'));
require.cache[rutaShared] = {
    id: rutaShared, filename: rutaShared, loaded: true,
    exports: {
        supabase: { from: query, rpc },
        mostrarAlerta: (titulo, texto, icono, vuelta) => ({ titulo, texto, icono, vuelta }),
        obtenerHoraColombia: () => ({ fecha: '2026-12-10', hora: '10:00' }),
    },
};
const router = require('../src/routes/empacadores');

async function llamar(metodo, ruta, { body = {}, params = {} } = {}) {
    const capa = router.stack.find(c => c.route && c.route.path === ruta && c.route.methods[metodo]);
    assert.ok(capa, `No existe la ruta ${metodo.toUpperCase()} ${ruta}`);
    const manejador = capa.route.stack.at(-1).handle;
    const res = {
        codigo: 200,
        status(c) { this.codigo = c; return this; },
        send(x) { this.enviado = x; return this; },
        render(vista, datos) { this.vista = vista; this.datos = datos; return this; },
        redirect(a) { this.destino = a; return this; },
    };
    await manejador({ body, params, query: {}, session: { usuario: 'admin', rol: 'admin' } }, res);
    return res;
}

const EMP = '11111111-1111-4111-8111-111111111111';
const ASIG = '22222222-2222-4222-8222-222222222222';
const CLAVE = '33333333-3333-4333-8333-333333333333';
const asignar = extra => llamar('post', '/empacadores/asignar', { body: { empleado_id: EMP, tipo: 'gato', cantidad: '1250', presentacion: '25', clave: CLAVE, ...extra } });
const recibir = extra => llamar('post', '/empacadores/recibir', { body: { asignacion_id: ASIG, bultos: '1', sueltos: '0', clave: CLAVE, ...extra } });

test.beforeEach(() => {
    llamadas = [];
    respuestaRpc = null;
    tablas = {
        empleados_empacadores: [{ id: EMP, nombre: 'Ana', codigo: 'P01', estado: true }, { id: 'x', nombre: 'Baja', estado: false }],
        inventario: [{ material: 'Tabacos Envueltos (Gato)', cantidad: 9000 }, { material: 'Tabacos Envueltos (Intabaca)', cantidad: 4000 }, { material: 'Tabacos', cantidad: 1 },
            { material: 'Cajas Vacías x25 (Gato)', cantidad: 80 }, { material: 'Cajas Vacías x50 (Intabaca)', cantidad: 12 }],
        asignaciones_empaque: [
            { id: ASIG, empleado_id: EMP, tipo: 'gato', cantidad: 2500, presentacion: 50, recibido: 1250, estado: 'parcial' },
            { id: 'cerrada', empleado_id: EMP, tipo: 'gato', cantidad: 50, presentacion: 50, recibido: 50, estado: 'completada' },
        ],
        recepciones_empaque: [],
        liquidaciones_empaque: [],
    };
});

// ---------- Cálculos ----------
for (const [cantidad, presentacion, cajas] of [[1250, 25, 50], [1250, 50, 25], [2500, 25, 100], [2500, 50, 50], [1300, 50, 26], [1300, 25, 52]]) {
    test(`${cantidad} tabacos en cajas x${presentacion} son ${cajas} cajas exactas`, () => {
        const d = calc.desglose(cantidad, presentacion);
        assert.strictEqual(d.cajas, cajas);
        assert.strictEqual(d.excedente, 0);
    });
}

test('una cantidad no divisible muestra el excedente sin redondear', () => {
    assert.deepStrictEqual(calc.desglose(1315, 50), { bultos: 1, sueltos: 65, cajas: 26, excedente: 15 });
    assert.deepStrictEqual(calc.desglose(1315, 25), { bultos: 1, sueltos: 65, cajas: 52, excedente: 15 });
});

test('1 bulto son 1.250 tabacos y se suman los adicionales', () => {
    assert.strictEqual(calc.total(1, 0), 1250);
    assert.strictEqual(calc.total(2, 0), 2500);
    assert.strictEqual(calc.total(1, 100), 1350);
});

test('solo se aceptan enteros no negativos', () => {
    assert.strictEqual(calc.entero('1250'), 1250);
    assert.strictEqual(calc.entero(''), 0);
    for (const malo of ['-1', '1.5', '1,5', 'abc', '1e3', '99999999999']) assert.strictEqual(calc.entero(malo), null, malo);
});

test('hay exactamente dos tipos, cada uno con su propio inventario', () => {
    assert.deepStrictEqual(Object.values(calc.TIPOS).map(t => t.origen), ['Tabacos Envueltos (Gato)', 'Tabacos Envueltos (Intabaca)']);
});

// ---------- Pantallas ----------
test('asignación: solo empacadores activos y solo los dos inventarios de envueltos', async () => {
    const r = await llamar('get', '/despachos_empaque');
    assert.strictEqual(r.vista, 'produccion/empaque_despacho');
    assert.deepStrictEqual(r.datos.empleados.map(e => e.nombre), ['Ana']);
    assert.deepStrictEqual(r.datos.disponibles, { gato: 9000, intabaca: 4000 });
    assert.deepStrictEqual(r.datos.abiertas.map(a => [a.id, a.empleado, a.pendiente]), [[ASIG, 'Ana', 1250]]);
    assert.strictEqual(r.datos.faltaMigracion, false);
    assert.deepStrictEqual(r.datos.cajasVacias, { gato: { 25: 80, 50: 0 }, intabaca: { 25: 0, 50: 12 } });
});

test('sin la migración v3.9 las pantallas avisan en vez de fallar', async () => {
    delete tablas.asignaciones_empaque;
    delete tablas.recepciones_empaque;
    for (const ruta of ['/despachos_empaque', '/empacadores/recepcion']) {
        const r = await llamar('get', ruta);
        assert.strictEqual(r.datos.faltaMigracion, true, ruta);
    }
});

// ---------- Asignar ----------
test('asignar envía a la base el empacador, tipo, cantidad y presentación', async () => {
    const r = await asignar({ tipo: 'intabaca', cantidad: '1300', presentacion: '50' });
    assert.strictEqual(llamadas.length, 1);
    assert.strictEqual(llamadas[0].nombre, 'empaque_asignar');
    const a = llamadas[0].args;
    assert.deepStrictEqual([a.p_empleado, a.p_tipo, a.p_cantidad, a.p_presentacion, a.p_clave], [EMP, 'intabaca', 1300, 50, CLAVE]);
    assert.strictEqual(r.enviado.icono, 'success');
});

for (const [nombre, extra] of [
    ['un empleado que no es empacador', { empleado_id: '44444444-4444-4444-8444-444444444444' }],
    ['un empacador inactivo', { empleado_id: 'x' }],
    ['un tipo de tabaco desconocido', { tipo: 'anillado' }],
    ['una presentación distinta de 25 o 50', { presentacion: '1500' }],
    ['cantidad cero', { cantidad: '0' }],
    ['cantidad decimal', { cantidad: '12.5' }],
    ['cantidad negativa', { cantidad: '-25' }],
    ['un envío sin clave', { clave: '' }],
]) {
    test(`no asigna con ${nombre}`, async () => {
        const r = await asignar(extra);
        assert.strictEqual(llamadas.length, 0);
        assert.notStrictEqual(r.enviado.icono, 'success');
    });
}

test('stock insuficiente se explica al usuario', async () => {
    respuestaRpc = { data: null, error: { message: 'stock_insuficiente:900' } };
    const r = await asignar({});
    assert.strictEqual(r.enviado.icono, 'error');
    assert.match(r.enviado.texto, /900/);
});

test('sin cajas vacías suficientes se dice cuántas hay y dónde ingresarlas', async () => {
    respuestaRpc = { data: null, error: { message: 'sin_cajas:12' } };
    const r = await asignar({});
    assert.strictEqual(r.enviado.icono, 'error');
    assert.match(r.enviado.texto, /cajas vacías.*12.*Kardex/);
});

test('un envío repetido no se anuncia como una asignación nueva', async () => {
    respuestaRpc = { data: { id: 'a1', repetida: true }, error: null };
    const r = await asignar({});
    assert.strictEqual(r.enviado.icono, 'info');
});

test('si falta la función SQL se pide ejecutar la migración', async () => {
    respuestaRpc = { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } };
    const r = await asignar({});
    assert.match(r.enviado.texto, /v3\.9_empaque\.sql/);
});

// ---------- Recibir ----------
test('recibir envía bultos y tabacos adicionales por separado', async () => {
    const r = await recibir({ bultos: '1', sueltos: '100' });
    assert.strictEqual(llamadas[0].nombre, 'empaque_recibir');
    const a = llamadas[0].args;
    assert.deepStrictEqual([a.p_asignacion, a.p_bultos, a.p_sueltos, a.p_permitir_exceso], [ASIG, 1, 100, false]);
    assert.strictEqual(r.enviado.icono, 'success');
});

test('no recibe cantidades vacías, negativas o decimales', async () => {
    for (const extra of [{ bultos: '0', sueltos: '0' }, { bultos: '-1' }, { sueltos: '1.5' }, { asignacion_id: '' }]) await recibir(extra);
    assert.strictEqual(llamadas.length, 0);
});

test('el exceso solo se autoriza marcando la casilla y escribiendo el motivo', async () => {
    await recibir({ permitir_exceso: '1', motivo: '   ' });
    assert.strictEqual(llamadas.length, 0);
    await recibir({ permitir_exceso: '1', motivo: 'Sobró del lote' });
    assert.deepStrictEqual([llamadas[0].args.p_permitir_exceso, llamadas[0].args.p_motivo], [true, 'Sobró del lote']);
});

test('exceder lo pendiente sin autorizarlo muestra cuánto faltaba', async () => {
    respuestaRpc = { data: null, error: { message: 'excede_pendiente:1250' } };
    const r = await recibir({ bultos: '2' });
    assert.strictEqual(r.enviado.icono, 'error');
    assert.match(r.enviado.texto, /1\.250/);
});

// ---------- Anular ----------
test('anular llama a la función con la asignación', async () => {
    respuestaRpc = { data: { devuelto: 1250 }, error: null };
    const r = await llamar('post', '/empacadores/anular/:id', { params: { id: ASIG } });
    assert.deepStrictEqual([llamadas[0].nombre, llamadas[0].args.p_asignacion], ['empaque_anular', ASIG]);
    assert.match(r.enviado.texto, /1\.250/);
});

// ---------- Liquidación y pago ----------
const LIQ = '66666666-6666-4666-8666-666666666666';

test('se paga $140 por caja x25 y $400 por caja x50 (un bulto: $7.000 y $10.000)', () => {
    assert.strictEqual(calc.pago(50, 0), 7000);
    assert.strictEqual(calc.pago(0, 25), 10000);
    assert.strictEqual(calc.pago(2, 3), 1480);
});

test('por liquidar: suma por empacador solo las entregas sin liquidar', async () => {
    tablas.recepciones_empaque = [
        { id: 'r1', asignacion_id: ASIG, cajas: 27, liquidacion_id: null },
        { id: 'r2', asignacion_id: ASIG, cajas: 23, liquidacion_id: null },
        { id: 'r3', asignacion_id: ASIG, cajas: 99, liquidacion_id: LIQ },
    ];
    const r = await llamar('get', '/empacadores/recepcion');
    assert.deepStrictEqual(r.datos.porLiquidar, [{ empleado_id: EMP, empleado: 'Ana', cajas25: 0, cajas50: 50, total: 20000 }]);
    assert.strictEqual(r.datos.faltaPago, false);
});

test('sin la migración v4.0 la recepción sigue funcionando y avisa', async () => {
    delete tablas.liquidaciones_empaque;
    const r = await llamar('get', '/empacadores/recepcion');
    assert.strictEqual(r.datos.faltaPago, true);
    assert.strictEqual(r.datos.faltaMigracion, false);
});

test('liquidar envía el total que vio el usuario y abre el comprobante', async () => {
    respuestaRpc = { data: { id: LIQ, total: 20000 }, error: null };
    const r = await llamar('post', '/empacadores/liquidar', { body: { empleado_id: EMP, total: '20000' } });
    const a = llamadas[0].args;
    assert.deepStrictEqual([llamadas[0].nombre, a.p_empleado, a.p_total_visto, a.p_precio_25, a.p_precio_50], ['empaque_liquidar', EMP, 20000, 140, 400]);
    assert.strictEqual(r.destino, `/empacadores/liquidacion/${LIQ}?liquidado=1`);
});

for (const [codigo, texto] of [['nada_que_liquidar', /no tiene entregas/], ['cambio_total:24000', /24\.000/]]) {
    test(`liquidar explica el error ${codigo}`, async () => {
        respuestaRpc = { data: null, error: { message: codigo } };
        const r = await llamar('post', '/empacadores/liquidar', { body: { empleado_id: EMP, total: '20000' } });
        assert.match(r.enviado.texto, texto);
    });
}

test('pagar llama a la función y vuelve a Nómina', async () => {
    const r = await llamar('post', '/empacadores/pagar/:id', { params: { id: LIQ } });
    assert.deepStrictEqual([llamadas[0].nombre, llamadas[0].args.p_liquidacion], ['empaque_pagar', LIQ]);
    assert.strictEqual(r.destino, '/nomina');
});

test('pagar dos veces la misma liquidación se rechaza', async () => {
    respuestaRpc = { data: null, error: { message: 'ya_pagada' } };
    const r = await llamar('post', '/empacadores/pagar/:id', { params: { id: LIQ } });
    assert.strictEqual(r.enviado.icono, 'error');
    assert.strictEqual(r.destino, undefined);
});

test('el comprobante muestra los precios guardados en la liquidación, no los actuales', async () => {
    tablas.liquidaciones_empaque = [{ id: LIQ, empleado_id: EMP, cajas_25: 10, cajas_50: 0, precio_25: 100, precio_50: 300, total: 1000, estado: 'liquidado' }];
    const r = await llamar('get', '/empacadores/liquidacion/:id', { params: { id: LIQ } });
    assert.strictEqual(r.vista, 'finanzas/formato_liquidacion_empacador');
    assert.deepStrictEqual([r.datos.liq.precio_25, r.datos.liq.total, r.datos.empleado.nombre], [100, 1000, 'Ana']);
});
