-- Fase 2 (Falla 7): Separar la fecha y usuario de cobro real respecto a la emisión/creación de la venta.
-- Permite que una venta CONTRA_ENTREGA facturada un día (PENDIENTE_COBRO) y liquidada en otro día
-- se reporte en la fecha de cobro real y conserve intacto al usuario creador (`usuario_id`).

ALTER TABLE "ventas"
  ADD COLUMN IF NOT EXISTS "cobrado_en" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "cobrado_por_id" INTEGER;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ventas_cobrado_por_id_fkey'
  ) THEN
    ALTER TABLE "ventas"
      ADD CONSTRAINT "ventas_cobrado_por_id_fkey"
      FOREIGN KEY ("cobrado_por_id") REFERENCES "usuarios"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- Backfill exclusivo para ventas históricas ya COMPLETADAS (las PENDIENTE_COBRO y ANULADA sin cobro permanecen NULL)
UPDATE "ventas"
SET "cobrado_en" = "created_at",
    "cobrado_por_id" = "usuario_id"
WHERE "estado" = 'COMPLETADA'
  AND "cobrado_en" IS NULL;

-- Índice compuesto para reportes por rango de fecha de cobro (alineado con COALESCE(cobrado_en, created_at))
CREATE INDEX IF NOT EXISTS "idx_ventas_sucursal_estado_cobrado_en"
  ON "ventas" ("sucursal_id", "estado", COALESCE("cobrado_en", "created_at"));
