const express = require('express');
const router = express.Router();
const { supabase, mostrarAlerta, obtenerHoraColombia } = require('../lib/shared');
const { isAdmin, isAuth } = require('../lib/middleware');

// ---------------- BODEGA / PICADURA ----------------

router.get('/bodega', isAdmin, async (req, res) => {
    try {
        const { data: L } = await supabase.from('lotes_picadura').select('*').order('fecha',{ascending:false}).limit(15);
        const { data: S } = await supabase.from('sacos_picadura').select('*, lotes_picadura(fecha)').eq('estado','disponible').order('numero_saco', {ascending:true});
        const { data: E } = await supabase.from('sacos_picadura').select('*, empleados_fabriquines(nombre), lotes_picadura(fecha)').eq('estado','entregado').order('fecha_entrega',{ascending:false}).limit(40);
        const { data: F } = await supabase.from('despachos_registro').select('*').in('estado',['pendiente','activo']);
        const { data: inv } = await supabase.from('inventario').select('*');

        const empIds = [...new Set((F || []).map(f => f.empleado_id).filter(id => id))];
        let empleados = [];
        if (empIds.length > 0) {
            const { data: eR } = await supabase.from('empleados_fabriquines').select('id, nombre').in('id', empIds).order('nombre');
            empleados = eR || [];
        }

        res.render('produccion/picadura', {
            lotes:           L || [],
            sacosDisponibles: S || [],
            sacosEntregados:  E || [],
            empleados:       empleados,
            facturasPend:    F || [],
            inventario:      inv || []
        });
    } catch(err) {
        res.status(500).send("Error en Bodega.");
    }
});

// ---------------- ANILLADORES Y TAREAS ----------------

router.get('/anilladores', isAdmin, async (req, res) => {
    try {
        const { data: usuariosAnilladores } = await supabase.from('usuarios').select('*').eq('rol', 'anillador');
        const { data: tareasPendientes } = await supabase.from('tareas_anilladores').select('*').eq('estado', 'pendiente').order('fecha', { ascending: false });
        const { data: tareasValidadas } = await supabase.from('tareas_anilladores').select('*').eq('estado', 'validado').order('fecha_validacion', { ascending: false }).limit(20);
        
        res.render('produccion/anilladores', { 
            usuariosAnilladores: usuariosAnilladores || [], 
            tareasPendientes:    tareasPendientes || [],
            tareasValidadas:     tareasValidadas  || []
        });
    } catch (err) {
        console.error('Error en /anilladores:', err.message);
        res.status(500).send('Error interno en Anilladores: ' + err.message);
    }
});

// ---------------- ENVOLVEDORAS ----------------

router.get('/envolvedoras', isAdmin, (req, res) => res.redirect('/envolvedoras/despacho'));

router.get('/envolvedoras/despacho', isAdmin, async (req, res) => {
    const { data: empleados } = await supabase.from('empleados_envolvedoras').select('*').order('nombre');
    res.render('produccion/envolvedoras_despacho', { empleados: empleados || [] });
});

router.get('/envolvedoras/control', isAdmin, async (req, res) => {
    const { data: empleados } = await supabase.from('empleados_envolvedoras').select('*').order('nombre');
    const { data: registros }  = await supabase.from('recepcion_envolvedoras').select('*').eq('estado', 'pendiente');
    res.render('produccion/envolvedoras_control', { empleados: empleados || [], registros: registros || [] });
});

// ---------------- ANILLADORES POST ----------------

router.post('/anilladores/crear_tarea', isAdmin, async (req, res) => {
    const { anillador_id, fabriquin_origen, cantidad_cestas, precio_cesta } = req.body;
    const { data: anilladorInfo } = await supabase.from('usuarios').select('nombre').eq('id', anillador_id).single();
    if (!anilladorInfo) return res.send(mostrarAlerta('Error', 'Anillador Inválido', 'error', '/anilladores'));
    const cant = parseFloat(cantidad_cestas);
    const precio = parseFloat(precio_cesta);
    const tiempo = obtenerHoraColombia();
    await supabase.from('tareas_anilladores').insert([{
        fecha: tiempo.fecha, hora: tiempo.hora, anillador_id, anillador_nombre: anilladorInfo.nombre,
        fabriquin_origen, cantidad_cestas: cant, precio_cesta: precio, total_ganado: cant * precio, estado: 'pendiente'
    }]);
    res.redirect('/anilladores');
});

