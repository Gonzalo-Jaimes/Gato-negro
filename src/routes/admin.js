const express = require('express');
const router = express.Router();
const { supabase, bcrypt, mostrarAlerta, obtenerHoraColombia, registrarAuditoria } = require('../lib/shared');
const { isAdmin, isAuth, quiereJSON } = require('../lib/middleware');
const { ROLES, REGEX_INICIAL, REGEX_CODIGO, leerIniciales, leerTrabajadores, planRenumeracion, codigoEnUso, crearTrabajador, faltaFuncion } = require('../lib/empleados');

// ---------------- LOGIN / LOGOUT ----------------

router.get('/login', (req, res) => res.render('login'));

router.post('/login', async (req, res) => {
    const { usuario, password } = req.body;
    
    const { data: resultado, error } = await supabase
        .from('usuarios')
        .select('*')
        .eq('usuario', usuario)
        .single(); 

    if (error || !resultado) return res.send(mostrarAlerta('Oops...', 'Usuario no encontrado.', 'error', '/login'));
    
    const passwordMatch = await bcrypt.compare(password, resultado.password);
    
    if (!passwordMatch) return res.send(mostrarAlerta('Acceso Denegado', 'La contraseña es incorrecta.', 'error', '/login'));
    
    req.session.usuario = resultado.usuario;
    req.session.rol = resultado.rol;

    if (resultado.rol === "admin") return res.redirect("/inventario");
    if (resultado.rol === "fabriquin" || resultado.rol === "fabricacion" || resultado.rol === "envolvedor") return res.redirect("/pedidos");
    if (resultado.rol === "mantenimiento") return res.redirect("/mantenimiento");
    if (resultado.rol === "anillador" || resultado.rol === "empacador") return res.redirect("/cierre_diario");
    
    res.send("Rol no válido");
});

// ---------------- LOGIN NFC ----------------
router.get('/login/nfc', async (req, res) => {
    const token = req.query.token;
    if (!token) return res.send(mostrarAlerta('Error', 'No se proporcionó token NFC.', 'error', '/login'));

    try {
        const { data: resultado, error } = await supabase
            .from('usuarios')
            .select('*')
            .eq('nfc_token', token)
            .single();

        if (error || !resultado) {
            return res.send(mostrarAlerta('Acceso Denegado', 'Tarjeta NFC no reconocida.', 'error', '/login'));
        }

        // Si existe, iniciar sesión automáticamente
        req.session.usuario = resultado.usuario;
        req.session.rol = resultado.rol;
        
        // Redirigir según el rol
        const redirectPath = (resultado.rol === "admin") ? "/inventario" : 
                             (resultado.rol === "mantenimiento") ? "/mantenimiento" :
                             (resultado.rol === "anillador" || resultado.rol === "empacador") ? "/cierre_diario" : "/pedidos";

        res.render('splash_nfc', { usuario: resultado.usuario, redirectPath });
    } catch (e) {
        console.error(e);
        res.send(mostrarAlerta('Error', 'Fallo al validar NFC', 'error', '/login'));
    }
});

router.get('/logout', (req, res) => {
    req.session = null; // cookie-session no tiene .destroy() — esto borra la cookie
    res.redirect('/login'); 
});

// ---------------- GESTIÓN DE USUARIOS ----------------

router.get('/usuarios', isAdmin, async (req, res) => {
    const { data: usuarios } = await supabase.from('usuarios').select('*').order('usuario');
    res.render('admin/usuarios', { usuarios: usuarios || [] });
});

// ---------------- INVENTARIO Y MOVIMIENTOS ----------------

