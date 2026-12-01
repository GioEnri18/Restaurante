const { QueryTypes } = require('sequelize');
const { sequelize } = require('../config/database');
const { env } = require('../config/env');
const { BadRequestError, NotFoundError } = require('../shared/errors/AppError');
const { nowInTimezone, toDateTimeInZone } = require('../shared/utils/dates');
const { round2, round4 } = require('../shared/utils/tax');

async function resumenIngrediente(sucursalId, ingredienteId, { fechaDesde, fechaHasta }) {
  const hoy = nowInTimezone().startOf('day');
  const desde = fechaDesde ? toDateTimeInZone(fechaDesde).startOf('day') : hoy.startOf('week');
  const hasta = fechaHasta ? toDateTimeInZone(fechaHasta).startOf('day') : hoy;
  if (hasta < desde || hasta.diff(desde, 'days').days > 90) {
    throw new BadRequestError('Selecciona un rango válido de hasta 91 días.');
  }

  // Los movimientos guardan los costos históricos. Las compras y mermas usan
  // sus importes registrados, sin recalcularlos con el costo promedio actual.
  const filas = await sequelize.query(`
    WITH ingrediente AS (
      SELECT id, codigo, nombre, stock_actual_oz, costo_promedio_oz
      FROM ingredientes WHERE id = :ingredienteId AND sucursal_id = :sucursalId
    ), dias AS (
      SELECT generate_series(CAST(:inicio AS date)::timestamp, CAST(:fin AS date)::timestamp, INTERVAL '1 day')::date AS dia
    ), movimientos AS (
      SELECT m.tipo, m.cantidad_oz, m.stock_anterior_oz, m.stock_nuevo_oz,
        m.costo_unitario_oz, m.referencia_tipo, m.referencia_id,
        ((m.created_at AT TIME ZONE 'UTC') AT TIME ZONE :zona)::date AS dia
      FROM inventario_movimientos m JOIN ingrediente i ON i.id = m.ingrediente_id
      WHERE m.sucursal_id = :sucursalId AND m.created_at >= :desde AND m.created_at < :finExclusivo
    ), kardex AS (
      SELECT dia,
        SUM(stock_nuevo_oz - stock_anterior_oz) AS variacion,
        SUM(-cantidad_oz) FILTER (WHERE tipo = 'SALIDA_VENTA') AS consumo,
        SUM(-cantidad_oz * costo_unitario_oz) FILTER (WHERE tipo = 'SALIDA_VENTA') AS costo_consumo,
        SUM(cantidad_oz) FILTER (WHERE tipo = 'AJUSTE_MANUAL') AS ajustes,
        SUM(cantidad_oz) FILTER (WHERE tipo = 'REVERSION_ANULACION') AS reintegros,
        SUM(cantidad_oz * costo_unitario_oz) FILTER (WHERE tipo = 'REVERSION_ANULACION') AS costo_reintegros
      FROM movimientos GROUP BY dia
    ), compras_dia AS (
      SELECT ((c.fecha_compra AT TIME ZONE 'UTC') AT TIME ZONE :zona)::date AS dia,
        SUM(cd.cantidad_oz) AS cantidad, SUM(cd.subtotal) AS costo
      FROM compra_detalles cd JOIN ingrediente i ON i.id = cd.ingrediente_id
      JOIN compras c ON c.id = cd.compra_id AND c.sucursal_id = :sucursalId
      WHERE c.fecha_compra >= :desde AND c.fecha_compra < :finExclusivo
      GROUP BY 1
    ), mermas_dia AS (
      SELECT ((m.fecha AT TIME ZONE 'UTC') AT TIME ZONE :zona)::date AS dia,
        SUM(m.cantidad_oz) AS cantidad, SUM(m.costo_estimado) AS costo
      FROM mermas m JOIN ingrediente i ON i.id = m.ingrediente_id
      WHERE m.sucursal_id = :sucursalId AND m.fecha >= :desde AND m.fecha < :finExclusivo
      GROUP BY 1
    ), consumo_por_venta AS (
      SELECT referencia_id AS venta_id, MIN(dia) AS dia, SUM(-cantidad_oz * costo_unitario_oz) AS costo
      FROM movimientos
      WHERE tipo = 'SALIDA_VENTA' AND referencia_tipo = 'VENTA' AND referencia_id IS NOT NULL
      GROUP BY referencia_id
    ), ventas_vinculadas AS (
      SELECT c.dia, c.costo, v.estado,
        GREATEST(0, ROUND((v.total - v.costo_envio) * v.subtotal_sin_iva / NULLIF(v.total, 0), 2)) AS venta_neta,
        CASE WHEN c.costo > 0 AND v.costo_total_receta > 0 AND NOT EXISTS (
          SELECT 1 FROM venta_detalles d
          WHERE d.venta_id = v.id AND (d.costo_pendiente OR d.consumo_pendiente)
        ) THEN LEAST(1, c.costo / v.costo_total_receta) END AS proporcion
      FROM consumo_por_venta c JOIN ventas v ON v.id = c.venta_id AND v.sucursal_id = :sucursalId
    ), ventas_dia AS (
      SELECT dia,
        COUNT(*) FILTER (WHERE estado = 'COMPLETADA') AS cantidad,
        COUNT(*) FILTER (WHERE estado = 'PENDIENTE_COBRO') AS pendientes,
        COUNT(*) FILTER (WHERE estado = 'COMPLETADA' AND proporcion IS NULL) AS sin_estimacion,
        SUM(venta_neta) FILTER (WHERE estado = 'COMPLETADA') AS ventas,
        SUM(venta_neta * proporcion) FILTER (WHERE estado = 'COMPLETADA') AS atribuido,
        SUM(costo) FILTER (WHERE estado = 'COMPLETADA') AS costo_vendido
      FROM ventas_vinculadas GROUP BY dia
    ), stock_apertura AS (
      SELECT COALESCE(
        (SELECT m.stock_nuevo_oz FROM inventario_movimientos m
         WHERE m.ingrediente_id = i.id AND m.sucursal_id = :sucursalId AND m.created_at < :desde
         ORDER BY m.created_at DESC, m.id DESC LIMIT 1),
        (SELECT m.stock_anterior_oz FROM inventario_movimientos m
         WHERE m.ingrediente_id = i.id AND m.sucursal_id = :sucursalId AND m.created_at >= :desde
         ORDER BY m.created_at ASC, m.id ASC LIMIT 1)
      ) AS inicial FROM ingrediente i
    )
    SELECT i.id, i.codigo, i.nombre, i.stock_actual_oz AS "stockActualOz", i.costo_promedio_oz AS "costoPromedioOz",
      d.dia::text AS fecha, a.inicial AS "stockInicialOz",
      a.inicial + COALESCE(SUM(k.variacion) OVER (ORDER BY d.dia), 0) AS "stockCierreOz",
      c.cantidad AS "comprasOz", c.costo AS "costoCompras", k.consumo AS "consumoOz", k.costo_consumo AS "costoConsumo",
      m.cantidad AS "mermaOz", m.costo AS "costoMerma", k.ajustes AS "ajustesOz",
      k.reintegros AS "reintegrosOz", k.costo_reintegros AS "costoReintegros",
      v.cantidad AS "ventasCantidad", v.ventas AS "ventasVinculadas", v.atribuido AS "ingresoEstimado",
      v.costo_vendido AS "costoVendido", v.pendientes AS "ventasPendientes", v.sin_estimacion AS "ventasSinEstimacion"
    FROM ingrediente i CROSS JOIN dias d CROSS JOIN stock_apertura a
    LEFT JOIN kardex k USING (dia) LEFT JOIN compras_dia c USING (dia)
    LEFT JOIN mermas_dia m USING (dia) LEFT JOIN ventas_dia v USING (dia)
    ORDER BY d.dia
  `, {
    type: QueryTypes.SELECT,
    replacements: {
      sucursalId, ingredienteId, zona: env.DEFAULT_TIMEZONE,
      inicio: desde.toISODate(), fin: hasta.toISODate(),
      desde: desde.toJSDate(), finExclusivo: hasta.plus({ days: 1 }).toJSDate(),
    },
  });
  if (filas.length === 0) throw new NotFoundError('Ingrediente no encontrado');

  const cantidades = ['comprasOz', 'consumoOz', 'mermaOz', 'ajustesOz', 'reintegrosOz'];
  const montos = ['costoCompras', 'costoConsumo', 'costoMerma', 'costoReintegros', 'ventasVinculadas', 'ingresoEstimado', 'costoVendido'];
  const conteos = ['ventasCantidad', 'ventasPendientes', 'ventasSinEstimacion'];
  const campos = [...cantidades, ...montos, ...conteos];
  const redondear = (campo, valor) => montos.includes(campo) ? round2(valor) : round4(valor);
  const formatear = (f) => Object.fromEntries(campos.map((campo) => [campo, redondear(campo, Number(f[campo] ?? 0))]));
  const dias = filas.map((fila) => ({
    ...formatear(fila),
    fecha: fila.fecha,
    stockCierreOz: fila.stockCierreOz === null ? null : Number(fila.stockCierreOz),
  }));
  const totales = formatear(Object.fromEntries(campos.map((campo) => [
    campo, dias.reduce((suma, dia) => suma + dia[campo], 0),
  ])));
  const resultado = (f) => (f.ventasSinEstimacion || f.ventasPendientes)
    ? null : round2(f.ingresoEstimado - f.costoVendido - f.costoMerma);
  const primera = filas[0];
  return {
    ingrediente: {
      id: primera.id, codigo: primera.codigo, nombre: primera.nombre,
      stockActualOz: Number(primera.stockActualOz), costoPromedioOz: Number(primera.costoPromedioOz),
    },
    totales: {
      ...totales,
      stockInicialOz: primera.stockInicialOz === null ? null : Number(primera.stockInicialOz),
      stockCierreOz: dias.at(-1).stockCierreOz,
      resultadoEstimado: resultado(totales),
    },
    dias: dias.map((dia) => ({ ...dia, resultadoEstimado: resultado(dia) })),
  };
}

module.exports = { resumenIngrediente };
