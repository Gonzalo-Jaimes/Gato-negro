-- v3.9: Empaque con asignaciones y recepciones ligadas al inventario.
-- Ejecutar en el SQL Editor de Supabase. Es idempotente (se puede repetir sin daño).
--
-- Reglas:
--   * 1 bulto = 1.250 tabacos. Cajas de 25 o de 50.
--   * Tipos: 'gato' y 'intabaca'; cada uno sale de su fila 'Tabacos Envueltos (Marca)'.
--   * Al ASIGNAR se descuentan el tabaco de origen y las cajas vacías que se van a llenar
--     ('Cajas Vacías x25/x50 (Marca)'). Al RECIBIR se suman cajas terminadas ('Cajas de 25/50 (Marca)').
--     Al ANULAR vuelven al inventario el tabaco que no quedó en cajas y las cajas vacías sin usar.
--   * Cada operación es una función: se guarda completa o no se guarda nada.
-- Las mismas reglas de cálculo están en public/js/empaque_calc.js.

CREATE TABLE IF NOT EXISTS public.asignaciones_empaque (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    empleado_id   uuid NOT NULL REFERENCES public.empleados_empacadores(id),
    tipo          text NOT NULL CHECK (tipo IN ('gato', 'intabaca')),
    cantidad      integer NOT NULL CHECK (cantidad > 0),
    presentacion  integer NOT NULL CHECK (presentacion IN (25, 50)),
    recibido      integer NOT NULL DEFAULT 0 CHECK (recibido >= 0),
    estado        text NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'parcial', 'completada', 'anulada')),
    creado_por    text,
    fecha         text NOT NULL,
    hora          text NOT NULL,
    clave         uuid NOT NULL UNIQUE,   -- identifica el envío del formulario: evita duplicados
    created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.recepciones_empaque (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    asignacion_id  uuid NOT NULL REFERENCES public.asignaciones_empaque(id),
    bultos         integer NOT NULL CHECK (bultos >= 0),
    sueltos        integer NOT NULL CHECK (sueltos >= 0),
    total          integer NOT NULL CHECK (total > 0),
    cajas          integer NOT NULL,                 -- cajas completas que esta entrega sumó al inventario
    excedido       integer NOT NULL DEFAULT 0,       -- tabacos por encima de lo asignado (autorizados)
    motivo         text,
    sobrante       integer NOT NULL DEFAULT 0,       -- tabacos sin completar caja, devueltos al cerrar
    recibido_por   text,
    fecha          text NOT NULL,
    hora           text NOT NULL,
    clave          uuid NOT NULL UNIQUE,
    created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS asignaciones_empaque_estado ON public.asignaciones_empaque (estado);
CREATE INDEX IF NOT EXISTS recepciones_empaque_asignacion ON public.recepciones_empaque (asignacion_id);

-- Cajas vacías (insumo, se ingresan desde el Kardex) y cajas llenas (producto terminado)
INSERT INTO public.inventario (material, cantidad, categoria)
SELECT v.material, 0, v.categoria
FROM (VALUES
    ('Cajas Vacías x25 (Gato)',     'Insumos'),
    ('Cajas Vacías x50 (Gato)',     'Insumos'),
    ('Cajas Vacías x25 (Intabaca)', 'Insumos'),
    ('Cajas Vacías x50 (Intabaca)', 'Insumos'),
    ('Cajas de 25 (Gato)',          'Producto Terminado'),
    ('Cajas de 50 (Gato)',          'Producto Terminado'),
    ('Cajas de 25 (Intabaca)',      'Producto Terminado'),
    ('Cajas de 50 (Intabaca)',      'Producto Terminado')
) AS v(material, categoria)
WHERE NOT EXISTS (SELECT 1 FROM public.inventario i WHERE i.material = v.material);

-- Suma (o resta, si es negativo) al inventario y deja el movimiento en el Kardex.
-- Bloquea la fila hasta terminar la operación. Nunca deja una existencia en negativo.
CREATE OR REPLACE FUNCTION public.empaque_mover(
    p_material text, p_cambio integer, p_categoria text,
    p_usuario text, p_fecha text, p_hora text, p_detalle text
) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    v_id integer;
    v_hay numeric;
BEGIN
    IF p_cambio = 0 THEN RETURN; END IF;

    SELECT id, cantidad::numeric INTO v_id, v_hay
    FROM public.inventario WHERE material = p_material ORDER BY id LIMIT 1 FOR UPDATE;

    IF p_cambio < 0 AND coalesce(v_hay, 0) < -p_cambio THEN
        RAISE EXCEPTION '%:%', CASE WHEN p_material LIKE 'Cajas Vacías%' THEN 'sin_cajas' ELSE 'stock_insuficiente' END,
            greatest(floor(coalesce(v_hay, 0)), 0);
    END IF;

    IF v_id IS NULL THEN
        INSERT INTO public.inventario (material, cantidad, categoria) VALUES (p_material, p_cambio, p_categoria);
    ELSE
        UPDATE public.inventario SET cantidad = cantidad + p_cambio WHERE id = v_id;
    END IF;

    INSERT INTO public.movimientos (fecha, hora, tipo_movimiento, material, cantidad, usuario, descripcion)
    VALUES (p_fecha, p_hora, CASE WHEN p_cambio > 0 THEN 'ENTRADA' ELSE 'SALIDA' END,
            p_material, abs(p_cambio), p_usuario, p_detalle);
END $$;

CREATE OR REPLACE FUNCTION public.empaque_asignar(
    p_empleado uuid, p_tipo text, p_cantidad integer, p_presentacion integer,
    p_usuario text, p_fecha text, p_hora text, p_clave uuid
) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
    v_nombre text;
    v_marca text;
    v_id uuid;
BEGIN
    -- Dos envíos del mismo formulario esperan turno aquí
    PERFORM pg_advisory_xact_lock(hashtext(p_clave::text));
    SELECT id INTO v_id FROM public.asignaciones_empaque WHERE clave = p_clave;
    IF v_id IS NOT NULL THEN RETURN jsonb_build_object('id', v_id, 'repetida', true); END IF;

    v_marca := CASE p_tipo WHEN 'gato' THEN 'Gato' WHEN 'intabaca' THEN 'Intabaca' END;
    IF v_marca IS NULL THEN RAISE EXCEPTION 'tipo_invalido'; END IF;
    IF p_cantidad IS NULL OR p_cantidad <= 0 THEN RAISE EXCEPTION 'cantidad_invalida'; END IF;

    SELECT nombre INTO v_nombre FROM public.empleados_empacadores
    WHERE id = p_empleado AND estado IS DISTINCT FROM false;
    IF v_nombre IS NULL THEN RAISE EXCEPTION 'empleado_invalido'; END IF;

    INSERT INTO public.asignaciones_empaque (empleado_id, tipo, cantidad, presentacion, creado_por, fecha, hora, clave)
    VALUES (p_empleado, p_tipo, p_cantidad, p_presentacion, p_usuario, p_fecha, p_hora, p_clave)
    RETURNING id INTO v_id;

    PERFORM public.empaque_mover(format('Tabacos Envueltos (%s)', v_marca), -p_cantidad, 'Producto en Proceso',
        p_usuario, p_fecha, p_hora, format('Empaque #%s: asignación a %s', left(v_id::text, 8), v_nombre));
    PERFORM public.empaque_mover(format('Cajas Vacías x%s (%s)', p_presentacion, v_marca), -(p_cantidad / p_presentacion), 'Insumos',
        p_usuario, p_fecha, p_hora, format('Empaque #%s: cajas entregadas a %s', left(v_id::text, 8), v_nombre));

    RETURN jsonb_build_object('id', v_id, 'repetida', false);
END $$;

CREATE OR REPLACE FUNCTION public.empaque_recibir(
    p_asignacion uuid, p_bultos integer, p_sueltos integer, p_permitir_exceso boolean, p_motivo text,
    p_usuario text, p_fecha text, p_hora text, p_clave uuid
) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
    a public.asignaciones_empaque%ROWTYPE;
    v_nombre text;
    v_marca text;
    v_ref text;
    v_total integer;
    v_excedido integer;
    v_nuevo integer;
    v_cajas integer;
    v_sobrante integer := 0;
    v_estado text;
BEGIN
    -- El bloqueo de la asignación pone en fila las recepciones simultáneas
    SELECT * INTO a FROM public.asignaciones_empaque WHERE id = p_asignacion FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'asignacion_no_existe'; END IF;

    IF EXISTS (SELECT 1 FROM public.recepciones_empaque WHERE clave = p_clave) THEN
        RETURN jsonb_build_object('repetida', true);
    END IF;
    IF a.estado NOT IN ('pendiente', 'parcial') THEN RAISE EXCEPTION 'asignacion_cerrada'; END IF;
    IF coalesce(p_bultos, -1) < 0 OR coalesce(p_sueltos, -1) < 0 THEN RAISE EXCEPTION 'cantidad_invalida'; END IF;

    v_total := p_bultos * 1250 + p_sueltos;
    IF v_total <= 0 THEN RAISE EXCEPTION 'cantidad_invalida'; END IF;

    v_excedido := greatest(v_total - (a.cantidad - a.recibido), 0);
    IF v_excedido > 0 AND NOT coalesce(p_permitir_exceso, false) THEN
        RAISE EXCEPTION 'excede_pendiente:%', a.cantidad - a.recibido;
    END IF;
    IF v_excedido > 0 AND coalesce(btrim(p_motivo), '') = '' THEN RAISE EXCEPTION 'falta_motivo'; END IF;

    SELECT nombre INTO v_nombre FROM public.empleados_empacadores WHERE id = a.empleado_id;
    v_marca := CASE a.tipo WHEN 'gato' THEN 'Gato' ELSE 'Intabaca' END;
    v_ref := format('Empaque #%s', left(a.id::text, 8));

    -- Lo que excede lo asignado nunca se descontó: sale ahora del inventario de origen
    PERFORM public.empaque_mover(format('Tabacos Envueltos (%s)', v_marca), -v_excedido, 'Producto en Proceso',
        p_usuario, p_fecha, p_hora, format('%s: entrega por encima de lo asignado (%s). %s', v_ref, v_nombre, btrim(p_motivo)));

    v_nuevo := a.recibido + v_total;
    -- Un exceso puede llenar más cajas de las que se entregaron vacías al asignar
    IF v_excedido > 0 THEN
        PERFORM public.empaque_mover(format('Cajas Vacías x%s (%s)', a.presentacion, v_marca),
            -(v_nuevo / a.presentacion - a.cantidad / a.presentacion), 'Insumos',
            p_usuario, p_fecha, p_hora, format('%s: cajas adicionales por el exceso (%s)', v_ref, v_nombre));
    END IF;
    -- Cajas contadas sobre el acumulado: varias entregas parciales no pierden unidades
    v_cajas := v_nuevo / a.presentacion - a.recibido / a.presentacion;
    v_estado := CASE WHEN v_nuevo >= a.cantidad THEN 'completada' ELSE 'parcial' END;

    PERFORM public.empaque_mover(format('Cajas de %s (%s)', a.presentacion, v_marca), v_cajas, 'Producto Terminado',
        p_usuario, p_fecha, p_hora, format('%s: recibido de %s', v_ref, v_nombre));

    IF v_estado = 'completada' THEN
        v_sobrante := v_nuevo % a.presentacion;
        PERFORM public.empaque_mover(format('Tabacos Envueltos (%s)', v_marca), v_sobrante, 'Producto en Proceso',
            p_usuario, p_fecha, p_hora, format('%s: sobrante que no completa caja (%s)', v_ref, v_nombre));
    END IF;

    INSERT INTO public.recepciones_empaque
        (asignacion_id, bultos, sueltos, total, cajas, excedido, motivo, sobrante, recibido_por, fecha, hora, clave)
    VALUES
        (a.id, p_bultos, p_sueltos, v_total, v_cajas, v_excedido,
         CASE WHEN v_excedido > 0 THEN btrim(p_motivo) END, v_sobrante, p_usuario, p_fecha, p_hora, p_clave);

    UPDATE public.asignaciones_empaque SET recibido = v_nuevo, estado = v_estado WHERE id = a.id;

    RETURN jsonb_build_object('repetida', false, 'total', v_total, 'cajas', v_cajas, 'sobrante', v_sobrante,
        'pendiente', greatest(a.cantidad - v_nuevo, 0), 'estado', v_estado);
END $$;

CREATE OR REPLACE FUNCTION public.empaque_anular(
    p_asignacion uuid, p_usuario text, p_fecha text, p_hora text
) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
    a public.asignaciones_empaque%ROWTYPE;
    v_marca text;
    v_devuelto integer;
    v_cajas integer;
BEGIN
    SELECT * INTO a FROM public.asignaciones_empaque WHERE id = p_asignacion FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'asignacion_no_existe'; END IF;
    IF a.estado NOT IN ('pendiente', 'parcial') THEN RAISE EXCEPTION 'asignacion_cerrada'; END IF;

    v_marca := CASE a.tipo WHEN 'gato' THEN 'Gato' ELSE 'Intabaca' END;
    -- Vuelve todo lo que no quedó en cajas: lo pendiente más lo recibido que aún no completaba una
    v_devuelto := a.cantidad - (a.recibido / a.presentacion) * a.presentacion;

    PERFORM public.empaque_mover(format('Tabacos Envueltos (%s)', v_marca), v_devuelto, 'Producto en Proceso',
        p_usuario, p_fecha, p_hora, format('Empaque #%s: asignación anulada, devolución', left(a.id::text, 8)));

    v_cajas := a.cantidad / a.presentacion - a.recibido / a.presentacion;
    PERFORM public.empaque_mover(format('Cajas Vacías x%s (%s)', a.presentacion, v_marca), v_cajas, 'Insumos',
        p_usuario, p_fecha, p_hora, format('Empaque #%s: asignación anulada, cajas sin usar', left(a.id::text, 8)));

    UPDATE public.asignaciones_empaque SET estado = 'anulada' WHERE id = a.id;
    RETURN jsonb_build_object('devuelto', v_devuelto, 'cajas', v_cajas);
END $$;

-- Para que la API de Supabase vea las tablas y funciones de inmediato
NOTIFY pgrst, 'reload schema';

-- Comprobación: deben salir 4 funciones
SELECT proname FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname LIKE 'empaque\_%' ORDER BY 1;
