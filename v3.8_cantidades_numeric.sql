-- v3.8: inventario.cantidad y movimientos.cantidad pasan de real (float4) a numeric.
-- Ejecutar UNA vez en el SQL Editor de Supabase. Es idempotente (se puede repetir sin daño).
--
-- Por qué: real solo guarda enteros exactos hasta 16.777.216 y la API lo devuelve con
-- 6 cifras significativas. Con existencias grandes, sumar o restar pocas unidades no
-- tiene efecto (785.068.000 + 100 se vuelve a leer como 785.068.000).
--
-- numeric(14,3): hasta 99.999.999.999 con 3 decimales (gramos cuando la unidad es kg).
-- Los 3 decimales evitan que restas de JavaScript guarden cosas como 18724.799999999996.
--
-- La aplicación funciona igual antes y después: supabase-js devuelve numeric como número.
-- Esta migración NO corrige existencias: solo cambia el tipo de las columnas.

DO $$
DECLARE
    v_tabla text;
BEGIN
    -- Con 1, un real se escribe con los dígitos justos para identificarlo (18725.1 y no 18725.0996)
    PERFORM set_config('extra_float_digits', '1', true);

    FOREACH v_tabla IN ARRAY ARRAY['inventario', 'movimientos'] LOOP
        IF EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = v_tabla
              AND column_name = 'cantidad' AND data_type = 'real'
        ) THEN
            -- Enteros: el valor exacto guardado. Decimales: los dígitos justos, sin ruido binario.
            EXECUTE format(
                'ALTER TABLE public.%I ALTER COLUMN cantidad TYPE numeric(14,3) USING (
                    CASE WHEN cantidad = trunc(cantidad::float8) THEN cantidad::float8::numeric
                         ELSE cantidad::text::numeric END)',
                v_tabla);
        END IF;
    END LOOP;
END $$;

-- Para que la API de Supabase vea el tipo nuevo de inmediato
NOTIFY pgrst, 'reload schema';

-- Comprobación: las dos filas deben decir numeric, 14, 3
SELECT table_name, data_type, numeric_precision, numeric_scale
FROM information_schema.columns
WHERE table_schema = 'public' AND column_name = 'cantidad'
  AND table_name IN ('inventario', 'movimientos');
