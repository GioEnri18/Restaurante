-- Fase 5: Configuración de recargo para pedidos a domicilio (tipoEntrega = 'DELIVERY') por sucursal
-- y snapshot opcional de precio base + recargo unitario en `pedido_domicilio_detalles`.
-- Compatible con `pos_app_rol` (privilegios mínimos, sin tocar triggers de `auditoria_logs`).

CREATE TABLE IF NOT EXISTS "recargos_domicilio" (
  "id" SERIAL NOT NULL,
  "sucursal_id" INTEGER NOT NULL,
  "activo" BOOLEAN NOT NULL DEFAULT false,
  "tipo" VARCHAR(20) NOT NULL DEFAULT 'PORCENTAJE',
  "valor" NUMERIC(8,2) NOT NULL DEFAULT 0,
  "redondeo_a" NUMERIC(4,2) NOT NULL DEFAULT 0,
  "aplica_a_menus_especiales" BOOLEAN NOT NULL DEFAULT true,
  "updated_by_id" INTEGER,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "recargos_domicilio_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "recargos_domicilio_sucursal_id_key" UNIQUE ("sucursal_id"),
  CONSTRAINT "recargos_domicilio_sucursal_id_fkey"
    FOREIGN KEY ("sucursal_id") REFERENCES "sucursales"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "recargos_domicilio_updated_by_id_fkey"
    FOREIGN KEY ("updated_by_id") REFERENCES "usuarios"("id")
    ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "chk_recargos_domicilio_tipo"
    CHECK ("tipo" IN ('PORCENTAJE', 'MONTO_FIJO')),
  CONSTRAINT "chk_recargos_domicilio_valor"
    CHECK ("valor" >= 0 AND (("tipo" = 'PORCENTAJE' AND "valor" <= 100) OR "tipo" = 'MONTO_FIJO')),
  CONSTRAINT "chk_recargos_domicilio_redondeo"
    CHECK ("redondeo_a" IN (0, 0.25, 0.50, 1.00))
);

-- Sembrar configuración inactiva por defecto para todas las sucursales existentes
INSERT INTO "recargos_domicilio" ("sucursal_id", "activo", "tipo", "valor", "redondeo_a", "aplica_a_menus_especiales")
SELECT "id", false, 'PORCENTAJE', 0, 0, true
FROM "sucursales"
ON CONFLICT ("sucursal_id") DO NOTHING;

-- Columnas opcionales (nullable) en detalle de pedido para auditoría y reporte analítico del recargo
ALTER TABLE "pedido_domicilio_detalles"
  ADD COLUMN IF NOT EXISTS "precio_base_unitario" DECIMAL(10,2),
  ADD COLUMN IF NOT EXISTS "recargo_unitario" DECIMAL(10,2);

-- Privilegios mínimos para pos_app_rol únicamente sobre recargos_domicilio (sin DELETE)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pos_app_rol')
     AND pg_has_role(current_user, 'pos_app_rol', 'USAGE') THEN
    GRANT SELECT, INSERT, UPDATE ON "recargos_domicilio" TO pos_app_rol;
    REVOKE DELETE ON "recargos_domicilio" FROM pos_app_rol;
    GRANT USAGE, SELECT ON SEQUENCE "recargos_domicilio_id_seq" TO pos_app_rol;
  END IF;
EXCEPTION
  WHEN insufficient_privilege THEN
    RAISE NOTICE 'Privilegios insuficientes para ajustar grants de pos_app_rol en recargos_domicilio (entorno gestionado).';
END $$;
