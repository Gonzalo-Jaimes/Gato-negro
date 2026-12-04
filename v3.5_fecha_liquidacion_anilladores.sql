-- v3.5: fecha real de liquidación en las hojas de anilladores (para reimprimir el comprobante con su fecha).
-- Ejecutar UNA vez en el SQL Editor de Supabase. Es idempotente.
ALTER TABLE public.recepcion_diaria_anilladores ADD COLUMN IF NOT EXISTS fecha_liquidacion timestamptz;
