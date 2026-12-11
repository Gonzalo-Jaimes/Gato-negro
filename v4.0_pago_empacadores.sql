-- v4.0: liquidación y pago de empacadores. Requiere v3.9_empaque.sql.
-- Ejecutar en el SQL Editor de Supabase. Es idempotente (se puede repetir sin daño).
--
-- Flujo, igual que los demás roles: entregas recibidas → LIQUIDAR (comprobante) → PAGAR desde Nómina.
-- Se paga por caja completa recibida. Cada liquidación guarda los precios con los que se calculó.

CREATE TABLE IF NOT EXISTS public.liquidaciones_empaque (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    empleado_id   uuid NOT NULL REFERENCES public.empleados_empacadores(id),
    cajas_25      integer NOT NULL,
    cajas_50      integer NOT NULL,
    precio_25     integer NOT NULL,
    precio_50     integer NOT NULL,
    total         integer NOT NULL CHECK (total > 0),
    estado        text NOT NULL DEFAULT 'liquidado' CHECK (estado IN ('liquidado', 'pagado_y_archivado')),
    creado_por    text,
    fecha         text NOT NULL,
    hora          text NOT NULL,
    fecha_pago    text,
    created_at    timestamptz NOT NULL DEFAULT now()
);

-- NULL = entrega todavía sin liquidar
ALTER TABLE public.recepciones_empaque
    ADD COLUMN IF NOT EXISTS liquidacion_id uuid REFERENCES public.liquidaciones_empaque(id);

CREATE INDEX IF NOT EXISTS recepciones_empaque_liquidacion ON public.recepciones_empaque (liquidacion_id);

-- Liquida todas las entregas pendientes de un empacador.
-- p_total_visto es el total que se mostró en pantalla: si cambió mientras tanto, no se liquida.
CREATE OR REPLACE FUNCTION public.empaque_liquidar(
    p_empleado uuid, p_precio_25 integer, p_precio_50 integer, p_total_visto integer,
    p_usuario text, p_fecha text, p_hora text
) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
    v_nombre text;
    v_ids uuid[];
    v_c25 integer;
    v_c50 integer;
    v_total integer;
    v_id uuid;
BEGIN
    -- Dos liquidaciones del mismo empacador esperan turno (doble clic)
    PERFORM pg_advisory_xact_lock(hashtext('liquidar:' || p_empleado::text));

    SELECT nombre INTO v_nombre FROM public.empleados_empacadores WHERE id = p_empleado;
    IF v_nombre IS NULL THEN RAISE EXCEPTION 'empleado_invalido'; END IF;

    SELECT array_agg(r.id),
           coalesce(sum(r.cajas) FILTER (WHERE a.presentacion = 25), 0),
           coalesce(sum(r.cajas) FILTER (WHERE a.presentacion = 50), 0)
    INTO v_ids, v_c25, v_c50
    FROM public.recepciones_empaque r
    JOIN public.asignaciones_empaque a ON a.id = r.asignacion_id
    WHERE a.empleado_id = p_empleado AND r.liquidacion_id IS NULL;

    v_total := coalesce(v_c25, 0) * p_precio_25 + coalesce(v_c50, 0) * p_precio_50;
    IF v_ids IS NULL OR v_total <= 0 THEN RAISE EXCEPTION 'nada_que_liquidar'; END IF;
    IF v_total <> p_total_visto THEN RAISE EXCEPTION 'cambio_total:%', v_total; END IF;

    INSERT INTO public.liquidaciones_empaque
        (empleado_id, cajas_25, cajas_50, precio_25, precio_50, total, creado_por, fecha, hora)
    VALUES (p_empleado, v_c25, v_c50, p_precio_25, p_precio_50, v_total, p_usuario, p_fecha, p_hora)
    RETURNING id INTO v_id;

    UPDATE public.recepciones_empaque SET liquidacion_id = v_id WHERE id = ANY (v_ids);

    -- Respaldo del pago en la misma tabla que usan los demás roles (la lee Analítica)
    INSERT INTO public.produccion_fabriquines (fecha, usuario, cantidad_producida, precio_por_unidad, total_ganado, estado)
    SELECT p_fecha::date, v_nombre || ' (Empacador x' || v.presentacion || ')', v.cajas, v.precio, v.cajas * v.precio, 'PAGADO'
    FROM (VALUES (25, v_c25, p_precio_25), (50, v_c50, p_precio_50)) AS v(presentacion, cajas, precio)
    WHERE v.cajas > 0;

    RETURN jsonb_build_object('id', v_id, 'total', v_total);
END $$;

-- Marca la liquidación como pagada y saca el dinero en el Kardex, las dos cosas o ninguna
CREATE OR REPLACE FUNCTION public.empaque_pagar(
    p_liquidacion uuid, p_usuario text, p_fecha text, p_hora text
) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
    l public.liquidaciones_empaque%ROWTYPE;
    v_nombre text;
BEGIN
    UPDATE public.liquidaciones_empaque SET estado = 'pagado_y_archivado', fecha_pago = p_fecha
    WHERE id = p_liquidacion AND estado = 'liquidado'
    RETURNING * INTO l;
    IF NOT FOUND THEN RAISE EXCEPTION 'ya_pagada'; END IF;

    SELECT nombre INTO v_nombre FROM public.empleados_empacadores WHERE id = l.empleado_id;

    INSERT INTO public.movimientos (fecha, hora, tipo_movimiento, material, cantidad, usuario, descripcion)
    VALUES (p_fecha, p_hora, 'SALIDA', 'Dinero (Nómina)', l.total, p_usuario,
            format('Pago de nómina Empacador: %s (liquidación %s del %s)', v_nombre, left(l.id::text, 8), l.fecha));

    RETURN jsonb_build_object('total', l.total);
END $$;

NOTIFY pgrst, 'reload schema';

-- Comprobación: deben salir 2 funciones
SELECT proname FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname IN ('empaque_liquidar', 'empaque_pagar') ORDER BY 1;
