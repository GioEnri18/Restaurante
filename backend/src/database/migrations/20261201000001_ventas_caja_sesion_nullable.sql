-- Fase 1 (Fallas 1 y 2): permite que las ventas PENDIENTE_COBRO (y ANULADA si nunca fueron cobradas)
-- existan sin sesión de caja abierta. Toda venta COMPLETADA sigue exigiendo caja_sesion_id NOT NULL.
ALTER TABLE "ventas"
  ALTER COLUMN "caja_sesion_id" DROP NOT NULL;

ALTER TABLE "ventas"
  ADD CONSTRAINT "chk_ventas_caja_sesion_estado"
  CHECK ("caja_sesion_id" IS NOT NULL OR "estado" IN ('PENDIENTE_COBRO', 'ANULADA'))
  NOT VALID;

ALTER TABLE "ventas"
  VALIDATE CONSTRAINT "chk_ventas_caja_sesion_estado";
