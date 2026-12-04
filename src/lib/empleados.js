// Roles de trabajadores, su tabla y la inicial de su código (F01, A01, E01, P01).
// Las iniciales se guardan en la tabla config_codigos (solo las edita un admin); si esa tabla
// aún no existe se usan las iniciales por defecto y el panel avisa que falta la migración v3.4.
const { supabase } = require('./shared');

const ROLES = {
    fabriquin:     { tabla: 'empleados_fabriquines',   etiqueta: 'Fabriquín',     plural: 'Fabriquines',    inicial: 'F' },
    anillador:     { tabla: 'empleados_anilladores',   etiqueta: 'Anillador',     plural: 'Anilladores',    inicial: 'A' },
    envolvedora:   { tabla: 'empleados_envolvedoras',  etiqueta: 'Envolvedor/a',  plural: 'Envolvedores',   inicial: 'E' },
    empacador:     { tabla: 'empleados_empacadores',   etiqueta: 'Empacador',     plural: 'Empacadores',    inicial: 'P' },
};

const REGEX_INICIAL = /^[A-Z]{1,3}$/;
const REGEX_CODIGO = /^[A-Z]{1,3}\d{1,4}$/;

// Iniciales vigentes por rol: { fabriquin: 'F', ... }
async function leerIniciales() {
    const iniciales = {};
    Object.keys(ROLES).forEach(r => { iniciales[r] = ROLES[r].inicial; });
    const { data, error } = await supabase.from('config_codigos').select('rol, inicial');
    if (error) return { iniciales, configurable: false };
    (data || []).forEach(f => { if (ROLES[f.rol] && REGEX_INICIAL.test(f.inicial)) iniciales[f.rol] = f.inicial; });
    return { iniciales, configurable: true };
}

// Siguiente código consecutivo: inicial + (mayor número usado con esa inicial + 1), mínimo 2 dígitos.
async function siguienteCodigo(rol, inicial) {
    const { data } = await supabase.from(ROLES[rol].tabla).select('codigo');
    const re = new RegExp('^' + inicial + '(\\d+)$');
    let max = 0;
    (data || []).forEach(f => {
        const m = re.exec(String(f.codigo || '').toUpperCase());
        if (m) max = Math.max(max, parseInt(m[1], 10));
    });
    return inicial + String(max + 1).padStart(2, '0');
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

module.exports = { ROLES, REGEX_INICIAL, REGEX_CODIGO, leerIniciales, siguienteCodigo, codigoEnUso };
