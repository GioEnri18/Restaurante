-- Verificaciones de integridad tras la carga concurrente (cada fila debe decir OK). Revisa la última caja.
-- Las filas "menú BX" e "Inventario nuevo (INV-)" dependen de los datos que crea postman/carga/preparar.js.
WITH
v AS (SELECT count(*) total, count(*) FILTER (WHERE estado='COMPLETADA') completadas,
             count(*) FILTER (WHERE estado='ANULADA') anuladas FROM ventas),
f AS (SELECT count(*) total FROM facturas),
-- Desde 20261210000000_folios_por_servicio cada serie (SAL/LLV/DOM…) tiene su propio correlativo.
-- Las facturas DOM reutilizan el número del pedido, así que los pedidos sin factura dejan huecos por diseño.
series AS (SELECT serie, count(*) total, count(DISTINCT numero) distintos, min(numero) mn, max(numero) mx
           FROM facturas GROUP BY serie),
caja AS (
  SELECT cs.id,
         cs.total_ventas_efectivo AS acumulado,
         (SELECT COALESCE(sum(monto),0) FROM caja_movimientos m
           WHERE m.caja_sesion_id = cs.id AND m.tipo='INGRESO_VENTA' AND m.metodo_pago='EFECTIVO') AS por_movimientos,
         (SELECT COALESCE(sum(total),0) FROM ventas x WHERE x.caja_sesion_id = cs.id AND x.metodo_pago='EFECTIVO' AND x.estado <> 'PENDIENTE_COBRO') AS por_ventas,
         cs.total_egresos AS egresos,
         (SELECT COALESCE(sum(monto),0) FROM caja_movimientos m
           WHERE m.caja_sesion_id = cs.id AND m.tipo IN ('EGRESO_ANULACION','EGRESO_MANUAL')) AS egresos_mov
  FROM caja_sesiones cs WHERE cs.id = (SELECT max(id) FROM caja_sesiones)
),
kardex AS (
  SELECT i.id, i.stock_actual_oz,
         (SELECT m.stock_nuevo_oz FROM inventario_movimientos m WHERE m.ingrediente_id = i.id ORDER BY m.id DESC LIMIT 1) AS ultimo
  FROM ingredientes i
)
SELECT 'Ventas = facturas, y cada venta tiene su comanda' AS verificacion,
       -- Las comandas de pedidos en NUEVO aún no tienen venta: solo se cuentan las ligadas a una venta
       CASE WHEN v.total = f.total AND f.total = (SELECT count(DISTINCT venta_id) FROM comandas WHERE venta_id IS NOT NULL)
            THEN 'OK' ELSE 'FALLA' END AS resultado,
       format('ventas %s (completadas %s, anuladas %s) | facturas %s | comandas con venta %s', v.total, v.completadas, v.anuladas, f.total,
         (SELECT count(DISTINCT venta_id) FROM comandas WHERE venta_id IS NOT NULL)) AS detalle
FROM v, f
UNION ALL
SELECT 'Correlativos por serie sin duplicados (y sin huecos salvo DOM)',
       CASE WHEN COALESCE(bool_and(distintos = total AND (serie = 'DOM' OR mx - mn + 1 = total)), true) THEN 'OK' ELSE 'FALLA' END,
       COALESCE(string_agg(format('%s: %s–%s (%s)', serie, mn, mx, total), ' | ' ORDER BY serie), 'sin facturas') FROM series
UNION ALL
SELECT 'Claves de idempotencia únicas',
       CASE WHEN count(*) = count(DISTINCT idempotency_key) THEN 'OK' ELSE 'FALLA' END,
       format('%s claves', count(*)) FROM ventas WHERE idempotency_key IS NOT NULL
UNION ALL
SELECT 'Caja: acumulado de efectivo = movimientos = ventas',
       CASE WHEN acumulado = por_movimientos AND por_movimientos = por_ventas THEN 'OK' ELSE 'FALLA' END,
       format('acumulado Q%s | movimientos Q%s | ventas Q%s', acumulado, por_movimientos, por_ventas) FROM caja
UNION ALL
SELECT 'Caja: egresos acumulados = movimientos de egreso',
       CASE WHEN egresos = egresos_mov THEN 'OK' ELSE 'FALLA' END,
       format('acumulado Q%s | movimientos Q%s', egresos, egresos_mov) FROM caja
UNION ALL
SELECT 'Cada factura anulada tiene el egreso correcto (1 si cobrada, 0 si pendiente sin caja)',
       CASE WHEN bool_and((cobrada AND n = 1) OR (NOT cobrada AND n = 0)) THEN 'OK' ELSE 'FALLA' END,
       format('%s anuladas', count(*))
FROM (SELECT fa.id,
             (v.caja_sesion_id IS NOT NULL) AS cobrada,
             (SELECT count(*) FROM caja_movimientos m WHERE m.venta_id = fa.venta_id AND m.tipo='EGRESO_ANULACION') n
      FROM facturas fa JOIN ventas v ON v.id = fa.venta_id WHERE fa.estado = 'ANULADA') x
