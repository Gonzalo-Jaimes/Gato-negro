// Roles de trabajadores, su tabla y la inicial de su código (F01, A01, E01, P01).
// Las iniciales se guardan en la tabla config_codigos (solo las edita un admin); si esa tabla
// aún no existe se usan las iniciales por defecto y el panel avisa que falta la migración v3.4.
//
// El ORDEN de ROLES es la jerarquía de numeración: Fabriquín → Anillador → Envolvedor → Empacador.
// Los roles que comparten letra comparten una sola secuencia de consecutivos.
const { supabase } = require('./shared');

const ROLES = {
    fabriquin:     { tabla: 'empleados_fabriquines',   etiqueta: 'Fabriquín',     plural: 'Fabriquines',    inicial: 'F' },
    anillador:     { tabla: 'empleados_anilladores',   etiqueta: 'Anillador',     plural: 'Anilladores',    inicial: 'A' },
    envolvedora:   { tabla: 'empleados_envolvedoras',  etiqueta: 'Envolvedor/a',  plural: 'Envolvedores',   inicial: 'E' },
    empacador:     { tabla: 'empleados_empacadores',   etiqueta: 'Empacador',     plural: 'Empacadores',    inicial: 'P' },
};

const REGEX_INICIAL = /^[A-Z]$/;
const REGEX_CODIGO = /^[A-Z]\d{2,4}$/;

// Iniciales vigentes por rol: { fabriquin: 'F', ... }
async function leerIniciales() {
    const iniciales = {};
    Object.keys(ROLES).forEach(r => { iniciales[r] = ROLES[r].inicial; });
    const { data, error } = await supabase.from('config_codigos').select('rol, inicial');
    if (error) return { iniciales, configurable: false };
    (data || []).forEach(f => { if (ROLES[f.rol] && REGEX_INICIAL.test(f.inicial)) iniciales[f.rol] = f.inicial; });
    return { iniciales, configurable: true };
}

// Todos los trabajadores de los cuatro roles. "faltantes" son los roles cuya tabla no se pudo leer.
async function leerTrabajadores() {
    const trabajadores = [];
    const faltantes = [];
    for (const rol of Object.keys(ROLES)) {
        const { data, error } = await supabase.from(ROLES[rol].tabla).select('*');
        if (error) { faltantes.push(rol); continue; }
        (data || []).forEach(e => trabajadores.push({ rol, id: e.id, codigo: e.codigo ?? null, nombre: e.nombre, created_at: e.created_at }));
    }
    return { trabajadores, faltantes };
}

// Número de un código con esa letra ("F07" → 7), o null si no corresponde.
function numeroDe(codigo, letra) {
    const m = new RegExp('^' + letra + '(\\d+)$').exec(String(codigo || '').toUpperCase());
    return m ? parseInt(m[1], 10) : null;
}
const formatear = (letra, n) => letra + String(n).padStart(2, '0');

// Siguiente consecutivo de la letra, mirando a todos los trabajadores (no rellena huecos).
function siguienteCodigo(trabajadores, letra) {
    const max = trabajadores.reduce((m, e) => Math.max(m, numeroDe(e.codigo, letra) || 0), 0);
    return formatear(letra, max + 1);
}

// Orden dentro de un rol: por número actual (sin número al final), luego antigüedad y nombre.
function porOrdenActual(a, b) {
    const n = e => { const m = /(\d+)$/.exec(e.codigo || ''); return m ? parseInt(m[1], 10) : Infinity; };
    return (n(a) === n(b) ? 0 : n(a) - n(b))
        || String(a.created_at || '').localeCompare(String(b.created_at || ''))
        || String(a.nombre || '').localeCompare(String(b.nombre || ''), 'es');
}

// Códigos que cambian al pasar de las iniciales "antes" a las "despues": [{ rol, id, antes, despues }].
// Solo se renumeran las letras a las que llega algún rol. En cada una, los roles van en orden jerárquico:
// el primero conserva sus números si ya tenía la letra; los siguientes continúan después de él.
function planRenumeracion(trabajadores, antes, despues) {
    const roles = Object.keys(ROLES);
    const letras = [...new Set(roles.filter(r => antes[r] !== despues[r]).map(r => despues[r]))];
    const cambios = [];

    for (const letra of letras) {
        const grupo = roles.filter(r => despues[r] === letra);
        // Códigos con esta letra puestos a mano en roles que no son del grupo: no se pueden repetir
        const ocupados = new Set(trabajadores.filter(e => !grupo.includes(e.rol)).map(e => numeroDe(e.codigo, letra)).filter(n => n !== null));
        let ultimo = 0;

        grupo.forEach((rol, i) => {
            let pendientes = trabajadores.filter(e => e.rol === rol).sort(porOrdenActual);
            if (i === 0 && antes[rol] === letra) {
                pendientes = pendientes.filter(e => {
                    const n = numeroDe(e.codigo, letra);
                    if (n === null || ocupados.has(n)) return true;
                    ocupados.add(n);
                    ultimo = Math.max(ultimo, n);
                    return false;
                });
            }
            for (const e of pendientes) {
                do { ultimo++; } while (ocupados.has(ultimo));
                ocupados.add(ultimo);
                const nuevo = formatear(letra, ultimo);
                if (nuevo !== e.codigo) cambios.push({ rol, id: e.id, antes: e.codigo, despues: nuevo });
            }
        });
    }
    return cambios;
}

// ¿El código ya lo usa otro trabajador de cualquier rol? (para no repetirlo entre tablas)
async function codigoEnUso(codigo, excluir) {
    for (const rol of Object.keys(ROLES)) {
        const { data, error } = await supabase.from(ROLES[rol].tabla).select('id').eq('codigo', codigo).limit(2);
        if (error) continue; // tabla o columna aún sin crear
        const otros = (data || []).filter(f => !(excluir && excluir.rol === rol && String(f.id) === String(excluir.id)));
        if (otros.length) return true;
    }
    return false;
}

// ¿El error es porque la función SQL todavía no existe en la base de datos?
const faltaFuncion = error => !!error && (error.code === 'PGRST202' || /could not find the function/i.test(error.message || ''));

// Crea un trabajador. Sin código manual asigna el siguiente consecutivo de la letra de su rol.
// Devuelve { data } o { enUso: codigo } o { error }.
async function crearTrabajador(rol, { nombre, cedula }, codigoManual) {
    const { iniciales } = await leerIniciales();
    let codigo = codigoManual;
    for (let intento = 0; intento < 3; intento++) {
        if (!codigoManual) codigo = siguienteCodigo((await leerTrabajadores()).trabajadores, iniciales[rol]);
        else if (await codigoEnUso(codigo)) return { enUso: codigo };

        // La función SQL (v3.7) bloquea altas simultáneas para que no salgan dos códigos iguales
        let { data, error } = await supabase.rpc('crear_trabajador', { p_rol: rol, p_nombre: nombre, p_cedula: cedula, p_codigo: codigo });
        if (faltaFuncion(error)) {
            const fila = { nombre, cedula, codigo };
            if (rol === 'fabriquin') fila.deuda_tabacos = 0;
            ({ data, error } = await supabase.from(ROLES[rol].tabla).insert([fila]).select('*').single());
        }
        if (!error) return { data };
        if (!/codigo_en_uso/.test(error.message)) return { error };
        if (codigoManual) return { enUso: codigo };
    }
    return { enUso: codigo };
}

module.exports = { ROLES, REGEX_INICIAL, REGEX_CODIGO, leerIniciales, leerTrabajadores, siguienteCodigo, planRenumeracion, codigoEnUso, crearTrabajador, faltaFuncion };
