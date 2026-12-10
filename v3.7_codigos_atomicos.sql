-- v3.7: altas y renumeración de códigos de trabajadores sin estados a medias.
-- Ejecutar UNA vez en el SQL Editor de Supabase. Es idempotente (se puede repetir sin daño).
-- Requiere v3.4 (columna "codigo" en las cuatro tablas y tabla config_codigos).

CREATE OR REPLACE FUNCTION public.tabla_de_rol(p_rol text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE p_rol
        WHEN 'fabriquin'   THEN 'empleados_fabriquines'
        WHEN 'anillador'   THEN 'empleados_anilladores'
        WHEN 'envolvedora' THEN 'empleados_envolvedoras'
        WHEN 'empacador'   THEN 'empleados_empacadores'
    END
$$;

CREATE OR REPLACE FUNCTION public.codigo_ocupado(p_codigo text) RETURNS boolean LANGUAGE sql STABLE AS $$
    SELECT EXISTS (SELECT 1 FROM public.empleados_fabriquines  WHERE codigo = p_codigo)
        OR EXISTS (SELECT 1 FROM public.empleados_anilladores  WHERE codigo = p_codigo)
        OR EXISTS (SELECT 1 FROM public.empleados_envolvedoras WHERE codigo = p_codigo)
        OR EXISTS (SELECT 1 FROM public.empleados_empacadores  WHERE codigo = p_codigo)
$$;

-- Alta de un trabajador. El bloqueo hace que dos altas simultáneas no reciban el mismo código.
CREATE OR REPLACE FUNCTION public.crear_trabajador(p_rol text, p_nombre text, p_cedula text, p_codigo text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
    v_tabla text := public.tabla_de_rol(p_rol);
    v_fila  jsonb;
BEGIN
    IF v_tabla IS NULL THEN RAISE EXCEPTION 'rol_invalido'; END IF;
    PERFORM pg_advisory_xact_lock(hashtext('codigos_trabajadores'));
    IF public.codigo_ocupado(p_codigo) THEN RAISE EXCEPTION 'codigo_en_uso'; END IF;

    IF p_rol = 'fabriquin' THEN
        INSERT INTO public.empleados_fabriquines (codigo, nombre, cedula, deuda_tabacos)
        VALUES (p_codigo, p_nombre, p_cedula, 0)
        RETURNING to_jsonb(empleados_fabriquines.*) INTO v_fila;
    ELSE
        EXECUTE format('INSERT INTO public.%I AS t (codigo, nombre, cedula) VALUES ($1, $2, $3) RETURNING to_jsonb(t.*)', v_tabla)
        INTO v_fila USING p_codigo, p_nombre, p_cedula;
    END IF;
    RETURN v_fila;
END $$;

-- Cambia las iniciales y renumera a los trabajadores: se aplica todo o nada.
-- p_iniciales: {"fabriquin":"F", ...}   p_cambios: [{"rol":"anillador","id":"...","antes":"A01","despues":"F65"}]
CREATE OR REPLACE FUNCTION public.aplicar_codigos(p_iniciales jsonb, p_cambios jsonb)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    c       record;
    v_filas integer;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('codigos_trabajadores'));

    -- 1) Códigos temporales: así los nuevos no chocan con los viejos. Si alguien cambió un dato
    --    después de la vista previa, no se toca nada.
    FOR c IN SELECT * FROM jsonb_to_recordset(p_cambios) AS x(rol text, id text, antes text, despues text) LOOP
        EXECUTE format('UPDATE public.%I SET codigo = $1 WHERE id::text = $2 AND codigo IS NOT DISTINCT FROM $3', public.tabla_de_rol(c.rol))
        USING '~' || c.id, c.id, c.antes;
        GET DIAGNOSTICS v_filas = ROW_COUNT;
        IF v_filas <> 1 THEN RAISE EXCEPTION 'datos_cambiaron'; END IF;
    END LOOP;

    -- 2) Códigos definitivos
    FOR c IN SELECT * FROM jsonb_to_recordset(p_cambios) AS x(rol text, id text, antes text, despues text) LOOP
        IF public.codigo_ocupado(c.despues) THEN RAISE EXCEPTION 'codigo_en_uso'; END IF;
        EXECUTE format('UPDATE public.%I SET codigo = $1 WHERE id::text = $2', public.tabla_de_rol(c.rol))
        USING c.despues, c.id;
    END LOOP;

    INSERT INTO public.config_codigos (rol, inicial)
    SELECT key, value FROM jsonb_each_text(p_iniciales)
    ON CONFLICT (rol) DO UPDATE SET inicial = EXCLUDED.inicial;
END $$;

-- Que la API de Supabase vea las funciones nuevas sin esperar
NOTIFY pgrst, 'reload schema';
