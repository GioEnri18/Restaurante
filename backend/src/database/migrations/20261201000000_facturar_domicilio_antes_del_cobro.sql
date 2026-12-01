ALTER TYPE "EstadoVenta" ADD VALUE IF NOT EXISTS 'PENDIENTE_COBRO';

DROP INDEX IF EXISTS idx_pedidos_domicilio_pendientes_liquidar;
CREATE INDEX idx_pedidos_domicilio_pendientes_liquidar
  ON pedidos_domicilio (sucursal_id, entregado_en DESC)
  WHERE modalidad_pago = 'CONTRA_ENTREGA' AND estado = 'ENTREGADO' AND liquidado_en IS NULL;
