/**
 * Liquidación de fabriquines y anilladores con una base de datos FALSA en memoria (no toca Supabase).
 *
 * Uso:  node --test tests/liquidacion.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

// ---------- Supabase falso ----------
let tablas = {};
function query(tabla) {
    const filtros = [];
    let cambios = null, nuevas = null, uno = false;
    const q = {
        select: () => q,
        order: () => q,
        eq: (c, v) => (filtros.push(f => String(f[c]) === String(v)), q),
        gte: (c, v) => (filtros.push(f => f[c] >= v), q),
        in: (c, vs) => (filtros.push(f => vs.includes(f[c])), q),
        single: () => ((uno = true), q),
        update: v => ((cambios = v), q),
        insert: v => ((nuevas = v), q),
        then(ok, mal) {
            // Cada consulta se resuelve en un turno posterior, como una petición real
            return new Promise(r => setImmediate(r)).then(() => {
                const filas = (tablas[tabla] = tablas[tabla] || []);
                if (nuevas) { filas.push(...nuevas); return { data: nuevas, error: null }; }
                const halladas = filas.filter(f => filtros.every(cumple => cumple(f)));
                if (cambios) halladas.forEach(f => Object.assign(f, cambios));
                const copia = structuredClone(halladas);
                return { data: uno ? copia[0] || null : copia, error: null };
            }).then(ok, mal);
        },
    };
    return q;
}

const rutaShared = require.resolve(path.join(__dirname, '../src/lib/shared.js'));
require.cache[rutaShared] = {
    id: rutaShared, filename: rutaShared, loaded: true,
    exports: {
        supabase: { from: query },
        mostrarAlerta: titulo => 'ALERTA: ' + titulo,
        obtenerHoraColombia: () => ({ fecha: '2026-11-14', hora: '10:00' }),
        registrarAuditoria: async () => {},
    },
};

const { calcularLiquidacion } = require('../src/lib/liquidacion');
const produccion = require('../src/routes/produccion');
const supabase = { from: query };

// 1.000 tabacos × $85 = $85.000 brutos
const hoja = extra => ({ id: 1, empleado_id: 7, semana_inicio: '2026-11-09', estado: 'pendiente', lun_tabacos: 1000, ...extra });
const abono = (monto, fecha) => ({ empleado_id: 7, monto_abono: monto, tipo: 'abono', fecha_abono: fecha });

// ---------- Comprobante ----------
test('hoja pendiente: descuenta los abonos registrados desde el inicio de la semana', async () => {
    tablas = { abonos_prestamo: [abono(10000, '2026-11-10')] };
    const liq = await calcularLiquidacion(supabase, hoja());
    assert.strictEqual(liq.descuentos, 10000);
    assert.strictEqual(liq.total_neto, 75000);
});

for (const estado of ['liquidado', 'pagado_y_archivado']) {
    test(`comprobante de hoja ${estado}: un abono posterior no cambia lo liquidado`, async () => {
        tablas = { abonos_prestamo: [abono(10000, '2026-11-10'), abono(20000, '2026-11-18')] };
        const liq = await calcularLiquidacion(supabase, hoja({ estado, total_ganado: 75000 }));
        assert.strictEqual(liq.total_neto, 75000);
        assert.strictEqual(liq.descuentos, 10000);
        assert.deepStrictEqual(liq.desglose_descuentos.map(d => d.monto), [10000]);
    });
}

test('hoja liquidada sin total guardado (datos antiguos): se calcula como antes', async () => {
    tablas = { abonos_prestamo: [abono(10000, '2026-11-10')] };
    const liq = await calcularLiquidacion(supabase, hoja({ estado: 'liquidado', total_ganado: null }));
    assert.strictEqual(liq.total_neto, 75000);
});

// ---------- Doble envío ----------
function llamar(router, camino) {
    const ruta = router.stack.find(c => c.route && c.route.path === camino && c.route.methods.post);
    const handler = ruta.route.stack.at(-1).handle;
    return new Promise((resolve, reject) => {
        const res = { send: t => resolve(t), redirect: u => resolve(u) };
        handler({ params: { id: '1' }, session: {} }, res).catch(reject);
    });
}
const liquidar = () => llamar(produccion, '/liquidar_semana/:id');

test('dos envíos simultáneos liquidan la hoja una sola vez', async () => {
    const empleado = { id: 7, nombre: 'Prueba', deuda_tabacos: 5000 };
    tablas = {
        recepcion_diaria: [hoja({ empleados_fabriquines: empleado })],
        empleados_fabriquines: [{ ...empleado }],
        abonos_prestamo: [], produccion_fabriquines: [],
    };
    const respuestas = await Promise.all([liquidar(), liquidar()]);
    assert.strictEqual(tablas.produccion_fabriquines.length, 1);
    assert.strictEqual(respuestas.filter(r => r.startsWith('/imprimir_nomina_v18/')).length, 1);
    assert.strictEqual(respuestas.filter(r => r.startsWith('ALERTA')).length, 1);
    assert.strictEqual(tablas.recepcion_diaria[0].estado, 'liquidado');
    assert.strictEqual(tablas.empleados_fabriquines[0].deuda_tabacos, 4000);
});

// ---------- Anilladores ----------
const anilladores = require('../src/routes/anilladores');

test('anillador: dos envíos simultáneos liquidan la hoja una sola vez', async () => {
    const empleado = { id: 3, nombre: 'Prueba', deuda_tabacos: 5000, deuda_anillos: 5000 };
    tablas = {
        recepcion_diaria_anilladores: [{ id: 1, empleado_id: 3, estado: 'pendiente', lun_tabacos: 1000, empleados_anilladores: empleado }],
        empleados_anilladores: [{ ...empleado }],
        inventario: [{ id: 9, material: 'Tabacos Anillados (Gato)', cantidad: 0 }],
        movimientos: [], produccion_fabriquines: [],
    };
    const enviar = () => llamar(anilladores, '/anilladores/liquidar_semana/:id');
    const respuestas = await Promise.all([enviar(), enviar()]);
    assert.strictEqual(tablas.produccion_fabriquines.length, 1);
    assert.strictEqual(tablas.movimientos.length, 1);
    assert.strictEqual(tablas.inventario[0].cantidad, 1000);
    assert.strictEqual(tablas.empleados_anilladores[0].deuda_tabacos, 4000);
    assert.strictEqual(respuestas.filter(r => r.startsWith('/anilladores/liquidacion/')).length, 1);
    assert.strictEqual(respuestas.filter(r => r.startsWith('ALERTA')).length, 1);
});