router.get('/inventario', isAdmin, async (req, res) => {
    const { data: inventario } = await supabase.from('inventario')
        .select('*')
        .order('categoria', { ascending: true })
        .order('material', { ascending: true });
        
    const { data: ultRegistros } = await supabase.from('recepcion_diaria').select('semana_inicio').order('id', { ascending: false }).limit(1);
    const ultima_semana = ultRegistros && ultRegistros.length > 0 ? ultRegistros[0].semana_inicio : '1999-01-01';
    
    const { data: lotes_pendientes } = await supabase.from('recepcion_diaria')
        .select('*, empleados_fabriquines(*)')
        .eq('semana_inicio', ultima_semana)
        .order('id', { ascending: false });
    
    res.render('admin/inventario', { inventario: inventario || [], lotes_pendientes: lotes_pendientes || [], ultima_semana });
});

router.get('/movimientos', isAdmin, async (req, res) => {
    const { data: movimientos } = await supabase.from('movimientos').select('*').order('fecha', { ascending: false }).order('hora', { ascending: false });
    const { data: inventario } = await supabase.from('inventario').select('*').order('material', { ascending: true });
    
    res.render('admin/movimientos_kardex', { movimientos: movimientos || [], inventario: inventario || [] });
});

router.post('/agregar_inventario', isAdmin, async (req, res) => {
    const { material, cantidad, categoria, descripcion } = req.body;
    const cantNum = parseFloat(cantidad);
    
    const { data: existente } = await supabase.from('inventario').select('*').eq('material', material).single();
    if (existente) {
        await supabase.from('inventario').update({ cantidad: existente.cantidad + cantNum, categoria: categoria }).eq('id', existente.id);
    } else {
        await supabase.from('inventario').insert([{ material, cantidad: cantNum, categoria }]);
    }
    
    const tiempo = obtenerHoraColombia();
    await registrarAuditoria(req, 'INVENTARIO', 'ENTRADA', { material, cantidad: cantNum });
    
    await supabase.from('movimientos').insert([{
        fecha: tiempo.fecha,
        hora: tiempo.hora,
        tipo_movimiento: 'ENTRADA',
        material: material,
        cantidad: cantNum,
        usuario: req.session.usuario || 'Admin',
        descripcion: descripcion || 'Ingreso manual'
    }]);
    
    res.redirect('/movimientos');
});

router.post('/restar_inventario', isAdmin, async (req, res) => {
    const { material_id, cantidad_salida, descripcion_salida, nombre_material } = req.body;
    const cantNum = parseFloat(cantidad_salida);
    
    const { data: existente } = await supabase.from('inventario').select('*').eq('id', material_id).single();
    
    if (existente && existente.cantidad >= cantNum) {
        await supabase.from('inventario').update({ cantidad: existente.cantidad - cantNum }).eq('id', existente.id);
        const tiempo = obtenerHoraColombia();
        await registrarAuditoria(req, 'INVENTARIO', 'SALIDA', { material: nombre_material, cantidad: cantNum });

        await supabase.from('movimientos').insert([{
            fecha: tiempo.fecha,
            hora: tiempo.hora,
            tipo_movimiento: 'SALIDA',
            material: nombre_material,
            cantidad: cantNum,
            usuario: req.session.usuario || 'Admin',
            descripcion: descripcion_salida || 'Salida a producción / Despacho'
        }]);
    }
    res.redirect('/movimientos');
});

// Panel del trabajador (Mi Cierre de Produccion). Cada rol operativo ve SOLO sus datos (req.session.usuario).
// Restaura la logica del server original: la refactorizacion modular la dejo con isAdmin y sin datos (500 para todos).
const ROLES_CIERRE = ['fabriquin', 'fabricacion', 'envolvedor', 'anillador', 'empacador'];

