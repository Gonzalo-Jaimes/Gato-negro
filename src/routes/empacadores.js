// Empaque: asignación de trabajo, recepción de producción, liquidación y pago (SQL en v4.0_pago_empacadores.sql).
// El inventario y el Kardex se mueven dentro de las funciones SQL de v3.9_empaque.sql (todo o nada).
const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const { supabase, mostrarAlerta, obtenerHoraColombia } = require('../lib/shared');
const { isAdmin } = require('../lib/middleware');
const calc = require('../../public/js/empaque_calc');

const ASIGNAR = '/despachos_empaque';
const RECIBIR = '/empacadores/recepcion';
const ABIERTA = ['pendiente', 'parcial'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sinMigracion = archivo => `Falta ejecutar ${archivo} en el SQL Editor de Supabase. No se guardó nada.`;

const num = n => Number(n).toLocaleString('es-CO');
// mostrarAlerta pinta el texto como HTML: los nombres escritos por personas se escapan
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const faltaTabla = e => !!e && (e.code === 'PGRST205' || e.code === '42P01');
const faltaFuncion = e => !!e && (e.code === 'PGRST202' || /could not find the function/i.test(e.message || ''));

// Mensajes para los errores que lanzan las funciones SQL ('codigo' o 'codigo:dato')
function explicar(error, archivo = 'v3.9_empaque.sql') {
    if (faltaFuncion(error)) return sinMigracion(archivo);
    const [, codigo, dato] = /^([a-z_]+)(?::(-?[\d.]+))?/.exec(error.message || '') || [];
    const mensajes = {
        sin_cajas: `No hay suficientes cajas vacías de esa marca y presentación: quedan ${num(dato)}. Ingrésalas en el Kardex, categoría Insumos.`,
        stock_insuficiente: `No hay suficiente tabaco envuelto en inventario: quedan ${num(dato)}.`,
        excede_pendiente: `La entrega supera lo pendiente (${num(dato)} tabacos). Si es correcta, marca la casilla para autorizar el exceso y escribe el motivo.`,
        falta_motivo: 'Escribe el motivo por el que se recibe más de lo asignado.',
        asignacion_cerrada: 'Esa asignación ya está completada o anulada.',
        asignacion_no_existe: 'La asignación no existe.',
        empleado_invalido: 'El empleado elegido no es un empacador activo.',
        nada_que_liquidar: 'Ese empacador no tiene entregas por liquidar.',
        cambio_total: `Las entregas cambiaron mientras tanto: ahora son $${num(dato)}. Revisa el valor y liquida de nuevo.`,
        ya_pagada: 'Esa liquidación ya estaba pagada. No se registró otro pago.',
    };
    return mensajes[codigo] || 'No se pudo guardar: ' + esc(error.message || 'error desconocido') + '.';
}

const fallo = (res, texto, vuelta) => res.send(mostrarAlerta('No se pudo guardar', texto, 'error', vuelta));

// Asignaciones y empacadores, con el nombre y lo pendiente ya resueltos
async function leerEmpaque() {
    const [emp, asig] = await Promise.all([
        supabase.from('empleados_empacadores').select('*').order('nombre'),
        supabase.from('asignaciones_empaque').select('*').order('created_at', { ascending: false }),
    ]);
    if (emp.error) throw emp.error;
    if (asig.error && !faltaTabla(asig.error)) throw asig.error;
    const nombres = new Map((emp.data || []).map(e => [e.id, e.nombre]));
    const asignaciones = (asig.data || []).map(a => ({
        ...a,
        empleado: nombres.get(a.empleado_id) || 'Empacador eliminado',
        etiqueta: calc.TIPOS[a.tipo] ? calc.TIPOS[a.tipo].etiqueta : a.tipo,
        pendiente: Math.max(a.cantidad - a.recibido, 0),
    }));
    return {
        empleados: (emp.data || []).filter(e => e.estado !== false),
        asignaciones,
        abiertas: asignaciones.filter(a => ABIERTA.includes(a.estado)),
        faltaMigracion: faltaTabla(asig.error),
    };
}

// ---------------- ASIGNACIÓN DE TRABAJO ----------------

router.get(ASIGNAR, isAdmin, async (req, res) => {
    try {
        const { empleados, abiertas, faltaMigracion } = await leerEmpaque();
        const materiales = Object.values(calc.TIPOS).flatMap(t => [t.origen, ...calc.PRESENTACIONES.map(p => calc.cajaVacia(p, t.marca))]);
        const { data: inv, error } = await supabase.from('inventario').select('material, cantidad').in('material', materiales);
        if (error) throw error;
        const hay = material => Number(((inv || []).find(i => i.material === material) || {}).cantidad || 0);
        const disponibles = {}, cajasVacias = {};
        Object.entries(calc.TIPOS).forEach(([tipo, t]) => {
            disponibles[tipo] = hay(t.origen);
            cajasVacias[tipo] = {};
            calc.PRESENTACIONES.forEach(p => { cajasVacias[tipo][p] = hay(calc.cajaVacia(p, t.marca)); });
        });
        res.render('produccion/empaque_despacho', { empleados, abiertas, disponibles, cajasVacias, faltaMigracion, calc, clave: crypto.randomUUID() });
    } catch (e) {
        console.error('[empaque asignación]', e);
        res.status(500).send('Error interno en Empaque.');
    }
});

router.post('/empacadores/asignar', isAdmin, async (req, res) => {
    const { empleado_id, tipo, clave } = req.body;
    const cantidad = calc.entero(req.body.cantidad);
    const presentacion = Number(req.body.presentacion);

    if (!calc.TIPOS[tipo]) return fallo(res, 'Elige el tipo de tabaco.', ASIGNAR);
    if (!cantidad) return fallo(res, 'La cantidad debe ser un número entero de tabacos, mayor que cero.', ASIGNAR);
    if (!calc.PRESENTACIONES.includes(presentacion)) return fallo(res, 'Elige cajas x25 o cajas x50.', ASIGNAR);
    if (!UUID.test(clave || '')) return fallo(res, 'El formulario venció. Recarga la página e inténtalo de nuevo.', ASIGNAR);

    try {
        const { data: empacadores, error: eEmp } = await supabase.from('empleados_empacadores').select('*').eq('id', empleado_id || '');
        const emp = (empacadores || []).find(e => e.estado !== false);
        if (eEmp || !emp) return fallo(res, 'Elige un empacador activo de la lista.', ASIGNAR);

        const tiempo = obtenerHoraColombia();
        const { data, error } = await supabase.rpc('empaque_asignar', {
            p_empleado: emp.id, p_tipo: tipo, p_cantidad: cantidad, p_presentacion: presentacion,
            p_usuario: req.session.usuario || 'Admin', p_fecha: tiempo.fecha, p_hora: tiempo.hora, p_clave: clave,
        });
        if (error) return fallo(res, explicar(error), ASIGNAR);
        if (data && data.repetida) return res.send(mostrarAlerta('Ya estaba registrada', 'Esa asignación ya se había guardado; no se descontó inventario otra vez.', 'info', ASIGNAR));

        const d = calc.desglose(cantidad, presentacion);
        res.send(mostrarAlerta('Trabajo asignado', `${esc(emp.nombre)}: ${num(cantidad)} tabacos (${calc.TIPOS[tipo].etiqueta}) en ${num(d.cajas)} cajas x${presentacion}${d.excedente ? ` y ${d.excedente} tabacos que no completan caja` : ''}.`, 'success', ASIGNAR));
    } catch (e) {
        console.error('[empaque asignar]', e);
        fallo(res, 'Ocurrió un error inesperado. Revisa las asignaciones antes de repetir.', ASIGNAR);
    }
});

router.post('/empacadores/anular/:id', isAdmin, async (req, res) => {
    if (!UUID.test(req.params.id)) return fallo(res, 'La asignación no existe.', ASIGNAR);
    try {
        const tiempo = obtenerHoraColombia();
        const { data, error } = await supabase.rpc('empaque_anular', {
            p_asignacion: req.params.id, p_usuario: req.session.usuario || 'Admin', p_fecha: tiempo.fecha, p_hora: tiempo.hora,
        });
        if (error) return fallo(res, explicar(error), ASIGNAR);
        res.send(mostrarAlerta('Asignación anulada', `Volvieron al inventario ${num(data.devuelto)} tabacos y ${num(data.cajas || 0)} cajas vacías.`, 'success', ASIGNAR));
    } catch (e) {
        console.error('[empaque anular]', e);
        fallo(res, 'Ocurrió un error inesperado.', ASIGNAR);
    }
});

// ---------------- RECEPCIÓN DE PRODUCCIÓN ----------------

router.get(RECIBIR, isAdmin, async (req, res) => {
    try {
        const { asignaciones, abiertas, faltaMigracion } = await leerEmpaque();
        const rec = await supabase.from('recepciones_empaque').select('*').order('created_at', { ascending: false }).limit(200);
        if (rec.error && !faltaTabla(rec.error)) throw rec.error;
        const porId = new Map(asignaciones.map(a => [a.id, a]));
        const historial = (rec.data || []).map(r => ({ ...r, asignacion: porId.get(r.asignacion_id) || {} }));
        const falta = faltaMigracion || faltaTabla(rec.error);
        const liq = await supabase.from('liquidaciones_empaque').select('id').limit(1);
        if (liq.error && !faltaTabla(liq.error)) throw liq.error;
        const faltaPago = faltaTabla(liq.error);
        const porLiquidar = falta || faltaPago ? [] : await leerPorLiquidar(porId);
        res.render('produccion/empaque_recepcion', { abiertas, historial, porLiquidar, faltaPago, faltaMigracion: falta, calc, clave: crypto.randomUUID() });
    } catch (e) {
        console.error('[empaque recepción]', e);
        res.status(500).send('Error interno en Empaque.');
    }
});

router.post('/empacadores/recibir', isAdmin, async (req, res) => {
    const { asignacion_id, clave } = req.body;
    const bultos = calc.entero(req.body.bultos);
    const sueltos = calc.entero(req.body.sueltos);
    const permitirExceso = !!req.body.permitir_exceso;
    const motivo = String(req.body.motivo || '').trim().slice(0, 200);

    if (!UUID.test(asignacion_id || '')) return fallo(res, 'Elige la asignación que estás recibiendo.', RECIBIR);
    if (bultos === null || sueltos === null || calc.total(bultos, sueltos) <= 0) return fallo(res, 'Escribe bultos o tabacos recibidos, en números enteros.', RECIBIR);
    if (permitirExceso && !motivo) return fallo(res, explicar({ message: 'falta_motivo' }), RECIBIR);
    if (!UUID.test(clave || '')) return fallo(res, 'El formulario venció. Recarga la página e inténtalo de nuevo.', RECIBIR);

    try {
        const tiempo = obtenerHoraColombia();
        const { data, error } = await supabase.rpc('empaque_recibir', {
            p_asignacion: asignacion_id, p_bultos: bultos, p_sueltos: sueltos, p_permitir_exceso: permitirExceso, p_motivo: motivo,
            p_usuario: req.session.usuario || 'Admin', p_fecha: tiempo.fecha, p_hora: tiempo.hora, p_clave: clave,
        });
        if (error) return fallo(res, explicar(error), RECIBIR);
        if (data && data.repetida) return res.send(mostrarAlerta('Ya estaba registrada', 'Esa entrega ya se había guardado; no se sumó otra vez.', 'info', RECIBIR));

        const resto = data && data.pendiente ? ` Quedan ${num(data.pendiente)} tabacos pendientes.` : ' La asignación quedó completada.';
        const sobrante = data && data.sobrante ? ` ${data.sobrante} tabacos que no completan caja volvieron al inventario.` : '';
        res.send(mostrarAlerta('Entrega recibida', `${num(calc.total(bultos, sueltos))} tabacos registrados.${resto}${sobrante}`, 'success', RECIBIR));
    } catch (e) {
        console.error('[empaque recibir]', e);
        fallo(res, 'Ocurrió un error inesperado. Revisa el historial antes de repetir.', RECIBIR);
    }
});

// ---------------- LIQUIDACIÓN Y PAGO ----------------

// Cajas recibidas y todavía sin liquidar, sumadas por empacador
async function leerPorLiquidar(asignaciones) {
    const { data, error } = await supabase.from('recepciones_empaque').select('*').is('liquidacion_id', null);
    if (error) throw error;
    const suma = new Map();
    (data || []).forEach(r => {
        const a = asignaciones.get(r.asignacion_id);
        if (!a) return;
        const s = suma.get(a.empleado_id) || { empleado_id: a.empleado_id, empleado: a.empleado, cajas25: 0, cajas50: 0 };
        s['cajas' + a.presentacion] += r.cajas;
        suma.set(a.empleado_id, s);
    });
    return [...suma.values()]
        .map(s => ({ ...s, total: calc.pago(s.cajas25, s.cajas50) }))
        .filter(s => s.total > 0)
        .sort((x, y) => x.empleado.localeCompare(y.empleado));
}

router.post('/empacadores/liquidar', isAdmin, async (req, res) => {
    const { empleado_id } = req.body;
    const total = calc.entero(req.body.total);
    if (!UUID.test(empleado_id || '') || !total) return fallo(res, 'Recarga la página e inténtalo de nuevo.', RECIBIR);
    try {
        const tiempo = obtenerHoraColombia();
        const { data, error } = await supabase.rpc('empaque_liquidar', {
            p_empleado: empleado_id, p_precio_25: calc.PRECIO_CAJA[25], p_precio_50: calc.PRECIO_CAJA[50], p_total_visto: total,
            p_usuario: req.session.usuario || 'Admin', p_fecha: tiempo.fecha, p_hora: tiempo.hora,
        });
        if (error) return fallo(res, explicar(error, 'v4.0_pago_empacadores.sql'), RECIBIR);
        res.redirect(`/empacadores/liquidacion/${data.id}?liquidado=1`);
    } catch (e) {
        console.error('[empaque liquidar]', e);
        fallo(res, 'Ocurrió un error inesperado. Revisa Nómina antes de repetir.', RECIBIR);
    }
});

router.get('/empacadores/liquidacion/:id', isAdmin, async (req, res) => {
    if (!UUID.test(req.params.id)) return res.redirect('/nomina');
    try {
        const { data: filas, error } = await supabase.from('liquidaciones_empaque').select('*').eq('id', req.params.id);
        if (error) throw error;
        const liq = (filas || [])[0];
        if (!liq) return res.redirect('/nomina');
        const { asignaciones } = await leerEmpaque();
        const porId = new Map(asignaciones.map(a => [a.id, a]));
        const [emp, rec] = await Promise.all([
            supabase.from('empleados_empacadores').select('*').eq('id', liq.empleado_id),
            supabase.from('recepciones_empaque').select('*').eq('liquidacion_id', liq.id).order('created_at'),
        ]);
        if (emp.error) throw emp.error;
        if (rec.error) throw rec.error;
        res.render('finanzas/formato_liquidacion_empacador', {
            liq,
            empleado: (emp.data || [])[0] || { nombre: 'Empacador eliminado' },
            entregas: (rec.data || []).map(r => ({ ...r, asignacion: porId.get(r.asignacion_id) || {} })),
            liquidadoAhora: !!(req.query && req.query.liquidado === '1'),
        });
    } catch (e) {
        console.error('[empaque comprobante]', e);
        res.status(500).send('Error interno en Empaque.');
    }
});

router.post('/empacadores/pagar/:id', isAdmin, async (req, res) => {
    if (!UUID.test(req.params.id)) return fallo(res, 'La liquidación no existe.', '/nomina');
    try {
        const tiempo = obtenerHoraColombia();
        const { error } = await supabase.rpc('empaque_pagar', {
            p_liquidacion: req.params.id, p_usuario: req.session.usuario || 'Admin', p_fecha: tiempo.fecha, p_hora: tiempo.hora,
        });
        if (error) return fallo(res, explicar(error, 'v4.0_pago_empacadores.sql'), '/nomina');
        res.redirect('/nomina');
    } catch (e) {
        console.error('[empaque pagar]', e);
        fallo(res, 'Ocurrió un error inesperado. Revisa Nómina antes de repetir.', '/nomina');
    }
});

module.exports = router;
