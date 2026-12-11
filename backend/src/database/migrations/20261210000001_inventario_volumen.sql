ALTER TYPE "UnidadMedida" ADD VALUE IF NOT EXISTS 'ml';
ALTER TYPE "UnidadMedida" ADD VALUE IF NOT EXISTS 'l';

-- Guardar la unidad de compra para reproducir el documento tal como se registró.
ALTER TABLE compra_detalles
    ADD COLUMN unidad_compra VARCHAR(2) CHECK (unidad_compra IN ('lb', 'oz', 'l', 'ml')),
    ADD COLUMN cantidad_compra NUMERIC(10,4),
    ADD COLUMN precio_unitario_compra NUMERIC(10,2);
