const { QueryTypes } = require('sequelize');
const { sequelize } = require('../config/database');
const { env } = require('../config/env');
const { BadRequestError, NotFoundError } = require('../shared/errors/AppError');
const { nowInTimezone, toDateTimeInZone } = require('../shared/utils/dates');
const { round2, round4 } = require('../shared/utils/tax');
const { patronContiene } = require('../shared/utils/busqueda');
const { buildPaginationMeta, parsePagination } = require('../shared/utils/pagination');

function rangoBalance({ fechaDesde, fechaHasta }) {
  const hoy = nowInTimezone().startOf('day');
  const desde = fechaDesde ? toDateTimeInZone(fechaDesde).startOf('day') : hoy.startOf('week');
  const hasta = fechaHasta ? toDateTimeInZone(fechaHasta).startOf('day') : hoy;
  if (hasta < desde || hasta.diff(desde, 'days').days > 90) {
    throw new BadRequestError('Selecciona un rango válido de hasta 91 días.');
  }
  const aUtcTimestamp = (dt) => dt.toUTC().toFormat('yyyy-MM-dd HH:mm:ss.SSS');
  return { desde, hasta, aUtcTimestamp };
}

async function resumenIngrediente(sucursalId, ingredienteId, filtros) {
  const { desde, hasta, aUtcTimestamp } = rangoBalance(filtros);
  // Los movimientos guardan los costos históricos. Las compras y mermas usan
  // sus importes registrados, sin recalcularlos con el costo promedio actual.
  const filas = await sequelize.query(`
    WITH ingrediente AS (
      SELECT id, codigo, nombre, stock_actual_oz, costo_promedio_oz, oz_por_unidad, unidad_base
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
    SELECT i.id, i.codigo, i.nombre, i.unidad_base AS "unidadBase", i.stock_actual_oz AS "stockActualOz", i.costo_promedio_oz AS "costoPromedioOz",
      ROUND(i.stock_actual_oz / i.oz_por_unidad, 2) AS "piezasActualesEstimadas",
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
      desde: aUtcTimestamp(desde), finExclusivo: aUtcTimestamp(hasta.plus({ days: 1 })),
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
      id: primera.id, codigo: primera.codigo, nombre: primera.nombre, unidadBase: primera.unidadBase,
      stockActualOz: Number(primera.stockActualOz), costoPromedioOz: Number(primera.costoPromedioOz),
      piezasActualesEstimadas: primera.piezasActualesEstimadas === null ? null : Number(primera.piezasActualesEstimadas),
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

async function balanceIngredientes(sucursalId, filtros) {
  const { desde, hasta, aUtcTimestamp } = rangoBalance(filtros);
  const { page, limit, skip } = parsePagination(filtros.page, 15, 15);
  const [resultado] = await sequelize.query(`
    WITH filtrados AS (
      SELECT id, codigo, nombre, activo, stock_actual_oz, costo_promedio_oz, oz_por_unidad, unidad_base
      FROM ingredientes
      WHERE sucursal_id = :sucursalId AND (nombre ILIKE :busqueda OR codigo ILIKE :busqueda)
    ), pagina AS (
      SELECT * FROM filtrados ORDER BY activo DESC, nombre, id LIMIT :limit OFFSET :skip
    ), compras AS (
      SELECT d.ingrediente_id, SUM(d.cantidad_oz) AS peso, SUM(d.subtotal) AS total,
        (ARRAY_AGG(CASE WHEN i.unidad_base = 'ml' THEN ROUND(d.subtotal * 1000 / NULLIF(d.cantidad_oz, 0), 2) ELSE d.precio_por_lb END ORDER BY c.fecha_compra, d.id))[1] AS primer_precio,
        (ARRAY_AGG(CASE WHEN i.unidad_base = 'ml' THEN ROUND(d.subtotal * 1000 / NULLIF(d.cantidad_oz, 0), 2) ELSE d.precio_por_lb END ORDER BY c.fecha_compra DESC, d.id DESC))[1] AS ultimo_precio
      FROM compra_detalles d JOIN pagina i ON i.id = d.ingrediente_id
      JOIN compras c ON c.id = d.compra_id AND c.sucursal_id = :sucursalId
      WHERE c.fecha_compra >= :desde AND c.fecha_compra < :hasta
      GROUP BY d.ingrediente_id
    ), salidas AS (
      SELECT m.ingrediente_id,
        SUM(-m.cantidad_oz) FILTER (WHERE m.tipo = 'SALIDA_VENTA') AS vendido,
        SUM(-m.cantidad_oz * m.costo_unitario_oz) FILTER (WHERE m.tipo = 'SALIDA_VENTA') AS costo,
        SUM(m.cantidad_oz) FILTER (WHERE m.tipo = 'REVERSION_ANULACION') AS reintegro
      FROM inventario_movimientos m JOIN pagina i ON i.id = m.ingrediente_id
      WHERE m.sucursal_id = :sucursalId AND m.created_at >= :desde AND m.created_at < :hasta
        AND m.tipo IN ('SALIDA_VENTA', 'REVERSION_ANULACION')
      GROUP BY m.ingrediente_id
    ), merma AS (
      SELECT m.ingrediente_id, SUM(m.cantidad_oz) AS peso, SUM(m.costo_estimado) AS total
      FROM mermas m JOIN pagina i ON i.id = m.ingrediente_id
      WHERE m.sucursal_id = :sucursalId AND m.fecha >= :desde AND m.fecha < :hasta
      GROUP BY m.ingrediente_id
    ), balance AS (
      SELECT i.id, i.codigo, i.nombre, i.activo, i.unidad_base AS "unidadBase", i.stock_actual_oz AS "stockActualOz",
        ROUND(i.stock_actual_oz / i.oz_por_unidad, 2) AS "piezasActualesEstimadas",
        ROUND(i.costo_promedio_oz * CASE WHEN i.unidad_base = 'ml' THEN 1000 ELSE 16 END, 2) AS "costoActualLb",
        CASE WHEN i.stock_actual_oz >= 0 THEN ROUND(i.stock_actual_oz * i.costo_promedio_oz, 2) END AS "valorActual",
        COALESCE(cierre.stock_nuevo_oz, posterior.stock_anterior_oz,
          CASE WHEN :incluyeHoy THEN i.stock_actual_oz END) AS "stockCierreOz",
        COALESCE(c.peso, 0) AS "comprasOz", COALESCE(c.total, 0) AS "costoCompras",
        ROUND(c.total * CASE WHEN i.unidad_base = 'ml' THEN 1000 ELSE 16 END / NULLIF(c.peso, 0), 2) AS "costoMedioCompraLb",
        c.primer_precio AS "primerPrecioLb", c.ultimo_precio AS "ultimoPrecioLb",
        COALESCE(s.vendido, 0) AS "consumoOz", ROUND(COALESCE(s.costo, 0), 2) AS "costoConsumo",
        COALESCE(s.reintegro, 0) AS "reintegroOz",
        COALESCE(m.peso, 0) AS "mermaOz", COALESCE(m.total, 0) AS "costoMerma"
      FROM pagina i LEFT JOIN compras c ON c.ingrediente_id = i.id
      LEFT JOIN salidas s ON s.ingrediente_id = i.id LEFT JOIN merma m ON m.ingrediente_id = i.id
      LEFT JOIN LATERAL (
        SELECT stock_nuevo_oz FROM inventario_movimientos
        WHERE sucursal_id = :sucursalId AND ingrediente_id = i.id AND created_at < :hasta
        ORDER BY created_at DESC, id DESC LIMIT 1
      ) cierre ON TRUE
      LEFT JOIN LATERAL (
        SELECT stock_anterior_oz FROM inventario_movimientos
        WHERE sucursal_id = :sucursalId AND ingrediente_id = i.id AND created_at >= :hasta
        ORDER BY created_at, id LIMIT 1
      ) posterior ON cierre.stock_nuevo_oz IS NULL
    )
    SELECT COALESCE(json_agg(balance ORDER BY activo DESC, nombre, id), '[]'::json) AS items,
      (SELECT COUNT(*) FROM filtrados)::int AS total
    FROM balance`, {
    type: QueryTypes.SELECT,
    replacements: {
      sucursalId, limit, skip, busqueda: filtros.search ? patronContiene(filtros.search) : '%',
      desde: aUtcTimestamp(desde), hasta: aUtcTimestamp(hasta.plus({ days: 1 })),
      incluyeHoy: hasta.toISODate() === nowInTimezone().toISODate(),
    },
  });
  return { items: resultado.items, meta: buildPaginationMeta(resultado.total, page, limit) };
}

async function balanceExistencias(sucursalId, filtros) {
  const { page, limit, skip } = parsePagination(filtros.page, 15, 15);
  const [resultado] = await sequelize.query(`
    WITH filtrados AS (
      SELECT id, nombre, codigo, stock_actual_oz, stock_minimo_oz, oz_por_unidad, unidad_base
      FROM ingredientes
      WHERE sucursal_id = :sucursalId AND activo
        AND (nombre ILIKE :busqueda OR codigo ILIKE :busqueda)
    ), pagina AS (
      SELECT * FROM filtrados ORDER BY nombre, id LIMIT :limit OFFSET :skip
    ), balance AS (
      SELECT i.id, i.nombre, i.codigo, i.unidad_base AS "unidadBase", i.stock_actual_oz AS "stockActualOz",
        i.stock_minimo_oz AS "stockMinimoOz", i.oz_por_unidad AS "ozPorUnidad", i.stock_actual_oz + k.descontado AS "cantidadRegistradaOz",
        k.descontado AS "descontadoOz"
      FROM pagina i
      CROSS JOIN LATERAL (
        SELECT COALESCE(SUM(-m.cantidad_oz), 0) AS descontado
        FROM inventario_movimientos m
        WHERE m.sucursal_id = :sucursalId AND m.ingrediente_id = i.id
          AND (m.tipo IN ('SALIDA_VENTA', 'SALIDA_MERMA', 'REVERSION_ANULACION')
            OR (m.tipo = 'AJUSTE_MANUAL' AND m.cantidad_oz < 0))
      ) k
    )
    SELECT COALESCE(json_agg(balance ORDER BY nombre, id), '[]'::json) AS items,
      (SELECT COUNT(*) FROM filtrados)::int AS total
    FROM balance
  `, {
    type: QueryTypes.SELECT,
    replacements: { sucursalId, limit, skip, busqueda: filtros.search ? patronContiene(filtros.search) : '%' },
  });
  return { items: resultado.items, meta: buildPaginationMeta(resultado.total, page, limit) };
}

module.exports = { resumenIngrediente, balanceIngredientes, balanceExistencias };