router.post('/anilladores/validar_tarea/:id', isAdmin, async (req, res) => {
    const tareaId = req.params.id;
    const cantNum = parseFloat(req.body.cantidad_cestas);
    await supabase.from('tareas_anilladores').update({ estado: 'validada', fecha_validacion: new Date().toISOString() }).eq('id', tareaId);
    const cantTabacos = cantNum * 1250;
    const { data: invNormal } = await supabase.from('inventario').select('*').ilike('material', '%tabaco%normal%').single();
    const { data: invAnillado } = await supabase.from('inventario').select('*').ilike('material', '%tabaco%anillado%').single();
    const tiempo = obtenerHoraColombia();
    if (invNormal && invAnillado) {
        await supabase.from('inventario').update({ cantidad: Math.max(0, invNormal.cantidad - cantTabacos) }).eq('id', invNormal.id);
        await supabase.from('inventario').update({ cantidad: invAnillado.cantidad + cantTabacos }).eq('id', invAnillado.id);
        await supabase.from('movimientos').insert([{ fecha: tiempo.fecha, hora: tiempo.hora, tipo_movimiento: 'TRANSFORMACIÓN', material: 'Tabacos Anillados', cantidad: cantTabacos, usuario: req.session.usuario || 'Admin', descripcion: `Validación Tarea Anillador: ${cantNum} Cestas.` }]);
    }
    res.redirect('/anilladores');
});

// ---------------- ENVOLVEDORAS POST ----------------

