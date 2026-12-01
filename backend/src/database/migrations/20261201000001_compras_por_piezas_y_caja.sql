ALTER TABLE ingredientes ADD COLUMN oz_por_unidad numeric(16,8) CHECK (oz_por_unidad > 0);
ALTER TABLE compra_detalles ADD COLUMN cantidad_unidades integer CHECK (cantidad_unidades > 0);
ALTER TABLE receta_ingredientes ADD COLUMN cantidad_unidades integer CHECK (cantidad_unidades > 0);

INSERT INTO rol_permisos (rol_id, permiso_id)
SELECT r.id, p.id FROM roles r CROSS JOIN permisos p
WHERE r.codigo = 'CAJERO' AND p.codigo = 'inventario:comprar'
ON CONFLICT DO NOTHING;
