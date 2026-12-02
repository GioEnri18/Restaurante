ALTER TABLE "pedidos_domicilio"
  ADD COLUMN IF NOT EXISTS "cliente_telefono_referencia_snapshot" VARCHAR(25);