router.post('/guardar_envoltedora', isAdmin, async (req, res) => {
    const empId = req.body.empleado_id;
    const regId = req.body.registro_id;
    const tiempo = obtenerHoraColombia();
    const campos = {
        empleado_id: empId, cestas_asignadas: parseInt(req.body.cestas_asignadas) || 0,
        lun_cestas_in: parseInt(req.body.lun_cestas_in) || 0, mar_cestas_in: parseInt(req.body.mar_cestas_in) || 0,
        mie_cestas_in: parseInt(req.body.mie_cestas_in) || 0, jue_cestas_in: parseInt(req.body.jue_cestas_in) || 0,
        vie_cestas_in: parseInt(req.body.vie_cestas_in) || 0, sab_cestas_in: parseInt(req.body.sab_cestas_in) || 0,
        lun_cestas_out: parseInt(req.body.lun_cestas_out) || 0, mar_cestas_out: parseInt(req.body.mar_cestas_out) || 0,
        mie_cestas_out: parseInt(req.body.mie_cestas_out) || 0, jue_cestas_out: parseInt(req.body.jue_cestas_out) || 0,
        vie_cestas_out: parseInt(req.body.vie_cestas_out) || 0, sab_cestas_out: parseInt(req.body.sab_cestas_out) || 0,
        lun_tabacos_out: parseInt(req.body.lun_tabacos_out) || 0, mar_tabacos_out: parseInt(req.body.mar_tabacos_out) || 0,
        mie_tabacos_out: parseInt(req.body.mie_tabacos_out) || 0, jue_tabacos_out: parseInt(req.body.jue_tabacos_out) || 0,
        vie_tabacos_out: parseInt(req.body.vie_tabacos_out) || 0, sab_tabacos_out: parseInt(req.body.sab_tabacos_out) || 0,
        papel_trans_g: parseFloat(req.body.papel_trans_g) || 0,
        lun_papel_extra: parseFloat(req.body.lun_papel_extra) || 0, mar_papel_extra: parseFloat(req.body.mar_papel_extra) || 0,
        mie_papel_extra: parseFloat(req.body.mie_papel_extra) || 0, jue_papel_extra: parseFloat(req.body.jue_papel_extra) || 0,
        vie_papel_extra: parseFloat(req.body.vie_papel_extra) || 0, sab_papel_extra: parseFloat(req.body.sab_papel_extra) || 0,
        papel_sobrante_g: parseFloat(req.body.papel_sobrante_g) || 0,
        precio_cesta: parseInt(req.body.precio_cesta) || 11000, estado: 'pendiente'
    };
    
    if (req.body.marca) campos.marca = req.body.marca;

    if (!empId) return res.send(mostrarAlerta('Falta la envolvedora', 'Elige una envolvedora de la lista desplegable antes de crear la hoja.', 'warning', '/envolvedoras/despacho'));

    if (regId && regId !== '') {
        const { error: eUpd } = await supabase.from('recepcion_envolvedoras').update(campos).eq('id', regId);
        if (eUpd) { console.error('[guardar_envoltedora] update:', eUpd.message); return res.send(mostrarAlerta('No se pudo guardar', eUpd.message, 'error', '/envolvedoras/control')); }
    } else {
        // Una envolvedora tiene UNA sola hoja pendiente: si ya la tiene, el despacho nuevo se SUMA a esa hoja
        // (cestas y papel); lo ya entregado se conserva y el saldo por entregar es asignadas - entregadas.
        const { data: abiertas } = await supabase.from('recepcion_envolvedoras').select('*').eq('empleado_id', empId).eq('estado', 'pendiente').order('id', { ascending: true });
        const abierta = (abiertas || [])[0];
        const cestasNuevas = campos.cestas_asignadas, papelNuevo = campos.papel_trans_g;
        if (abierta && campos.marca && (abierta.marca || 'Gato') !== campos.marca) {
            return res.send(mostrarAlerta('Marca distinta', `Esta envolvedora ya tiene una hoja abierta de la marca ${abierta.marca || 'Gato'}. Liquídela antes de asignarle ${campos.marca}.`, 'warning', '/envolvedoras/despacho'));
        }
        if (abierta) {
            if (cestasNuevas <= 0) return res.send(mostrarAlerta('Faltan cestas', 'Indique cuántas cestas se le suman a la hoja abierta.', 'warning', '/envolvedoras/despacho'));
            const { error: eSum } = await supabase.from('recepcion_envolvedoras').update({
                cestas_asignadas: (parseInt(abierta.cestas_asignadas) || 0) + cestasNuevas,
                papel_trans_g: Math.round(((parseFloat(abierta.papel_trans_g) || 0) + papelNuevo) * 1000) / 1000
            }).eq('id', abierta.id);
            if (eSum) { console.error('[guardar_envoltedora] sumar:', eSum.message); return res.send(mostrarAlerta('No se pudo sumar', eSum.message + '. No se descontó inventario.', 'error', '/envolvedoras/despacho')); }
        } else {
            campos.semana_inicio = tiempo.fecha;
            // Si la hoja no se crea, no se toca el inventario (antes se descontaba aunque el insert fallara)
            const { error: eIns } = await supabase.from('recepcion_envolvedoras').insert([campos]);
            if (eIns) { console.error('[guardar_envoltedora] insert:', eIns.message); return res.send(mostrarAlerta('No se pudo crear la hoja', eIns.message + '. No se descontó inventario.', 'error', '/envolvedoras/despacho')); }
        }

        // Descontar Tabacos Anillados y Papel del inventario (solo lo que se acaba de despachar)
        if (campos.marca) {
            const mat = `Tabacos Anillados (${campos.marca})`;
            const cant_tabacos = cestasNuevas * 1250;
            const { data: invT } = await supabase.from('inventario').select('*').eq('material', mat).single();
            if (invT) {
                await supabase.from('inventario').update({ cantidad: invT.cantidad - cant_tabacos }).eq('id', invT.id);
                await supabase.from('movimientos').insert([{ fecha: tiempo.fecha, hora: tiempo.hora, tipo_movimiento: 'SALIDA', material: mat, cantidad: cant_tabacos, usuario: req.session.usuario || 'Admin', descripcion: abierta ? 'Despacho adicional a Envolvedora' : 'Despacho a Envolvedora' }]);
            }

            // Descontar Papel de Envoltura (Es único y transparente para todas las marcas)
            const papelMat = `Papel de Envoltura`;
            if (papelNuevo > 0) {
                const { data: invPapel } = await supabase.from('inventario').select('*').eq('material', papelMat).single();
                if (invPapel) {
                    await supabase.from('inventario').update({ cantidad: invPapel.cantidad - papelNuevo }).eq('id', invPapel.id);
                    await supabase.from('movimientos').insert([{ fecha: tiempo.fecha, hora: tiempo.hora, tipo_movimiento: 'SALIDA', material: papelMat, cantidad: papelNuevo, usuario: req.session.usuario || 'Admin', descripcion: abierta ? 'Despacho adicional a Envolvedora (Papel)' : 'Despacho a Envolvedora (Papel)' }]);
                }
            }
        }
    }
    res.redirect('/envolvedoras/control');
});

