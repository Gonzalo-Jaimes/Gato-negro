/* Reglas y cálculos de Empaque, compartidos por el servidor (require) y el navegador (window.EmpaqueCalc).
   Las mismas reglas están en v3.9_empaque.sql, que es donde se mueve el inventario: si cambian aquí, cambian allá. */
(function (raiz, fabrica) {
    if (typeof module === 'object' && module.exports) module.exports = fabrica();
    else raiz.EmpaqueCalc = fabrica();
})(this, function () {
    'use strict';
    const TABACOS_POR_BULTO = 1250;
    const PRESENTACIONES = [25, 50];
    // Pago por caja completa (documentacion/FINANZAS_Y_FORMULAS.md): un bulto son $7.000 en x25 y $10.000 en x50
    const PRECIO_CAJA = { 25: 140, 50: 400 };
    const pago = (cajas25, cajas50) => cajas25 * PRECIO_CAJA[25] + cajas50 * PRECIO_CAJA[50];
    const TIPOS = {
        gato:     { etiqueta: 'Envuelto Gato',     marca: 'Gato',     origen: 'Tabacos Envueltos (Gato)' },
        intabaca: { etiqueta: 'Envuelto Intabaca', marca: 'Intabaca', origen: 'Tabacos Envueltos (Intabaca)' },
    };

    // Nombre en inventario de las cajas vacías de una presentación y marca
    const cajaVacia = (presentacion, marca) => `Cajas Vacías x${presentacion} (${marca})`;

    // Entero no negativo escrito como texto ('' cuenta como 0). Cualquier otra cosa → null.
    function entero(v) {
        const s = String(v == null ? '' : v).trim();
        if (s === '') return 0;
        return /^\d{1,7}$/.test(s) ? Number(s) : null;
    }

    // Cuántos bultos y cajas son una cantidad de tabacos, sin redondear: lo que no completa queda aparte.
    function desglose(tabacos, presentacion) {
        return {
            bultos: Math.floor(tabacos / TABACOS_POR_BULTO),
            sueltos: tabacos % TABACOS_POR_BULTO,
            cajas: Math.floor(tabacos / presentacion),
            excedente: tabacos % presentacion,
        };
    }

    const total = (bultos, sueltos) => bultos * TABACOS_POR_BULTO + sueltos;

    // "1 bulto + 100 tabacos"
    function enBultos(tabacos) {
        const b = Math.floor(tabacos / TABACOS_POR_BULTO), s = tabacos % TABACOS_POR_BULTO;
        const partes = [];
        if (b) partes.push(b.toLocaleString('es-CO') + (b === 1 ? ' bulto' : ' bultos'));
        if (s || !b) partes.push(s.toLocaleString('es-CO') + (s === 1 ? ' tabaco' : ' tabacos'));
        return partes.join(' + ');
    }

    return { TABACOS_POR_BULTO, PRESENTACIONES, PRECIO_CAJA, pago, TIPOS, cajaVacia, entero, desglose, total, enBultos };
});
