ALTER TABLE pedidos_domicilio
  ADD COLUMN requiere_confirmacion_motorista boolean NOT NULL DEFAULT false,
  ADD COLUMN confirmado_motorista_en timestamp(3);

UPDATE pedidos_domicilio p
SET requiere_confirmacion_motorista = true
FROM usuarios u JOIN roles r ON r.id = u.rol_id
WHERE p.repartidor_id = u.id AND r.codigo = 'MOTORISTA'
  AND p.tipo_entrega = 'DELIVERY' AND p.modalidad_pago = 'CONTRA_ENTREGA' AND p.venta_id IS NULL;

CREATE INDEX idx_pedidos_disponibles_motorista
  ON pedidos_domicilio (sucursal_id, updated_at DESC, id DESC)
  WHERE tipo_entrega = 'DELIVERY' AND estado = 'LISTO' AND repartidor_id IS NULL;