// Pago de la envolvedora: cestas entregadas (lun-sáb) × precio por cesta de la hoja
const DIAS_ENV = ['lun', 'mar', 'mie', 'jue', 'vie', 'sab'];
function totalesEnvolvedora(reg) {
    const cestas = DIAS_ENV.reduce((s, d) => s + (parseInt(reg[`${d}_cestas_out`]) || 0), 0);
    const precio = parseInt(reg.precio_cesta) || 11000;
    return { cestas, tabacos: cestas * 1250, precio, totalPagar: cestas * precio };
}

router.post('/liquidar_envolvedora/:id', isAdmin, async (req, res) => {
    const regId = req.params.id;
    const volver = '/envolvedoras/control';
    try {
        const { data: reg } = await supabase.from('recepcion_envolvedoras').select('*').eq('id', regId).single();
        if (!reg) return res.send(mostrarAlerta('Error', 'Registro no encontrado.', 'error', volver));
        if (['liquidado', 'pagado', 'pagado_y_archivado'].includes(reg.estado)) return res.send(mostrarAlerta('No se puede liquidar', 'Esta hoja ya fue liquidada.', 'error', volver));
        const { data: emp } = await supabase.from('empleados_envolvedoras').select('*').eq('id', reg.empleado_id).single();
        const { cestas, tabacos, precio, totalPagar } = totalesEnvolvedora(reg);
        if (cestas <= 0) return res.send(mostrarAlerta('Hoja vacía', 'No hay cestas guardadas. Guarde la producción antes de liquidar.', 'warning', volver));
        const tiempo = obtenerHoraColombia();

        // 1) Cerrar la hoja primero (solo si sigue pendiente): evita sumar dos veces al inventario con un doble clic.
        //    fecha_liquidacion (migración v3.6): si la columna no existe se liquida igual.
        const cierre = { estado: 'liquidado', fecha_liquidacion: new Date().toISOString() };
        let { data: cerrada, error: eEstado } = await supabase.from('recepcion_envolvedoras').update(cierre).eq('id', regId).eq('estado', 'pendiente').select('id');
        if (eEstado && /fecha_liquidacion/i.test(eEstado.message)) ({ data: cerrada, error: eEstado } = await supabase.from('recepcion_envolvedoras').update({ estado: 'liquidado' }).eq('id', regId).eq('estado', 'pendiente').select('id'));
        if (eEstado) throw eEstado;
        if (!cerrada || cerrada.length === 0) return res.send(mostrarAlerta('No se puede liquidar', 'Esta hoja ya fue liquidada.', 'error', volver));

        // 2) Añadir los tabacos envueltos al inventario global
        const marca = reg.marca || 'Gato';
        const matEnvueltos = `Tabacos Envueltos (${marca})`;
        const { data: invEnv } = await supabase.from('inventario').select('*').eq('material', matEnvueltos).single();
        if (invEnv) {
            await supabase.from('inventario').update({ cantidad: invEnv.cantidad + tabacos }).eq('id', invEnv.id);
            await supabase.from('movimientos').insert([{ fecha: tiempo.fecha, hora: tiempo.hora, tipo_movimiento: 'ENTRADA', material: matEnvueltos, cantidad: tabacos, usuario: req.session.usuario || 'Admin', descripcion: `Liquidación Envolvedora${emp ? ': ' + emp.nombre : ''}` }]);
        }

        // 3) Registro de la liquidación (misma tabla que usan fabriquines y anilladores): respaldo del pago
        const { error: ePago } = await supabase.from('produccion_fabriquines').insert([{
            fecha: tiempo.fecha, usuario: `${emp ? emp.nombre : reg.empleado_id} (Envolvedora)`, cantidad_producida: cestas,
            precio_por_unidad: precio, total_ganado: totalPagar, estado: 'PAGADO', marca
        }]);
        if (ePago) console.error('[envolvedoras liquidar] produccion_fabriquines:', ePago.message);

        // Post/Redirect/Get: se abre el comprobante; el pago se confirma desde Nómina
        res.redirect('/envolvedoras/liquidacion/' + regId + '?liquidado=1');
    } catch (e) {
        console.error('[liquidar_envolvedora]', e);
        res.send(mostrarAlerta('Liquidación NO completada', 'No se pudo guardar: ' + (e.message || 'error desconocido') + '. Revise la hoja antes de repetir.', 'error', volver));
    }
});

