const express = require('express');
const router = express.Router();
const { supabase, mostrarAlerta, obtenerHoraColombia } = require('../lib/shared');
const { isAdmin } = require('../lib/middleware');
const GatoNegroPDF = require('../lib/pdf_gen');
const { calcularLiquidacion } = require('../lib/liquidacion');

// ---------------- DASHBOARD ANALÍTICO ----------------

router.get('/analitica', isAdmin, async (req, res) => {
    const { data: movsBrutos } = await supabase.from('movimientos').select('tipo_movimiento, material, cantidad, fecha').order('id', { ascending: false }).limit(2000);
    const { data: movEntradas } = await supabase.from('movimientos').select('material, cantidad').eq('tipo_movimiento', 'ENTRADA');
    
    let prodNormales = 0, prodAnillados = 0, prodEnvoltura = 0;
    if (movEntradas) {
        movEntradas.forEach(m => {
            let mat = m.material ? m.material.toLowerCase() : '';
            if (mat.includes('anillado')) prodAnillados += m.cantidad;
            else if (mat.includes('envoltura')) prodEnvoltura += m.cantidad;
            else if (mat.includes('normal') || mat === 'tabacos' || mat === 'tabaco') prodNormales += m.cantidad;
        });
    }

    const { data: movSalidas } = await supabase.from('movimientos').select('descripcion').eq('tipo_movimiento', 'SALIDA').ilike('descripcion', '%[VENTA]%');
    let totalIngresos = 0;
    if (movSalidas) {
        movSalidas.forEach(m => {
            let match = m.descripcion.match(/\$([\d.]+)/);
            if (match) totalIngresos += parseInt(match[1].replace(/\./g, ''));
        });
    }

    const { data: nomina } = await supabase.from('produccion_fabriquines').select('total_ganado');
    let totalNomina = 0;
    if (nomina) nomina.forEach(n => totalNomina += parseFloat(n.total_ganado) || 0);

    const { data: mtto } = await supabase.from('mantenimiento').select('costo_mo, costo_mat').eq('estado', 'REALIZADO');
    let totalMtto = 0;
    if (mtto) mtto.forEach(m => totalMtto += (parseFloat(m.costo_mo) || 0) + (parseFloat(m.costo_mat) || 0));

    res.render('admin/analitica', {
        session: req.session,
        raw_movs: movsBrutos,
        produccion: { normales: prodNormales, anillados: prodAnillados, envoltura: prodEnvoltura },
        finanzas: { ingresos: totalIngresos, nomina: totalNomina, mantenimiento: totalMtto }
    });
});

// ---------------- NÓMINA Y FACTURACIÓN ----------------

router.get('/nomina', isAdmin, async (req, res) => {
    const { data: empleados } = await supabase.from('empleados_fabriquines').select('*').order('codigo', { ascending: true });
    const { data: deudas_activas } = await supabase.from('deudores_fabriquines').select('*').eq('estado', 'ACTIVA');
    // Historial permanente: toda liquidación (pendiente de pago o ya pagada) queda en Nómina
    const ESTADOS = ['liquidado', 'pagado_y_archivado'];
    const { data: liqFab } = await supabase.from('recepcion_diaria').select('*, empleados_fabriquines(codigo, nombre)').in('estado', ESTADOS);
    const { data: liqAnil } = await supabase.from('recepcion_diaria_anilladores').select('*, empleados_anilladores(nombre)').in('estado', ESTADOS);
    const { data: liqEnv } = await supabase.from('recepcion_envolvedoras').select('*').in('estado', ESTADOS);
    const { data: empEnv } = await supabase.from('empleados_envolvedoras').select('id, codigo, nombre');
    // Sin v4.0_pago_empacadores.sql estas consultas devuelven error y Nómina sigue con los demás roles
    const { data: liqEmp } = await supabase.from('liquidaciones_empaque').select('*').in('estado', ESTADOS);
    const { data: empEmp } = await supabase.from('empleados_empacadores').select('id, codigo, nombre');
    const DIAS = ['lun', 'mar', 'mie', 'jue', 'vie', 'sab'];

    const liquidaciones = [
        ...(liqEmp || []).map(r => {
            const e = (empEmp || []).find(x => x.id === r.empleado_id);
            return {
                tipo: 'empacador', id: r.id, fecha: r.fecha, pagado: r.estado === 'pagado_y_archivado',
                nombre: e ? (e.codigo ? e.codigo + ' - ' : '') + e.nombre : 'S/N',
                total: r.total,
                urlComprobante: '/empacadores/liquidacion/' + r.id, urlPagar: '/empacadores/pagar/' + r.id
            };
        }),
        ...(liqFab || []).map(r => ({
            tipo: 'fabriquin', id: r.id, fecha: r.semana_inicio, pagado: r.estado === 'pagado_y_archivado',
            nombre: r.empleados_fabriquines ? r.empleados_fabriquines.codigo + ' - ' + r.empleados_fabriquines.nombre : 'S/N',
            total: parseFloat(r.total_ganado) || 0,
            urlComprobante: '/imprimir_nomina_v18/' + r.id, urlPagar: '/archivar_cierre_v18/' + r.id
        })),
        ...(liqAnil || []).map(r => ({
            tipo: 'anillador', id: r.id, fecha: r.semana_inicio, pagado: r.estado === 'pagado_y_archivado',
            nombre: r.empleados_anilladores ? r.empleados_anilladores.nombre : 'S/N',
            total: DIAS.reduce((t, d) => t + (parseInt(r[`${d}_tabacos`]) || 0), 0) * (parseInt(r.precio_tabaco) || 11),
            urlComprobante: '/anilladores/liquidacion/' + r.id, urlPagar: '/anilladores/archivar_cierre/' + r.id
        })),
        ...(liqEnv || []).map(r => {
            const e = (empEnv || []).find(x => x.id === r.empleado_id);
            return {
                tipo: 'envolvedora', id: r.id, fecha: r.semana_inicio, pagado: r.estado === 'pagado_y_archivado',
                nombre: e ? (e.codigo ? e.codigo + ' - ' : '') + e.nombre : 'S/N',
                total: DIAS.reduce((t, d) => t + (parseInt(r[`${d}_cestas_out`]) || 0), 0) * (parseInt(r.precio_cesta) || 11000),
                urlComprobante: '/envolvedoras/liquidacion/' + r.id, urlPagar: '/envolvedoras/archivar_cierre/' + r.id
            };
        })
    ].sort((x, y) => String(y.fecha).localeCompare(String(x.fecha)) || String(y.id).localeCompare(String(x.id)));

    res.render('finanzas/nomina', {
        liquidaciones,
        nomina: [],
        empleados: empleados || [],
        deudas_activas: deudas_activas || []
    });
});