router.get('/cierre_diario', isAuth, async (req, res) => {
    if (!ROLES_CIERRE.includes(req.session.rol)) return res.redirect('/');
    const usuario = req.session.usuario;

    const { data: produccion } = await supabase.from('produccion_fabriquines')
        .select('*').eq('usuario', usuario).eq('estado', 'PENDIENTE').order('fecha', { ascending: false });
    const ganancia_semana = (produccion || []).reduce((s, p) => s + parseFloat(p.total_ganado || 0), 0);

    const { data: deudas } = await supabase.from('deudores_fabriquines')
        .select('*').eq('usuario', usuario).eq('estado', 'ACTIVA');
    const deuda_total = (deudas || []).reduce((s, d) => s + parseFloat(d.monto_deuda || 0), 0);

    const { data: tareas_asignadas } = await supabase.from('pedidos')
        .select('*').eq('usuario', usuario).order('id', { ascending: false });

    res.render('admin/cierre_diario', {
        produccion: produccion || [],
        ganancia_semana,
        deuda_total,
        saldo_neto: ganancia_semana - deuda_total,
        usuario,
        tareas_asignadas: tareas_asignadas || []
    });
});

// Guia viva del sistema de diseño (tokens y componentes), solo administracion.
router.get('/guia_estilos', isAdmin, (req, res) => res.render('guia_estilos'));


// ---------------- CRUD USUARIOS ----------------

router.post('/agregar_usuario', isAdmin, async (req, res) => {
    const { usuario, password, rol } = req.body;
    const hashedPassword = await bcrypt.hash(password, 10);
    await supabase.from('usuarios').insert([{ usuario, password: hashedPassword, rol }]);
    res.redirect('/usuarios');
});

router.get('/eliminar_usuario/:id', isAdmin, async (req, res) => {
    await supabase.from('usuarios').delete().eq('id', req.params.id);
    res.redirect('/usuarios');
});

// ---------------- EMPLEADOS (todos los roles) ----------------
// Responden JSON cuando la petición lo pide (ui.js) y conservan la redirección clásica sin JavaScript.
// Todo esto es solo para administradores (isAdmin): crear, editar códigos y cambiar las iniciales.