// Comprobante de liquidación (reimprimible desde Nómina)
router.get('/envolvedoras/liquidacion/:id', isAdmin, async (req, res) => {
    const { data: reg } = await supabase.from('recepcion_envolvedoras').select('*').eq('id', req.params.id).single();
    if (!reg) return res.redirect('/nomina');
    const { data: emp } = await supabase.from('empleados_envolvedoras').select('*').eq('id', reg.empleado_id).single();
    res.render('finanzas/formato_liquidacion_envolvedora', {
        empleado: emp || { nombre: 'S/N' }, reg, tiempo: obtenerHoraColombia(),
        totales: totalesEnvolvedora(reg), liquidadoAhora: req.query.liquidado === '1'
    });
});

// Pago (archivar la liquidación, desde Nómina)
router.post('/envolvedoras/archivar_cierre/:id', isAdmin, async (req, res) => {
    const { data: reg } = await supabase.from('recepcion_envolvedoras').select('*').eq('id', req.params.id).single();
    if (!reg || reg.estado !== 'liquidado') return res.send(mostrarAlerta('No se puede pagar', 'La hoja no existe o ya fue pagada.', 'error', '/nomina'));
    const { error } = await supabase.from('recepcion_envolvedoras').update({ estado: 'pagado_y_archivado' }).eq('id', reg.id).eq('estado', 'liquidado');
    if (error) return res.send(mostrarAlerta('Error', 'No se pudo registrar el pago: ' + error.message, 'error', '/nomina'));
    const { data: emp } = await supabase.from('empleados_envolvedoras').select('nombre').eq('id', reg.empleado_id).single();
    const tiempo = obtenerHoraColombia();
    const { error: eMov } = await supabase.from('movimientos').insert([{
        fecha: tiempo.fecha, hora: tiempo.hora, tipo_movimiento: 'SALIDA', material: 'Dinero (Nómina)',
        cantidad: totalesEnvolvedora(reg).totalPagar, usuario: req.session.usuario || 'Admin',
        descripcion: `Pago de nómina Envolvedora: ${emp ? emp.nombre : 'S/N'} (semana ${reg.semana_inicio})`
    }]);
    if (eMov) console.error('[envolvedoras pago] kardex:', eMov.message);
    res.redirect('/nomina');
});

// ---------------- DESPACHOS EMPAQUE ----------------

router.get('/despachos_empaque', isAdmin, async (req, res) => {
    const { data: usuarios } = await supabase.from('usuarios').select('*').in('rol', ['anillador', 'empacador']);
    const { data: inventario } = await supabase.from('inventario').select('*').gt('cantidad', 0);
    const { data: despachos_activos } = await supabase.from('pedidos').select('*').eq('estado', 'aprobado');
    let despachosRoles = [];
    if (despachos_activos && usuarios) { despachos_activos.forEach(d => { if (usuarios.find(u => u.usuario === d.usuario)) despachosRoles.push(d); }); }
    res.render('produccion/empaque_despacho', { session: req.session, usuarios, inventario, despachos_activos: despachosRoles });
});