router.get('/facturas', isAdmin, async (req, res) => {
    const { data: despachos } = await supabase.from('despachos_registro')
        .select('*, empleados_fabriquines(nombre, codigo)')
        .in('estado', ['activo', 'pendiente']).order('created_at', { ascending: false });
            
    const { data: lotes } = await supabase.from('lotes_picadura').select('*').order('fecha', { ascending: false }).limit(20);
    const { data: sacosDisponibles } = await supabase.from('sacos_picadura').select('*, lotes_picadura(fecha)').eq('estado', 'disponible');

    res.render('finanzas/facturas_lista', { 
        despachos: despachos || [], lotes: lotes || [], sacosDisponibles: sacosDisponibles || [] 
    });
});

router.get('/factura_detalle/:id', isAdmin, async (req, res) => {
    const { data: d } = await supabase.from('despachos_registro').select('*, empleados_fabriquines(nombre, codigo)').eq('id', req.params.id).single();
    if (!d) return res.redirect('/facturas');
    res.render('finanzas/factura_detalle', { d });
});

router.get('/factura/pdf/:id', isAdmin, async (req, res) => {
    try {
        const { data: d } = await supabase.from('despachos_registro')
            .select('*, empleados_fabriquines(nombre, codigo, deuda_tabacos, deuda_dinero)')
            .eq('id', req.params.id)
            .single();

        if (!d) return res.status(404).send('Factura no encontrada');

        const pdfData = {
            id: d.id,
            fecha: d.fecha,
            empleado_nombre: d.empleados_fabriquines.nombre,
            empleado_codigo: d.empleados_fabriquines.codigo,
            total_tabacos: d.meta_tabacos,
            total_ganado: (d.meta_tabacos * 12).toLocaleString('es-CO'), // Precio estimado por ahora
            deuda_tabacos: d.empleados_fabriquines.deuda_tabacos,
            deuda_dinero: d.empleados_fabriquines.deuda_dinero.toLocaleString('es-CO'),
            produccion: d.detalles_diarios || {} // Si existe el JSON de desglose
        };

        const buffer = await GatoNegroPDF.generarFactura(pdfData);
        
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename=Factura_GatoNegro_${d.id}.pdf`);
        res.send(buffer);

    } catch (e) {
        console.error('Error al generar PDF:', e);
        res.status(500).send('Error interno al generar el PDF');
    }
});

// ---------------- IMPRIMIR NÓMINA V18 ----------------

router.get('/imprimir_nomina_v18/:id', isAdmin, async (req, res) => {
    const { data: reg } = await supabase.from('recepcion_diaria').select('*, empleados_fabriquines(*)').eq('id', req.params.id).single();
    if (!reg) return res.redirect('/nomina');
    const emp = reg.empleados_fabriquines;
    const liq = await calcularLiquidacion(supabase, reg);
    res.render('finanzas/formato_nomina', {
        empleado: emp, reg, tiempo: obtenerHoraColombia(),
        totales: { tabacos: liq.total_tabacos, cestas: liq.total_cestas },
        pagos: { pago_tabacos: liq.pago_tabacos, pago_recorte: liq.pago_recorte, pago_vena: liq.pago_vena, pago_extras: liq.pago_extras, total_bruto: liq.total_bruto, descuentos: liq.descuentos, desglose_descuentos: liq.desglose_descuentos, total_neto: liq.total_neto, valor_tabaco: liq.valor_tabaco, valor_recorte: liq.valor_recorte, valor_vena: liq.valor_vena, valor_extra: liq.valor_extra },
        liquidadoAhora: req.query.liquidado === '1'
    });
});

router.post('/archivar_cierre_v18/:id', isAdmin, async (req, res) => {
    const { data: reg } = await supabase.from('recepcion_diaria').select('*, empleados_fabriquines(codigo, nombre)').eq('id', req.params.id).single();
    if (!reg || reg.estado !== 'liquidado') return res.redirect('/nomina');
    const { error } = await supabase.from('recepcion_diaria').update({ estado: 'pagado_y_archivado' }).eq('id', reg.id).eq('estado', 'liquidado');
    if (error) return res.send(mostrarAlerta('Error', 'No se pudo registrar el pago: ' + error.message, 'error', '/nomina'));
    // Salida de dinero en el Kardex (total_ganado = neto liquidado)
    const tiempo = obtenerHoraColombia();
    const emp = reg.empleados_fabriquines;
    const { error: eMov } = await supabase.from('movimientos').insert([{
        fecha: tiempo.fecha, hora: tiempo.hora, tipo_movimiento: 'SALIDA', material: 'Dinero (Nómina)',
        cantidad: parseFloat(reg.total_ganado) || 0, usuario: req.session.usuario || 'Admin',
        descripcion: `Pago de nómina Fabriquín: ${emp ? emp.codigo + ' - ' + emp.nombre : 'S/N'} (semana ${reg.semana_inicio})`
    }]);
    if (eMov) console.error('[archivar_cierre_v18] kardex:', eMov.message);
    res.redirect('/nomina');
});

router.get('/factura_nomina/:usuario', isAdmin, async (req, res) => {
    const userToPay = req.params.usuario;
    const { data: userData } = await supabase.from('usuarios').select('identificacion').eq('usuario', userToPay).single();
    const documento = userData?.identificacion || '123456789';
    const { data: produccion } = await supabase.from('produccion_fabriquines').select('*').eq('usuario', userToPay).eq('estado', 'PENDIENTE');
    const { data: deudas } = await supabase.from('deudores_fabriquines').select('*').eq('usuario', userToPay).eq('estado', 'ACTIVA');
    let subtotal = 0; (produccion || []).forEach(p => subtotal += parseFloat(p.total_ganado));
    let desc = 0; (deudas || []).forEach(d => desc += parseFloat(d.monto_deuda));
    res.render('finanzas/factura', { usuario: userToPay, produccion: produccion || [], deudas: deudas || [], subtotal, descuentos: desc, total_neto: subtotal - desc, fecha: obtenerHoraColombia().fecha, documento });
});

router.post('/pagar_nomina/:usuario', isAdmin, async (req, res) => {
    const userToPay = req.params.usuario;
    await supabase.from('produccion_fabriquines').update({ estado: 'PAGADO' }).eq('usuario', userToPay).eq('estado', 'PENDIENTE');
    await supabase.from('deudores_fabriquines').update({ estado: 'COBRADA' }).eq('usuario', userToPay).eq('estado', 'ACTIVA');
    res.redirect('/nomina');
});

router.post('/agregar_deuda', isAdmin, async (req, res) => {
    await supabase.from('deudores_fabriquines').insert([{
        fecha: req.body.fecha || obtenerHoraColombia().fecha,
        usuario: req.body.usuario,
        monto_deuda: parseFloat(req.body.monto),
        concepto: req.body.concepto,
        estado: 'ACTIVA'
    }]);
    res.redirect('/nomina');
});

router.post('/abonar_deuda/:id', isAdmin, async (req, res) => {
    const deudaId = req.params.id;
    const { usuario, deuda_total_original, monto_abono, tipo_abono } = req.body;
    let abonoNum = parseFloat(monto_abono);
    let originalNum = parseFloat(deuda_total_original);
    if (isNaN(abonoNum) || abonoNum <= 0) return res.send(mostrarAlerta('Error', 'Monto inválido.', 'error', '/nomina'));
    let nuevoSaldo = Math.max(0, originalNum - abonoNum);
    let estadoActualizado = nuevoSaldo <= 0 ? 'COBRADA' : 'ACTIVA';
    await supabase.from('deudores_fabriquines').update({ monto_deuda: nuevoSaldo, estado: estadoActualizado }).eq('id', deudaId);
    if (tipo_abono === 'rezago') {
        const tiempo = obtenerHoraColombia();
        const { data: inv } = await supabase.from('inventario').select('*');
        if (inv) {
            let mat = inv.find(i => i.material.toLowerCase().includes('recorte') || i.material.toLowerCase().includes('rezago'));
            if (mat) {
                await supabase.from('inventario').update({ cantidad: mat.cantidad + abonoNum }).eq('id', mat.id);
                await supabase.from('movimientos').insert([{ fecha: tiempo.fecha, hora: tiempo.hora, tipo_movimiento: 'INGRESO', material: mat.material, cantidad: abonoNum, usuario: req.session.usuario || 'Admin', descripcion: `Abono de deuda por Rezago de ${usuario}` }]);
            }
        }
    }
    res.redirect('/nomina');
});

module.exports = router;