UNION ALL
SELECT 'Stock negativo solo con evento STOCK_NEGATIVO_GENERADO (INVENTARIO_PERMITIR_STOCK_NEGATIVO)',
       CASE WHEN count(*) FILTER (WHERE i.stock_actual_oz < 0 AND NOT EXISTS (
              SELECT 1 FROM auditoria_logs a WHERE a.accion = 'STOCK_NEGATIVO_GENERADO'
                AND a.entidad = 'Ingrediente' AND a.entidad_id = i.id::text)) = 0 THEN 'OK' ELSE 'FALLA' END,
       format('%s en negativo, mínimo %s oz', count(*) FILTER (WHERE i.stock_actual_oz < 0), min(i.stock_actual_oz))
FROM ingredientes i
UNION ALL
SELECT 'Kardex: stock actual = saldo del último movimiento',
       CASE WHEN bool_and(ultimo IS NULL OR stock_actual_oz = ultimo) THEN 'OK' ELSE 'FALLA' END,
       format('%s ingredientes revisados', count(*)) FROM kardex
UNION ALL
SELECT 'Auditoría: una entrada por venta y por anulación',
       CASE WHEN (SELECT count(*) FROM auditoria_logs WHERE accion='VENTA_CONFIRMADA') = (SELECT total FROM v)
             AND (SELECT count(*) FROM auditoria_logs WHERE accion='ANULACION_FACTURA') = (SELECT anuladas FROM v)
            THEN 'OK' ELSE 'FALLA' END,
       format('VENTA_CONFIRMADA %s | ANULACION_FACTURA %s | MERMA %s',
         (SELECT count(*) FROM auditoria_logs WHERE accion='VENTA_CONFIRMADA'),
         (SELECT count(*) FROM auditoria_logs WHERE accion='ANULACION_FACTURA'),
         (SELECT count(*) FROM auditoria_logs WHERE accion='REGISTRO_MERMA'))
UNION ALL
SELECT 'Ventas del menú BX registradas',
       CASE WHEN count(*) > 0 THEN 'OK' ELSE 'FALLA' END,
       format('%s líneas de venta de platillos BX', count(*))
FROM venta_detalles d JOIN platillos p ON p.id = d.platillo_id WHERE p.sku LIKE 'BX-%'
UNION ALL
SELECT 'Inventario nuevo con código único',
       CASE WHEN count(*) = 4 AND count(DISTINCT codigo) = 4 THEN 'OK' ELSE 'FALLA' END,
       string_agg(codigo || ' ' || nombre, ', ' ORDER BY codigo)
FROM ingredientes WHERE codigo LIKE 'INV-%'
UNION ALL
SELECT 'Caja: la última sesión cerrada cuadra (diferencia 0) y registra quién cerró',
       -- El supervisor de apertura/cierre se retiró en 3b839b4; el cierre exige cuadre exacto (caja.service.js)
       CASE WHEN cs.id IS NULL OR (cs.diferencia = 0 AND cs.usuario_cierre_id IS NOT NULL) THEN 'OK' ELSE 'FALLA' END,
       format('sesión %s | abrió %s | cerró %s | diferencia Q%s', cs.id,
         (SELECT username FROM usuarios WHERE id = cs.usuario_apertura_id),
         (SELECT username FROM usuarios WHERE id = cs.usuario_cierre_id), cs.diferencia)
FROM (SELECT 1) uno
LEFT JOIN caja_sesiones cs ON cs.id = (SELECT max(id) FROM caja_sesiones WHERE estado = 'CERRADA')
UNION ALL
SELECT 'Ninguna venta COMPLETADA sin fecha de cobro (cobrado_en)',
       CASE WHEN count(*) FILTER (WHERE estado = 'COMPLETADA' AND cobrado_en IS NULL) = 0 THEN 'OK' ELSE 'FALLA' END,
       format('%s ventas COMPLETADA sin cobrado_en', count(*) FILTER (WHERE estado = 'COMPLETADA' AND cobrado_en IS NULL))
FROM ventas
UNION ALL
SELECT 'Ninguna venta PENDIENTE_COBRO con movimiento INGRESO_VENTA en caja',
       CASE WHEN count(*) = 0 THEN 'OK' ELSE 'FALLA' END,
       format('%s movimientos INGRESO_VENTA indebidos en PENDIENTE_COBRO', count(*))
FROM ventas ve
JOIN caja_movimientos m ON m.venta_id = ve.id AND m.tipo = 'INGRESO_VENTA'
WHERE ve.estado = 'PENDIENTE_COBRO'
UNION ALL
SELECT 'Ninguna venta cobrada sin caja_sesion_id',
       CASE WHEN count(*) FILTER (WHERE estado NOT IN ('PENDIENTE_COBRO', 'ANULADA') AND caja_sesion_id IS NULL) = 0 THEN 'OK' ELSE 'FALLA' END,
       format('%s ventas sin caja_sesion_id fuera de PENDIENTE_COBRO/ANULADA',
         count(*) FILTER (WHERE estado NOT IN ('PENDIENTE_COBRO', 'ANULADA') AND caja_sesion_id IS NULL))
FROM ventas;