router.post('/asignar_despacho', isAdmin, async (req, res) => {
    const { usuario, material_id, material_nombre, cantidad, unidad_medida } = req.body;
    let cantNum = parseFloat(cantidad);
    let desc = `Despacho a ${usuario} para tarea de empaque/anillado.`;
    if (unidad_medida === 'cestas') { desc = `Despacho de ${cantNum} Cestas a ${usuario}.`; cantNum = cantNum * 1500; }
    const { data: inv } = await supabase.from('inventario').select('*').eq('id', material_id).single();
    if (inv && inv.cantidad >= cantNum) {
        await supabase.from('inventario').update({ cantidad: inv.cantidad - cantNum }).eq('id', inv.id);
        const tiempo = obtenerHoraColombia();
        await supabase.from('movimientos').insert([{ fecha: tiempo.fecha, hora: tiempo.hora, tipo_movimiento: 'SALIDA', material: material_nombre, cantidad: cantNum, usuario: req.session.usuario || 'Admin', descripcion: desc }]);
        await supabase.from('pedidos').insert([{ material: material_nombre, cantidad: cantNum, usuario, fecha: tiempo.fecha, estado: 'aprobado', entregado: 0, rezago: cantNum }]);
    }
    res.redirect('/despachos_empaque');
});

// /recepcion_empaque lo sirve produccion.js (empaque_recepcion); se elimino el duplicado que renderizaba una vista inexistente.

router.post('/recibir_empaque/:id', isAdmin, async (req, res) => {
    const idPedido = req.params.id;
    const { rol, usuario, cestas_anilladas, bultos_50, bultos_25, cajas_50_sueltas, cajas_25_sueltas, marca } = req.body;
    const tiempo = obtenerHoraColombia();
    const TARIFA_ANILLADO = 12000, TARIFA_BULTO50 = 10000, TARIFA_BULTO25 = 7000;
    const TARIFA_CAJA50 = TARIFA_BULTO50 / 25, TARIFA_CAJA25 = TARIFA_BULTO25 / 50;
    async function invAdd(matName, cant, cat) { const { data: i } = await supabase.from('inventario').select('*').eq('material', matName).single(); if (i) await supabase.from('inventario').update({ cantidad: i.cantidad + cant }).eq('id', i.id); else await supabase.from('inventario').insert([{ material: matName, cantidad: cant, categoria: cat }]); }
    async function pagar(user, cant, precio, t, m) { await supabase.from('produccion_fabriquines').insert([{ fecha: t.fecha, usuario: user, cantidad_producida: cant, precio_por_unidad: precio, total_ganado: cant * precio, estado: 'PENDIENTE', marca: m }]); }
    
    if (rol === 'anillador') { 
        let n = parseInt(cestas_anilladas) || 0; 
        if (n > 0) { 
            await invAdd(`Tabacos Anillados (${marca || 'Gato'})`, n * 1500, 'Producto Terminado'); 
            await pagar(usuario, n, TARIFA_ANILLADO, tiempo, marca || 'Gato'); 
        } 
    }
    else { 
        let n50 = parseInt(bultos_50) || 0, n25 = parseInt(bultos_25) || 0, c50 = parseInt(cajas_50_sueltas) || 0, c25 = parseInt(cajas_25_sueltas) || 0;
        const m = marca || 'Gato';
        if (n50 > 0) { await invAdd(`Bultos de 50 (${m})`, n50, 'Producto Terminado'); await pagar(usuario, n50, TARIFA_BULTO50, tiempo, m); }
        if (n25 > 0) { await invAdd(`Bultos de 25 (${m})`, n25, 'Producto Terminado'); await pagar(usuario, n25, TARIFA_BULTO25, tiempo, m); }
        if (c50 > 0) { await invAdd(`Cajas de 50 (${m})`, c50, 'Producto Terminado'); await pagar(usuario, c50, TARIFA_CAJA50, tiempo, m); }
        if (c25 > 0) { await invAdd(`Cajas de 25 (${m})`, c25, 'Producto Terminado'); await pagar(usuario, c25, TARIFA_CAJA25, tiempo, m); }
    }
    await supabase.from('pedidos').update({ estado: 'completado' }).eq('id', idPedido);
    res.redirect('/recepcion_empaque');
});

module.exports = router;
