-- v3.4: códigos por rol (F, A, E, P) y panel de trabajadores.
-- Ejecutar UNA vez en el SQL Editor de Supabase. Es idempotente (se puede repetir sin daño).

-- 1) Columna "codigo" en las tablas que aún no la tienen (empleados_fabriquines ya la tiene).
ALTER TABLE public.empleados_anilladores  ADD COLUMN IF NOT EXISTS codigo text;
ALTER TABLE public.empleados_envolvedoras ADD COLUMN IF NOT EXISTS codigo text;
ALTER TABLE public.empleados_empacadores  ADD COLUMN IF NOT EXISTS codigo text;

-- 2) Iniciales configurables por rol (solo el admin las cambia desde /empleados).
CREATE TABLE IF NOT EXISTS public.config_codigos (
    rol     text PRIMARY KEY,
    inicial text NOT NULL CHECK (inicial ~ '^[A-Z]{1,3}$')
);
INSERT INTO public.config_codigos (rol, inicial) VALUES
    ('fabriquin','F'), ('anillador','A'), ('envolvedora','E'), ('empacador','P')
ON CONFLICT (rol) DO NOTHING;

-- 3) Códigos para los trabajadores que ya existen (consecutivo por orden de creación).
UPDATE public.empleados_anilladores t SET codigo = 'A' || lpad(n.rn::text, 2, '0')
FROM (SELECT id, row_number() OVER (ORDER BY created_at, nombre) rn FROM public.empleados_anilladores) n
WHERE t.id = n.id AND t.codigo IS NULL;

UPDATE public.empleados_envolvedoras t SET codigo = 'E' || lpad(n.rn::text, 2, '0')
FROM (SELECT id, row_number() OVER (ORDER BY created_at, nombre) rn FROM public.empleados_envolvedoras) n
WHERE t.id = n.id AND t.codigo IS NULL;

UPDATE public.empleados_empacadores t SET codigo = 'P' || lpad(n.rn::text, 2, '0')
FROM (SELECT id, row_number() OVER (ORDER BY created_at, nombre) rn FROM public.empleados_empacadores) n
WHERE t.id = n.id AND t.codigo IS NULL;

-- 4) Envolvedoras: recepcion_envolvedoras.empleado_id debe aceptar el UUID de empleados_envolvedoras
--    (era bigint; por eso fallaba el insert al asignar la semana). Las hojas viejas conservan su valor como texto.
ALTER TABLE public.recepcion_envolvedoras
    ALTER COLUMN empleado_id TYPE text USING empleado_id::text;

-- 5) RLS: con la clave anon, config_codigos quedaba bloqueada (error 42501 al guardar las iniciales).
--    Misma política abierta que usa el resto de tablas del taller.
ALTER TABLE public.config_codigos ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS config_codigos_acceso ON public.config_codigos;
CREATE POLICY config_codigos_acceso ON public.config_codigos FOR ALL USING (true) WITH CHECK (true);
-- Si el INSERT del paso 2 no dejó filas por culpa de RLS, vuelve a insertarlas:
INSERT INTO public.config_codigos (rol, inicial) VALUES
    ('fabriquin','F'), ('anillador','A'), ('envolvedora','E'), ('empacador','P')
ON CONFLICT (rol) DO NOTHING;