function validarEmpleado({ nombre, cedula }) {
    const campos = {};
    if (!nombre) campos.nombre = 'Escribe el nombre completo del trabajador.';
    else if (nombre.length < 3) campos.nombre = 'El nombre es muy corto: escribe al menos 3 letras.';
    else if (nombre.length > 80) campos.nombre = 'El nombre es muy largo: usa máximo 80 caracteres.';
    else if (!/^[\p{L}][\p{L}\s.'-]*$/u.test(nombre)) campos.nombre = 'El nombre solo puede tener letras, espacios, punto, apóstrofo o guion.';
    if (!cedula) campos.cedula = 'Escribe el documento de identidad (ejemplo: CC-88193514).';
    else if (!/^[A-Za-z]{0,2}-?\d{5,12}$/.test(cedula.replace(/[.\s]/g, ''))) campos.cedula = 'El documento debe tener entre 5 y 12 números, con prefijo opcional (CC-, V-, E-).';
    return campos;
}

function fallo(req, res, status, mensaje, campos) {
    if (quiereJSON(req)) return res.status(status).json({ ok: false, mensaje, campos });
    return res.send(mostrarAlerta('No se pudo completar', mensaje, 'warning', '/empleados'));
}

async function listarTodos() {
    const filas = [];
    const faltantes = [];
    for (const rol of Object.keys(ROLES)) {
        const { data, error } = await supabase.from(ROLES[rol].tabla).select('*');
        if (error) { faltantes.push(rol); continue; }
        (data || []).forEach(e => filas.push({ id: e.id, rol, codigo: e.codigo || '', nombre: e.nombre, cedula: e.cedula || '' }));
    }
    filas.sort((a, b) => (a.rol === b.rol ? 0 : Object.keys(ROLES).indexOf(a.rol) - Object.keys(ROLES).indexOf(b.rol))
        || String(a.codigo || '~').localeCompare(String(b.codigo || '~'), 'es', { numeric: true }) || a.nombre.localeCompare(b.nombre, 'es'));
    return { filas, faltantes };
}

router.get('/empleados', isAdmin, async (req, res) => {
    const { filas, faltantes } = await listarTodos();
    const { iniciales, configurable } = await leerIniciales();
    const { data: prestamos } = await supabase.from('prestamos_fabriquines').select('*').eq('estado', 'activo');
    res.render('admin/empleados', { empleados: filas, roles: ROLES, iniciales, configurable, faltantes, prestamos: prestamos || [] });
});

router.get('/api/empleados', isAdmin, async (req, res) => {
    const { filas } = await listarTodos();
    res.json({ ok: true, empleados: filas });
});

router.post('/agregar_empleado', isAdmin, async (req, res) => {
    const json = quiereJSON(req);
    // Sin rol por defecto: antes, si el formulario no lo enviaba, todo quedaba como fabriquín
    const rol = String(req.body.rol || '');
    if (!ROLES[rol]) return fallo(req, res, 422, 'Elige un rol válido.', { rol: 'Elige un rol válido.' });
    const datos = {
        nombre: String(req.body.nombre || '').trim().replace(/\s+/g, ' '),
        cedula: String(req.body.cedula || '').trim()
    };
    const campos = validarEmpleado(datos);
    const manual = String(req.body.codigo || '').trim().toUpperCase();
    if (manual && !REGEX_CODIGO.test(manual)) campos.codigo = 'El código es una letra y al menos dos números (ejemplo: F01).';
    if (Object.keys(campos).length) return fallo(req, res, 422, 'Revisa los datos marcados.', campos);

    const { data, enUso, error } = await crearTrabajador(rol, datos, manual);
    if (enUso) return fallo(req, res, 422, 'Revisa los datos marcados.', { codigo: `Ya existe un trabajador con el código ${enUso}. Usa otro código.` });
    if (error && /codigo/i.test(error.message) && rol !== 'fabriquin') {
        return fallo(req, res, 500, 'Falta ejecutar la migración v3.4_empleados_codigos.sql en Supabase (columna "codigo" ausente).');
    }
    if (error) { console.error('[agregar_empleado]', error.message); return fallo(req, res, 500, 'No se pudo guardar en la base de datos. Inténtalo de nuevo.'); }
    registrarAuditoria(req, 'Empleados', 'EMPLEADO_CREADO', { detalle: `${ROLES[rol].etiqueta} ${data.codigo} - ${datos.nombre}` });
    const emp = { id: data.id, rol, codigo: data.codigo, nombre: data.nombre, cedula: data.cedula };
    if (json) return res.status(201).json({ ok: true, empleado: emp });
    res.redirect('/empleados');
});

// Cambiar el código de un trabajador ya creado (solo admin).
router.post('/empleados/:rol/:id/codigo', isAdmin, async (req, res) => {
    const { rol, id } = req.params;
    if (!ROLES[rol]) return fallo(req, res, 404, 'Rol no válido.');
    const codigo = String(req.body.codigo || '').trim().toUpperCase();
    if (!REGEX_CODIGO.test(codigo)) return fallo(req, res, 422, 'El código es una letra y al menos dos números (ejemplo: F01).', { codigo: 'Formato inválido.' });
    if (await codigoEnUso(codigo, { rol, id })) return fallo(req, res, 422, `Ya existe un trabajador con el código ${codigo}.`, { codigo: 'Código repetido.' });
    const { error } = await supabase.from(ROLES[rol].tabla).update({ codigo }).eq('id', id);
    if (error) { console.error('[codigo_empleado]', error.message); return fallo(req, res, 500, 'No se pudo cambiar el código. ¿Ya se ejecutó la migración v3.4?'); }
    registrarAuditoria(req, 'Empleados', 'EMPLEADO_CODIGO', { detalle: `${ROLES[rol].etiqueta} #${id} → ${codigo}` });
    if (quiereJSON(req)) return res.json({ ok: true, codigo });
    res.redirect('/empleados');
});

// Cambiar la inicial de cada rol (solo admin). Renumera a los trabajadores de los roles afectados:
// la primera petición devuelve la vista previa y la segunda, con "confirmar", la aplica toda o nada.
router.post('/empleados/iniciales', isAdmin, async (req, res) => {
    const nuevas = {};
    const campos = {};
    for (const rol of Object.keys(ROLES)) {
        const inicial = String(req.body[rol] || '').trim().toUpperCase();
        if (!REGEX_INICIAL.test(inicial)) campos[rol] = 'Usa una sola letra (ejemplo: F).';
        nuevas[rol] = inicial;
    }
    if (Object.keys(campos).length) return fallo(req, res, 422, 'Cada inicial debe ser una sola letra.', campos);

    const { iniciales, configurable } = await leerIniciales();
    const { trabajadores, faltantes } = await leerTrabajadores();
    if (!configurable || faltantes.length) return fallo(req, res, 500, 'No se pudieron guardar las iniciales. Falta ejecutar la migración v3.4_empleados_codigos.sql.');

    const cambios = planRenumeracion(trabajadores, iniciales, nuevas);
    const firma = cambios.map(c => `${c.rol}:${c.id}:${c.antes}>${c.despues}`).join('|');

    if (cambios.length && req.body.confirmar !== firma) {
        if (!quiereJSON(req)) return fallo(req, res, 422, 'Este cambio renumera trabajadores: confírmalo desde la pantalla de Trabajadores.');
        const conNombre = cambios.map(c => ({ ...c, nombre: (trabajadores.find(e => e.rol === c.rol && e.id === c.id) || {}).nombre }));
        return res.json({ ok: true, requiereConfirmacion: true, cambios: conNombre, firma });
    }

    let error;
    if (cambios.length) {
        ({ error } = await supabase.rpc('aplicar_codigos', { p_iniciales: nuevas, p_cambios: cambios }));
    } else {
        ({ error } = await supabase.from('config_codigos').upsert(Object.keys(nuevas).map(rol => ({ rol, inicial: nuevas[rol] })), { onConflict: 'rol' }));
    }
    if (faltaFuncion(error)) return fallo(req, res, 500, 'No se cambió nada: falta ejecutar la migración v3.7_codigos_atomicos.sql en Supabase.');
    if (error && /datos_cambiaron|codigo_en_uso/.test(error.message)) return fallo(req, res, 409, 'No se cambió nada: los trabajadores se modificaron mientras confirmabas. Vuelve a intentarlo.');
    if (error) { console.error('[iniciales]', error.message); return fallo(req, res, 500, 'No se pudieron guardar las iniciales. No se cambió nada.'); }

    registrarAuditoria(req, 'Empleados', 'EMPLEADO_INICIALES', { detalle: Object.keys(nuevas).map(r => `${r}=${nuevas[r]}`).join(', '), cambios });
    if (quiereJSON(req)) return res.json({ ok: true, cambiados: cambios.length });
    res.redirect('/empleados');
});

async function eliminarEmpleado(req, res, rol, id) {
    const json = quiereJSON(req);
    const { error } = await supabase.from(ROLES[rol].tabla).delete().eq('id', id);
    if (error) {
        const msg = 'No se pudo eliminar: puede tener registros de producción asociados. Inténtalo de nuevo o conserva el historial.';
        if (json) return res.status(500).json({ ok: false, mensaje: msg });
        return res.send(mostrarAlerta('No se pudo eliminar', msg, 'error', '/empleados'));
    }
    if (json) return res.json({ ok: true });
    res.redirect('/empleados');
}
router.post('/eliminar_empleado/:rol/:id', isAdmin, (req, res) => ROLES[req.params.rol] ? eliminarEmpleado(req, res, req.params.rol, req.params.id) : fallo(req, res, 404, 'Rol no válido.'));
router.post('/eliminar_empleado/:id', isAdmin, (req, res) => eliminarEmpleado(req, res, 'fabriquin', req.params.id));



// ---------------- PRÉSTAMOS FABRIQUINES ----------------

router.post('/nuevo_prestamo', isAdmin, async (req, res) => {
    const empId = req.body.empleado_id;
    const montoNuevo = parseInt(req.body.monto_total) || 0;
    const concepto = req.body.concepto || '';
    if (montoNuevo <= 0) return res.send(mostrarAlerta('Error', 'El monto debe ser mayor a cero.', 'warning'));

    const { data: activo } = await supabase.from('prestamos_fabriquines')
        .select('*').eq('empleado_id', empId).eq('estado', 'activo').single();

    if (activo) {
        const nuevoSaldo = activo.saldo_pendiente + montoNuevo;
        await supabase.from('prestamos_fabriquines').update({
            saldo_pendiente: nuevoSaldo,
            monto_total: activo.monto_total + montoNuevo,
            concepto: (activo.concepto || '') + ` + ${concepto}`
        }).eq('id', activo.id);
    } else {
        await supabase.from('prestamos_fabriquines').insert([{
            empleado_id: empId,
            monto_total: montoNuevo,
            saldo_pendiente: montoNuevo,
            concepto: concepto,
            fecha_prestamo: new Date().toISOString().split('T')[0],
            estado: 'activo'
        }]);
    }
    res.redirect('/empleados');
});

router.post('/abonar_prestamo/:id', isAdmin, async (req, res) => {
    const prestamoId = req.params.id;
    const abono = parseInt(req.body.monto_abono) || 0;
    if (abono <= 0) return res.send(mostrarAlerta('Error', 'El abono debe ser mayor a cero.', 'warning'));

    const { data: prestamo } = await supabase.from('prestamos_fabriquines').select('*').eq('id', prestamoId).single();
    if (!prestamo) return res.send(mostrarAlerta('Error', 'Préstamo no encontrado.', 'error'));

    const nuevoSaldo = Math.max(0, prestamo.saldo_pendiente - abono);
    const nuevoEstado = nuevoSaldo === 0 ? 'pagado' : 'activo';

    await supabase.from('prestamos_fabriquines').update({
        saldo_pendiente: nuevoSaldo,
        estado: nuevoEstado
    }).eq('id', prestamoId);

    const tiempo = obtenerHoraColombia();
    await supabase.from('abonos_prestamo').insert([{
        prestamo_id: prestamoId,
        empleado_id: prestamo.empleado_id,
        monto_abono: abono,
        fecha_abono: tiempo.fecha,
        semana_ref: `Semana del ${tiempo.fecha}`
    }]);

    res.redirect('/empleados');
});

// ---------------- INVENTARIO EXTRA ----------------

router.get('/eliminar_inventario/:id', isAdmin, async (req, res) => {
    await supabase.from('inventario').delete().eq('id', req.params.id);
    res.redirect('/inventario');
});

router.post('/registrar_venta', isAdmin, async (req, res) => {
    const { material_id, cantidad_vendida, valor_venta, nombre_material } = req.body;
    const cantNum = parseFloat(cantidad_vendida);
    const valorNum = parseInt(valor_venta) || 0;
    
    const { data: existente } = await supabase.from('inventario').select('*').eq('id', material_id).single();
    
    if (existente && existente.cantidad >= cantNum) {
        await supabase.from('inventario').update({ cantidad: existente.cantidad - cantNum }).eq('id', existente.id);
        
        const tiempo = obtenerHoraColombia();
        
        await supabase.from('movimientos').insert([{
            fecha: tiempo.fecha,
            hora: tiempo.hora,
            tipo_movimiento: 'SALIDA',
            material: nombre_material,
            cantidad: cantNum,
            usuario: req.session.usuario || 'Admin',
            descripcion: `[VENTA] $${valorNum.toLocaleString('es-CO')} COP`
        }]);
    }
    res.redirect('/movimientos');
});

module.exports = router;
