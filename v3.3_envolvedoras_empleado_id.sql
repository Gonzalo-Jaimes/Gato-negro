-- v3.3: recepcion_envolvedoras.empleado_id debe aceptar el id de empleados_envolvedoras (UUID).
-- Hasta ahora la columna era bigint (ids antiguos como 27 y 8), por eso al asignar la semana
-- el insert fallaba y la hoja nunca aparecía en "Recibir producción".
-- Ejecutar una vez en el SQL Editor de Supabase. Las hojas antiguas conservan su valor como texto.
ALTER TABLE public.recepcion_envolvedoras
    ALTER COLUMN empleado_id TYPE text USING empleado_id::text;
