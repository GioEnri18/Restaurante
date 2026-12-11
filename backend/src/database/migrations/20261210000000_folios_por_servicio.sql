CREATE TABLE correlativos_servicio (
    sucursal_id INTEGER NOT NULL REFERENCES sucursales(id),
    serie VARCHAR(10) NOT NULL CHECK (serie IN ('DOM', 'LLV', 'SAL')),
    ultimo INTEGER NOT NULL CHECK (ultimo >= 0),
    PRIMARY KEY (sucursal_id, serie)
);

INSERT INTO correlativos_servicio (sucursal_id, serie, ultimo)
SELECT sucursal_id, serie, MAX(numero)
FROM (
    SELECT sucursal_id, split_part(numero_pedido, '-', 1) AS serie,
           split_part(numero_pedido, '-', 2)::integer AS numero
    FROM pedidos_domicilio
    WHERE numero_pedido ~ '^(DOM|LLV)-[0-9]+$'
    UNION ALL
    SELECT sucursal_id, serie, numero FROM facturas WHERE serie IN ('DOM', 'LLV', 'SAL')
) historicos
GROUP BY sucursal_id, serie;

ALTER TABLE facturas ADD COLUMN numero_copia_caja VARCHAR(30);

CREATE UNIQUE INDEX facturas_numero_copia_caja_uq
    ON facturas(sucursal_id, numero_copia_caja) WHERE numero_copia_caja IS NOT NULL;
CREATE UNIQUE INDEX comandas_numero_modalidad_uq
    ON comandas(sucursal_id, numero_comanda) WHERE numero_comanda LIKE '%-COC';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pos_app_rol') THEN
    GRANT SELECT, INSERT, UPDATE ON correlativos_servicio TO pos_app_rol;
  END IF;
END $$;
