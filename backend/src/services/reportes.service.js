const ExcelJS = require('exceljs');
const PDFDocument = require('pdfkit');
const { QueryTypes } = require('sequelize');
const { sequelize, withTransaction } = require('../config/database');
const { env } = require('../config/env');
const { ACCIONES_AUDITORIA } = require('../config/constants');
const { AuditService } = require('../shared/services/audit.service');
const { EstadoVenta, Sucursal } = require('../models');
const {
    formatDateTimeInTimezone,
    parseDateRangeInTimezone,
} = require('../shared/utils/dates');
const { BadRequestError, ConflictError, NotFoundError } = require('../shared/errors/AppError');
const { UnitConversionService } = require('../shared/services/unitConversion.service');
const { round2, round4 } = require('../shared/utils/tax');
const { buildPaginationMeta, parsePagination } = require('../shared/utils/pagination');
const { MAX_RANGO_DIAS } = require('../shared/validators/common.validators');
/**
 * Las replacements de consultas crudas formatean un Date en la hora LOCAL del proceso
 * ('... 00:00 -06:00') y PostgreSQL descarta ese desfase al comparar contra TIMESTAMP sin zona.
 * Por eso los límites se envían como texto UTC, igual que los escribe el ORM.
 */
const aTextoUtc = (fecha) => fecha.toISOString().replace('T', ' ').replace('Z', '');
function parseDateRange(fechaDesde, fechaHasta) {
    const rango = parseDateRangeInTimezone(fechaDesde, fechaHasta, 30);
    if (rango.desde > rango.hasta) {
        throw new BadRequestError('fechaDesde no puede ser posterior a fechaHasta');
    }
    const dias = (rango.hasta.getTime() - rango.desde.getTime()) / 86_400_000;
    if (dias > MAX_RANGO_DIAS + 1) {
        throw new BadRequestError(`El rango de fechas no puede superar ${MAX_RANGO_DIAS} días`);
    }
    return { ...rango, desde: aTextoUtc(rango.desde), hasta: aTextoUtc(rango.hasta) };
}
/**
 * Reportes agregados en PostgreSQL (antes se cargaban todas las ventas con sus detalles en memoria
 * y se sumaban en JavaScript). Con 30 000 ventas: resumen de ~2,3 s / 207 MB de heap a milisegundos.
 * Los importes se suman como NUMERIC (exactos) y se redondean a 2 decimales al final.
 * `created_at` es TIMESTAMP sin zona en UTC; el día calendario se calcula en env.DEFAULT_TIMEZONE.
 */
async function consultar(sql, replacements) {
    return sequelize.query(sql, { replacements, type: QueryTypes.SELECT });
}
const num = (v) => round2(Number(v ?? 0));
class ReportesService {
    static async listarGastos(sucursalId, fechaDesde, fechaHasta, rawPage) {
        const { labelDesde, labelHasta } = parseDateRange(fechaDesde, fechaHasta);
        const { page, limit, skip } = parsePagination(rawPage, 15, 15, 15);
        const [resultado] = await consultar(`WITH filtrados AS (
            SELECT id, fecha, concepto, monto, version, categoria FROM gastos_operativos
            WHERE sucursal_id = :sucursalId AND NOT recurrente AND anulado_at IS NULL
              AND fecha BETWEEN :labelDesde AND :labelHasta
        ), pagina AS (
            SELECT * FROM filtrados ORDER BY fecha DESC, id DESC LIMIT :limit OFFSET :skip
        )
        SELECT (SELECT COUNT(*) FROM filtrados) AS total,
               COALESCE(json_agg(pagina ORDER BY fecha DESC, id DESC), '[]'::json) AS items
        FROM pagina`, { sucursalId, labelDesde, labelHasta, limit, skip });
        return { data: resultado.items, meta: buildPaginationMeta(Number(resultado.total), page, limit) };
    }
    static async modificarGasto(user, id, input, clientMeta) {
        const esAnulacion = input.motivo !== undefined;
        const alcance = { id, sucursalId: user.sucursalId };
        return withTransaction(async (transaction) => {
            const [fila] = await sequelize.query(`SELECT fecha, concepto, monto, version, anulado_at AS "anuladoAt"
                FROM gastos_operativos WHERE id = :id AND sucursal_id = :sucursalId AND NOT recurrente
                FOR UPDATE`, { replacements: alcance, transaction, type: QueryTypes.SELECT });
            if (!fila) throw new NotFoundError('Gasto manual no encontrado');
            if (fila.anuladoAt) {
                if (esAnulacion) return;
                throw new ConflictError('El gasto ya fue anulado');
            }
            const antes = { fecha: fila.fecha, monto: num(fila.monto), concepto: fila.concepto };
            const despues = esAnulacion ? antes : {
                fecha: input.fecha,
                monto: num(input.monto),
                concepto: AuditService.sanitizeText(input.concepto, 200),
            };
            if (!despues.concepto) throw new BadRequestError('Ingresa el concepto del gasto');
            if (!esAnulacion && Object.keys(antes).every((campo) => antes[campo] === despues[campo])) return;
            if (fila.version !== input.version) {
                throw new ConflictError('El gasto cambió en otra sesión. Vuelve a cargar la lista antes de continuar.');
            }
            await sequelize.query(`UPDATE gastos_operativos SET
                fecha = :fecha, monto = :monto, concepto = :concepto, version = version + 1,
                anulado_at = CASE WHEN :esAnulacion THEN CURRENT_TIMESTAMP ELSE NULL END
                WHERE id = :id AND sucursal_id = :sucursalId`,
            { replacements: { ...alcance, ...despues, esAnulacion }, transaction });
            await AuditService.registrarEvento({ user, clientMeta }, {
                accion: esAnulacion ? ACCIONES_AUDITORIA.ANULACION_GASTO_OPERATIVO : ACCIONES_AUDITORIA.EDICION_GASTO_OPERATIVO,
                entidad: 'GastoOperativo',
                entidadId: id,
                valorAnterior: antes,
                valorNuevo: esAnulacion ? { ...antes, anulado: true } : despues,
                motivo: input.motivo,
                impactoFinanciero: esAnulacion ? antes.monto : round2(antes.monto - despues.monto),
            }, transaction);
        });
    }
    static async registrarGasto(user, input, clientMeta) {
        const { registroId, categoria, fecha, recurrente, hastaMes = null } = input;
        const concepto = AuditService.sanitizeText(input.concepto, 200);
        if (!concepto) throw new BadRequestError('Ingresa el concepto del gasto');
        const monto = num(input.monto);
        const replacements = { sucursalId: user.sucursalId, usuarioId: user.id, registroId, categoria, fecha, monto, concepto, recurrente, hastaMes };
        return withTransaction(async (transaction) => {
            const opciones = { replacements, transaction, type: QueryTypes.SELECT };
            const [gasto] = await sequelize.query(`WITH nuevo AS (
                INSERT INTO gastos_operativos (sucursal_id, usuario_id, registro_id, categoria, fecha, monto, concepto, recurrente, hasta_mes)
                VALUES (:sucursalId, :usuarioId, :registroId, :categoria, :fecha, :monto, :concepto, :recurrente, :hastaMes)
                ON CONFLICT (sucursal_id, usuario_id, registro_id) DO NOTHING
                RETURNING id, categoria, fecha, monto, concepto, recurrente, hasta_mes AS "hastaMes"
            ) SELECT * FROM nuevo`, opciones);
            if (!gasto) {
                const [existente] = await sequelize.query(
                    `SELECT id, categoria, fecha, monto, concepto, recurrente, hasta_mes AS "hastaMes" FROM gastos_operativos
                     WHERE sucursal_id = :sucursalId AND usuario_id = :usuarioId AND registro_id = :registroId`, opciones);
                if (!existente || existente.categoria !== categoria || existente.fecha !== fecha ||
                    num(existente.monto) !== monto || existente.concepto !== concepto ||
                    existente.recurrente !== recurrente || existente.hastaMes !== hastaMes) {
                    throw new ConflictError('Este registro de gasto ya fue usado con otros datos');
                }
                return { gasto: { ...existente, monto }, nuevo: false };
            }
            await AuditService.registrarEvento({ user, clientMeta }, {
                accion: ACCIONES_AUDITORIA.REGISTRO_GASTO_OPERATIVO,
                entidad: 'GastoOperativo',
                entidadId: gasto.id,
                valorNuevo: { categoria, fecha, monto, concepto, recurrente, hastaMes },
                impactoFinanciero: recurrente ? null : -monto,
            }, transaction);
            return { gasto: { ...gasto, monto }, nuevo: true };
        });
    }
    static async obtenerBalance(sucursalId, fechaDesde, fechaHasta) {
        const { desde, hasta, labelDesde, labelHasta } = parseDateRange(fechaDesde, fechaHasta);
        const fechas = { sucursalId, desde, hasta };
        const [resumen, [lineas], [nomina], [caja], [gastos], [alquilerProgramado]] = await Promise.all([
            this.obtenerResumen(sucursalId, fechaDesde, fechaHasta),
            consultar(`SELECT
                    COALESCE(SUM(ROUND(d.cantidad_cortesia * d.costo_unitario_receta, 2)), 0) AS "costoCortesias",
                    COALESCE(SUM(d.cantidad_cortesia * d.precio_unitario), 0) AS "valorCortesias",
                    COALESCE(SUM(d.cantidad_cortesia), 0) AS "unidadesCortesia",
                    COUNT(*) FILTER (WHERE d.costo_pendiente) AS "lineasCostoPendiente",
                    COUNT(*) FILTER (WHERE d.consumo_pendiente) AS "lineasConsumoPendiente"
                FROM venta_detalles d JOIN ventas v ON v.id = d.venta_id
                WHERE v.sucursal_id = :sucursalId AND v.estado = 'COMPLETADA'
                  AND COALESCE(v.cobrado_en, v.created_at) >= :desde
                  AND COALESCE(v.cobrado_en, v.created_at) <= :hasta`, fechas),
            consultar(`WITH meses AS (
                    SELECT mes::date AS inicio, (mes + INTERVAL '1 month - 1 day')::date AS fin
                    FROM generate_series(
                        date_trunc('month', CAST(:labelDesde AS date)::timestamp),
                        date_trunc('month', CAST(:labelHasta AS date)::timestamp), INTERVAL '1 month'
                    ) AS serie(mes)
                ), periodos AS (
                    SELECT GREATEST(inicio, CAST(:labelDesde AS date)) AS desde,
                           LEAST(fin, CAST(:labelHasta AS date)) AS hasta,
                           fin - inicio + 1 AS dias_mes,
                           inicio >= CAST(:labelDesde AS date) AND fin <= CAST(:labelHasta AS date) AS completo
                    FROM meses
                )
                SELECT COALESCE(SUM(s.sueldo / CASE WHEN p.completo THEN 1 ELSE p.dias_mes END), 0) AS sueldos,
                    COUNT(DISTINCT u.id) FILTER (WHERE s.sueldo IS NULL OR u.fecha_ingreso IS NULL) AS "personalConDatosPendientes"
                FROM periodos p
                CROSS JOIN LATERAL generate_series(p.desde::timestamp, p.hasta::timestamp,
                    CASE WHEN p.completo THEN INTERVAL '1 month' ELSE INTERVAL '1 day' END) d(dia)
                JOIN usuarios u ON u.sucursal_id = :sucursalId AND (u.activo OR u.fecha_ingreso IS NOT NULL)
                   AND (u.fecha_ingreso IS NULL OR u.fecha_ingreso <= CASE WHEN p.completo THEN p.hasta ELSE d.dia::date END)
                   AND (u.fecha_baja_nomina IS NULL OR u.fecha_baja_nomina >= d.dia::date)
                LEFT JOIN LATERAL (
                    SELECT sueldo_mensual FROM nomina_vigencias
                    WHERE usuario_id = u.id
                      AND desde <= LEAST(CASE WHEN p.completo THEN p.hasta ELSE d.dia::date END, u.fecha_baja_nomina)
                    ORDER BY desde DESC LIMIT 1
                ) n ON true
                CROSS JOIN LATERAL (
                    SELECT CASE WHEN p.completo AND u.activo
                        AND u.fecha_ingreso IS NOT NULL AND u.fecha_baja_nomina IS NULL
                        AND (CURRENT_TIMESTAMP AT TIME ZONE :zona)::date BETWEEN p.desde AND p.hasta
                        THEN COALESCE(u.sueldo_mensual, n.sueldo_mensual)
                        ELSE n.sueldo_mensual END AS sueldo
                ) s`,
            { sucursalId, labelDesde, labelHasta, zona: env.DEFAULT_TIMEZONE }),
            consultar(`SELECT
                    COALESCE(SUM(monto) FILTER (WHERE tipo = 'INGRESO_MANUAL'), 0) AS "ingresosManuales",
                    COALESCE(SUM(monto) FILTER (WHERE tipo = 'EGRESO_MANUAL'), 0) AS "egresosSinClasificar"
                FROM caja_movimientos WHERE sucursal_id = :sucursalId
                  AND tipo IN ('INGRESO_MANUAL', 'EGRESO_MANUAL')
                  AND created_at BETWEEN :desde AND :hasta`, fechas),
            consultar(`SELECT
                    COALESCE(SUM(monto) FILTER (WHERE categoria = 'ALQUILER'), 0) AS alquiler,
                    COALESCE(SUM(monto) FILTER (WHERE categoria = 'OTRO'), 0) AS "otrosGastos"
                FROM gastos_operativos
                WHERE sucursal_id = :sucursalId AND NOT recurrente AND anulado_at IS NULL
                  AND fecha BETWEEN :labelDesde AND :labelHasta`,
            { sucursalId, labelDesde, labelHasta }),
            // Un alquiler puntual determina el importe contabilizado de ese mes. La previsión
            // mensual se prorratea para los reportes con rangos menores a un mes.
            consultar(`WITH meses AS (
                    SELECT mes::date AS inicio, (mes + interval '1 month')::date AS siguiente
                    FROM generate_series(
                        date_trunc('month', CAST(:labelDesde AS date)::timestamp),
                        date_trunc('month', CAST(:labelHasta AS date)::timestamp), interval '1 month'
                    ) AS serie(mes)
                )
                SELECT COALESCE(SUM(a.monto *
                    (LEAST(m.siguiente, CAST(:labelHasta AS date) + 1) -
                     GREATEST(m.inicio, CAST(:labelDesde AS date))) / (m.siguiente - m.inicio)), 0) AS monto
                FROM meses m
                JOIN LATERAL (
                    SELECT g.monto, g.hasta_mes FROM gastos_operativos g
                    WHERE g.sucursal_id = :sucursalId AND g.recurrente AND g.fecha <= m.inicio
                    ORDER BY g.fecha DESC, g.id DESC LIMIT 1
                ) a ON a.hasta_mes IS NULL OR a.hasta_mes >= m.inicio
                WHERE NOT EXISTS (
                    SELECT 1 FROM gastos_operativos g
                    WHERE g.sucursal_id = :sucursalId AND NOT g.recurrente AND g.categoria = 'ALQUILER'
                      AND g.anulado_at IS NULL
                      AND g.fecha >= m.inicio AND g.fecha < m.siguiente
                )`,
            { sucursalId, labelDesde, labelHasta }),
        ]);
        const k = resumen.kpis;
        const sueldos = num(nomina.sueldos);
        const costoCortesias = num(lineas.costoCortesias);
        const costoVendido = round2(k.costoRecetasTotal - costoCortesias);
        const alquilerMensual = num(alquilerProgramado.monto);
        const alquiler = round2(num(gastos.alquiler) + alquilerMensual);
        const otrosGastos = num(gastos.otrosGastos);
        const gastosTotales = round2(costoVendido + costoCortesias + k.costoMermasTotal + sueldos + alquiler + otrosGastos);
        const ingresosManuales = num(caja.ingresosManuales);
        return {
            periodo: resumen.periodo,
            cobrosEfectivo: resumen.porMetodoPago.EFECTIVO.total,
            cobrosTarjeta: resumen.porMetodoPago.TARJETA.total,
            totalCobrado: k.ingresosTotales,
            ingresosManuales,
            totalEntradasRegistradas: round2(k.ingresosTotales + ingresosManuales),
            iva: k.ivaTotal,
            cantidadVentas: k.cantidadVentas,
            cantidadAnuladas: k.cantidadAnuladas,
            totalAnulado: k.totalAnulado,
            cantidadMermas: k.cantidadMermas,
            ticketPromedio: k.ticketPromedio,
            ventasSinIva: k.subtotalSinIva,
            costoVendido,
            costoCortesias,
            valorCortesias: num(lineas.valorCortesias),
            unidadesCortesia: Number(lineas.unidadesCortesia),
            mermas: k.costoMermasTotal,
            sueldos,
            alquiler,
            alquilerMensual,
            otrosGastos,
            gastosTotales,
            compras: k.totalCompras,
            inventarioActual: k.valorInventarioActual,
            egresosSinClasificar: num(caja.egresosSinClasificar),
            resultado: round2(k.subtotalSinIva - gastosTotales),
            lineasCostoPendiente: Number(lineas.lineasCostoPendiente),
            lineasConsumoPendiente: Number(lineas.lineasConsumoPendiente),
            personalConDatosPendientes: Number(nomina.personalConDatosPendientes),
        };
    }
    static async obtenerResumen(sucursalId, fechaDesde, fechaHasta) {
        const { desde, hasta, labelDesde, labelHasta } = parseDateRange(fechaDesde, fechaHasta);
        const rango = { sucursalId, desde, hasta };
        const [totales, porMetodo, porServicio, [anuladas], [porCobrarRow], [mermas], [compras], [inventario]] = await Promise.all([
            consultar(`SELECT COUNT(*) AS cantidad,
                    COALESCE(SUM(total), 0) AS ingresos,
                    COALESCE(SUM(subtotal_sin_iva), 0) AS subtotal,
                    COALESCE(SUM(iva_monto), 0) AS iva,
                    COALESCE(SUM(costo_total_receta), 0) AS costo,
                    COALESCE(SUM(costo_envio), 0) AS envios
                FROM ventas
                WHERE sucursal_id = :sucursalId AND estado = :estado
                  AND COALESCE(cobrado_en, created_at) >= :desde AND COALESCE(cobrado_en, created_at) <= :hasta`, { ...rango, estado: EstadoVenta.COMPLETADA }),
            consultar(`SELECT metodo_pago AS clave, COUNT(*) AS cantidad, SUM(total) AS total
                FROM ventas
                WHERE sucursal_id = :sucursalId AND estado = :estado
                  AND COALESCE(cobrado_en, created_at) >= :desde AND COALESCE(cobrado_en, created_at) <= :hasta
                GROUP BY metodo_pago`, { ...rango, estado: EstadoVenta.COMPLETADA }),
            consultar(`SELECT tipo_servicio AS clave, COUNT(*) AS cantidad, SUM(total) AS total
                FROM ventas
                WHERE sucursal_id = :sucursalId AND estado = :estado
                  AND COALESCE(cobrado_en, created_at) >= :desde AND COALESCE(cobrado_en, created_at) <= :hasta
                GROUP BY tipo_servicio`, { ...rango, estado: EstadoVenta.COMPLETADA }),
            consultar(`SELECT COUNT(*) AS cnt, COALESCE(SUM(total), 0) AS "sumTotal"
                FROM ventas
                WHERE sucursal_id = :sucursalId AND estado = :estado
                  AND created_at >= :desde AND created_at <= :hasta`, { ...rango, estado: EstadoVenta.ANULADA }),
            // Indicador meramente informativo de facturas PENDIENTE_COBRO aún no liquidadas (NO suma a ingresos)
            consultar(`SELECT COUNT(*) AS cnt, COALESCE(SUM(total), 0) AS "sumTotal"
                FROM ventas
                WHERE sucursal_id = :sucursalId AND estado = :estado`, { sucursalId, estado: EstadoVenta.PENDIENTE_COBRO }),
            consultar(`SELECT COUNT(*) AS cnt, COALESCE(SUM(costo_estimado), 0) AS "sumCosto"
                FROM mermas
                WHERE sucursal_id = :sucursalId AND fecha >= :desde AND fecha <= :hasta`, rango),
            consultar(`SELECT COALESCE(SUM(total), 0) AS "sumTotal"
                FROM compras
                WHERE sucursal_id = :sucursalId AND fecha_compra >= :desde AND fecha_compra <= :hasta`, rango),
            consultar(`SELECT
                    COALESCE(SUM(stock_actual_oz * costo_promedio_oz) FILTER (WHERE stock_actual_oz > 0), 0) AS valor,
                    COUNT(*) FILTER (WHERE stock_actual_oz > 0 AND costo_promedio_oz <= 0) AS "sinCosto",
                    COUNT(*) FILTER (WHERE activo = true AND stock_actual_oz < 0) AS "enNegativoCount",
                    COALESCE(SUM(ABS(stock_actual_oz)) FILTER (WHERE activo AND stock_actual_oz < 0 AND unidad_base <> 'ml'), 0) AS "deficitTotalOz",
                    COALESCE(SUM(ABS(stock_actual_oz)) FILTER (WHERE activo AND stock_actual_oz < 0 AND unidad_base = 'ml'), 0) AS "deficitTotalMl"
                FROM ingredientes
                WHERE sucursal_id = :sucursalId`, { sucursalId }),
        ]);
        const t = totales[0];
        const cantidadVentas = Number(t.cantidad);
        const ingresosTotales = num(t.ingresos);
        const subtotalSinIva = num(t.subtotal);
        const costoRecetasTotal = num(t.costo);
        const agrupar = (filas, claves) => {
            const base = Object.fromEntries(claves.map((c) => [c, { cantidad: 0, total: 0 }]));
            for (const f of filas) {
                base[f.clave] = { cantidad: Number(f.cantidad), total: num(f.total) };
            }
            return base;
        };
        const costoMermasTotal = num(mermas?.sumCosto);
        const totalCompras = num(compras?.sumTotal);
        const utilidadBruta = round2(subtotalSinIva - costoRecetasTotal - costoMermasTotal);
        const margenBrutoPct = subtotalSinIva > 0 ? round2((utilidadBruta / subtotalSinIva) * 100) : 0;
        const ticketPromedio = cantidadVentas > 0 ? round2(ingresosTotales / cantidadVentas) : 0;
        const porCobrar = {
            cantidad: Number(porCobrarRow?.cnt ?? 0),
            monto: num(porCobrarRow?.sumTotal),
        };
        return {
            periodo: { fechaDesde: labelDesde, fechaHasta: labelHasta },
            kpis: {
                cantidadVentas,
                cantidadAnuladas: Number(anuladas?.cnt ?? 0),
                totalAnulado: num(anuladas?.sumTotal),
                ingresosTotales,
                ingresosEnvioDomicilio: num(t.envios),
                subtotalSinIva,
                ivaTotal: num(t.iva),
                costoRecetasTotal,
                costoMermasTotal,
                cantidadMermas: Number(mermas?.cnt ?? 0),
                totalCompras,
                valorInventarioActual: num(inventario.valor),
                insumosConStockSinCosto: Number(inventario.sinCosto),
                ingredientesEnNegativoCount: Number(inventario.enNegativoCount ?? 0),
                deficitTotalInventarioOz: round4(Number(inventario.deficitTotalOz ?? 0)),
                deficitTotalInventarioLb: UnitConversionService.ozToLb(Number(inventario.deficitTotalOz ?? 0)),
                deficitTotalInventarioMl: round4(Number(inventario.deficitTotalMl ?? 0)),
                utilidadBruta,
                margenBrutoPct,
                ticketPromedio,
                pendientesCobroCantidad: porCobrar.cantidad,
                pendientesCobroMonto: porCobrar.monto,
            },
            porCobrar,
            porMetodoPago: agrupar(porMetodo, ['EFECTIVO', 'TARJETA', 'SIN_COBRO']),
            porTipoServicio: agrupar(porServicio, ['MOSTRADOR', 'LLEVAR', 'MESA', 'DELIVERY']),
        };
    }
    static async ventasPorPeriodo(sucursalId, fechaDesde, fechaHasta, rawPage) {
        const { desde, hasta } = parseDateRange(fechaDesde, fechaHasta);
        const paginacion = rawPage === undefined ? null : parsePagination(rawPage, 15, 15);
        const consulta = `WITH ventas_por_dia AS (
                SELECT to_char((COALESCE(cobrado_en, created_at) AT TIME ZONE 'UTC') AT TIME ZONE :zona, 'YYYY-MM-DD') AS fecha,
                    COUNT(*) AS cantidad, SUM(total) AS ingresos, SUM(subtotal_sin_iva) AS ingresos_sin_iva,
                    SUM(costo_total_receta) AS costos
                FROM ventas
                WHERE sucursal_id = :sucursalId AND estado = :estado
                  AND COALESCE(cobrado_en, created_at) >= :desde AND COALESCE(cobrado_en, created_at) <= :hasta
                GROUP BY 1
            ), mermas_por_dia AS (
                SELECT to_char((fecha AT TIME ZONE 'UTC') AT TIME ZONE :zona, 'YYYY-MM-DD') AS fecha,
                    SUM(costo_estimado) AS mermas
                FROM mermas
                WHERE sucursal_id = :sucursalId AND fecha >= :desde AND fecha <= :hasta
                GROUP BY 1
            ), diario AS (
                SELECT fecha, cantidad, ingresos, ingresos_sin_iva, costos, mermas
                FROM ventas_por_dia FULL JOIN mermas_por_dia USING (fecha)
            )`;
        const resultado = await consultar(`${consulta}
            ${paginacion ? `SELECT (SELECT COUNT(*) FROM diario) AS total,
                COALESCE(jsonb_agg(p ORDER BY p.fecha), '[]'::jsonb) AS filas
                FROM (SELECT * FROM diario ORDER BY fecha LIMIT :limit OFFSET :skip) p`
            : 'SELECT * FROM diario ORDER BY fecha'}`, {
            sucursalId,
            desde,
            hasta,
            estado: EstadoVenta.COMPLETADA,
            zona: env.DEFAULT_TIMEZONE,
            ...(paginacion ?? {}),
        });
        const filas = paginacion ? resultado[0].filas : resultado;
        const data = filas.map((f) => {
            const ingresos = num(f.ingresos);
            const ingresosSinIva = num(f.ingresos_sin_iva);
            const costos = num(f.costos);
            const mermas = num(f.mermas);
            return {
                fecha: f.fecha,
                cantidadVentas: Number(f.cantidad ?? 0),
                ingresos,
                ingresosSinIva,
                costos,
                mermas,
                utilidad: round2(ingresosSinIva - costos - mermas),
            };
        });
        return paginacion
            ? { data, meta: buildPaginationMeta(Number(resultado[0].total), paginacion.page, paginacion.limit) }
            : data;
    }
    static async productosMasVendidos(sucursalId, fechaDesde, fechaHasta, limit = 10, rawPage) {
        const { desde, hasta } = parseDateRange(fechaDesde, fechaHasta);
        const paginacion = rawPage === undefined ? null : parsePagination(rawPage, 15, 15);
        const ordenar = 'cantidad DESC, ingresos DESC, "platilloId" ASC';
        const resultado = await consultar(`WITH ranking AS (
            SELECT
                d.platillo_id AS "platilloId",
                (array_agg(d.nombre_platillo ORDER BY COALESCE(v.cobrado_en, v.created_at), d.id))[1] AS nombre,
                SUM(d.cantidad) AS cantidad,
                SUM(d.subtotal) AS ingresos,
                SUM(ROUND(d.costo_unitario_receta * d.cantidad, 2)) AS costo
            FROM venta_detalles d
            JOIN ventas v ON v.id = d.venta_id
            WHERE v.sucursal_id = :sucursalId AND v.estado = :estado
              AND COALESCE(v.cobrado_en, v.created_at) >= :desde AND COALESCE(v.cobrado_en, v.created_at) <= :hasta
            GROUP BY d.platillo_id
        )
        ${paginacion ? `SELECT (SELECT COUNT(*) FROM ranking) AS total,
            COALESCE(jsonb_agg(p ORDER BY ${ordenar}), '[]'::jsonb) AS filas
            FROM (SELECT * FROM ranking ORDER BY ${ordenar} LIMIT :limit OFFSET :skip) p`
        : `SELECT * FROM ranking ORDER BY ${ordenar} LIMIT :limit`}`, {
            sucursalId,
            desde,
            hasta,
            estado: EstadoVenta.COMPLETADA,
            limit: paginacion?.limit ?? Math.min(Math.max(Number(limit) || 10, 1), 100),
            ...(paginacion ? { skip: paginacion.skip } : {}),
        });
        const filas = paginacion ? resultado[0].filas : resultado;
        const data = filas.map((f) => {
            const ingresos = num(f.ingresos);
            const costoTotal = num(f.costo);
            return {
                platilloId: f.platilloId,
                nombre: f.nombre,
                cantidadVendida: Number(f.cantidad),
                ingresos,
                costoTotal,
                utilidad: round2(ingresos - costoTotal),
            };
        });
        return paginacion
            ? { data, meta: buildPaginationMeta(Number(resultado[0].total), paginacion.page, paginacion.limit) }
            : data;
    }
    /**
     * Reporte analítico de Servicio a Domicilio:
     * KPIs generales, desglose por estado, rendimiento por zona y desempeño por repartidor.
     */
    static async obtenerReporteDomicilios(sucursalId, fechaDesde, fechaHasta) {
        const { desde, hasta, labelDesde, labelHasta } = parseDateRange(fechaDesde, fechaHasta);
        const rango = { sucursalId, desde, hasta };
        const [[kpisRow], porEstadoRows, porZonaRows, porRepartidorRows, [mermasDom], [recargoRow]] = await Promise.all([
            consultar(`SELECT
                COUNT(*)::int AS "totalPedidos",
                COUNT(*) FILTER (WHERE estado = 'ENTREGADO')::int AS "entregados",
                COUNT(*) FILTER (WHERE estado = 'CANCELADO')::int AS "cancelados",
                COUNT(*) FILTER (WHERE estado = 'FALLIDO')::int AS "fallidos",
                COUNT(*) FILTER (WHERE estado IN ('NUEVO','EN_PREPARACION','LISTO','EN_RUTA'))::int AS "activos",
                COUNT(*) FILTER (WHERE modalidad_pago = 'CONTRA_ENTREGA' AND estado = 'ENTREGADO' AND liquidado_en IS NULL)::int AS "pendientesLiquidar",
                COALESCE(ROUND(AVG(EXTRACT(EPOCH FROM (entregado_en - created_at)) / 60.0) FILTER (WHERE estado = 'ENTREGADO' AND entregado_en IS NOT NULL)::numeric, 1), 0) AS "tiempoPromedioMin",
                COALESCE(SUM(total) FILTER (WHERE (modalidad_pago = 'PREPAGADO' AND venta_id IS NOT NULL OR liquidado_en IS NOT NULL) AND estado <> 'CANCELADO' AND estado <> 'FALLIDO'), 0) AS "ingresosTotales",
                COALESCE(SUM(costo_envio) FILTER (WHERE (modalidad_pago = 'PREPAGADO' AND venta_id IS NOT NULL OR liquidado_en IS NOT NULL) AND estado <> 'CANCELADO' AND estado <> 'FALLIDO'), 0) AS "ingresosEnvio",
                COALESCE(SUM(diferencia_liquidacion) FILTER (WHERE diferencia_liquidacion IS NOT NULL), 0) AS "diferenciaLiquidacionNeta"
              FROM pedidos_domicilio
              WHERE sucursal_id = :sucursalId
                AND created_at >= :desde AND created_at <= :hasta`, rango),
            consultar(`SELECT estado, COUNT(*)::int AS cantidad, COALESCE(SUM(total), 0) AS total
              FROM pedidos_domicilio
              WHERE sucursal_id = :sucursalId
                AND created_at >= :desde AND created_at <= :hasta
              GROUP BY estado
              ORDER BY estado`, rango),
            consultar(`SELECT
                zona_entrega_id AS "zonaEntregaId",
                zona_nombre_snapshot AS "zonaNombre",
                COUNT(*)::int AS "totalPedidos",
                COUNT(*) FILTER (WHERE estado = 'ENTREGADO')::int AS "entregados",
                COUNT(*) FILTER (WHERE estado = 'FALLIDO')::int AS "fallidos",
                COUNT(*) FILTER (WHERE estado = 'CANCELADO')::int AS "cancelados",
                COALESCE(SUM(costo_envio) FILTER (WHERE (modalidad_pago = 'PREPAGADO' AND venta_id IS NOT NULL OR liquidado_en IS NOT NULL) AND estado NOT IN ('CANCELADO','FALLIDO')), 0) AS "ingresosEnvio",
                COALESCE(SUM(total) FILTER (WHERE venta_id IS NOT NULL AND estado NOT IN ('CANCELADO','FALLIDO')), 0) AS "totalFacturado",
                COALESCE(ROUND(AVG(EXTRACT(EPOCH FROM (entregado_en - created_at)) / 60.0) FILTER (WHERE estado = 'ENTREGADO' AND entregado_en IS NOT NULL)::numeric, 1), 0) AS "tiempoPromedioMin"
              FROM pedidos_domicilio
              WHERE sucursal_id = :sucursalId
                AND created_at >= :desde AND created_at <= :hasta
              GROUP BY zona_entrega_id, zona_nombre_snapshot
              ORDER BY "totalPedidos" DESC, "zonaNombre" ASC`, rango),
            consultar(`SELECT
                p.repartidor_id AS "repartidorId",
                u.nombre_completo AS "nombreCompleto",
                u.username,
                COUNT(*)::int AS "asignados",
                COUNT(*) FILTER (WHERE p.estado = 'ENTREGADO')::int AS "entregados",
                COUNT(*) FILTER (WHERE p.estado = 'FALLIDO')::int AS "fallidos",
                COUNT(*) FILTER (WHERE p.modalidad_pago = 'CONTRA_ENTREGA' AND p.estado = 'ENTREGADO' AND p.liquidado_en IS NULL)::int AS "pendientesLiquidar",
                COALESCE(ROUND(AVG(EXTRACT(EPOCH FROM (p.entregado_en - p.despachado_en)) / 60.0) FILTER (WHERE p.estado = 'ENTREGADO' AND p.entregado_en IS NOT NULL AND p.despachado_en IS NOT NULL)::numeric, 1), 0) AS "tiempoPromedioRutaMin",
                COALESCE(SUM(p.diferencia_liquidacion) FILTER (WHERE p.diferencia_liquidacion IS NOT NULL), 0) AS "diferenciaAcumulada"
              FROM pedidos_domicilio p
              JOIN usuarios u ON u.id = p.repartidor_id
              WHERE p.sucursal_id = :sucursalId
                AND p.repartidor_id IS NOT NULL
                AND p.created_at >= :desde AND p.created_at <= :hasta
              GROUP BY p.repartidor_id, u.nombre_completo, u.username
              ORDER BY "entregados" DESC, "asignados" DESC`, rango),
            consultar(`SELECT COALESCE(SUM(costo_estimado), 0) AS "costoMermas"
              FROM mermas
              WHERE sucursal_id = :sucursalId
                AND pedido_domicilio_id IS NOT NULL
                AND fecha >= :desde AND fecha <= :hasta`, rango),
            consultar(`SELECT
                COALESCE(SUM(COALESCE(d.recargo_unitario, 0) * GREATEST(d.cantidad - COALESCE(d.cantidad_cortesia, 0), 0)), 0) AS "recargoTotal"
              FROM pedido_domicilio_detalles d
              JOIN pedidos_domicilio p ON p.id = d.pedido_domicilio_id
              WHERE p.sucursal_id = :sucursalId
                AND p.created_at >= :desde AND p.created_at <= :hasta
                AND (p.modalidad_pago = 'PREPAGADO' AND p.venta_id IS NOT NULL OR p.liquidado_en IS NOT NULL)
                AND p.estado NOT IN ('CANCELADO', 'FALLIDO')`, rango),
        ]);
        const totalPedidos = Number(kpisRow?.totalPedidos ?? 0);
        const entregados = Number(kpisRow?.entregados ?? 0);
        const cancelados = Number(kpisRow?.cancelados ?? 0);
        const fallidos = Number(kpisRow?.fallidos ?? 0);
        const tasaCancelacionPct = totalPedidos > 0 ? round2((cancelados / totalPedidos) * 100) : 0;
        const tasaFalloPct = totalPedidos > 0 ? round2((fallidos / totalPedidos) * 100) : 0;
        return {
            periodo: { fechaDesde: labelDesde, fechaHasta: labelHasta },
            kpis: {
                totalPedidos,
                entregados,
                cancelados,
                fallidos,
                activos: Number(kpisRow?.activos ?? 0),
                pendientesLiquidar: Number(kpisRow?.pendientesLiquidar ?? 0),
                tasaCancelacionPct,
                tasaFalloPct,
                tiempoPromedioEntregaMin: Number(kpisRow?.tiempoPromedioMin ?? 0),
                ingresosTotalesDomicilio: num(kpisRow?.ingresosTotales),
                ingresosEnvioTotal: num(kpisRow?.ingresosEnvio),
                recargoDomicilioTotal: num(recargoRow?.recargoTotal),
                costoMermasDomicilio: num(mermasDom?.costoMermas),
                diferenciaLiquidacionNeta: num(kpisRow?.diferenciaLiquidacionNeta),
            },
            porEstado: porEstadoRows.map((r) => ({
                estado: r.estado,
                cantidad: Number(r.cantidad),
                total: num(r.total),
            })),
            porZona: porZonaRows.map((r) => ({
                zonaEntregaId: Number(r.zonaEntregaId),
                zonaNombre: r.zonaNombre,
                totalPedidos: Number(r.totalPedidos),
                entregados: Number(r.entregados),
                fallidos: Number(r.fallidos),
                cancelados: Number(r.cancelados),
                ingresosEnvio: num(r.ingresosEnvio),
                totalFacturado: num(r.totalFacturado),
                tiempoPromedioMin: Number(r.tiempoPromedioMin ?? 0),
            })),
            porRepartidor: porRepartidorRows.map((r) => ({
                repartidorId: Number(r.repartidorId),
                nombreCompleto: r.nombreCompleto,
                username: r.username,
                asignados: Number(r.asignados),
                entregados: Number(r.entregados),
                fallidos: Number(r.fallidos),
                pendientesLiquidar: Number(r.pendientesLiquidar),
                tiempoPromedioRutaMin: Number(r.tiempoPromedioRutaMin ?? 0),
                diferenciaAcumulada: num(r.diferenciaAcumulada),
            })),
        };
    }
    static async exportarPdf(sucursalId, fechaDesde, fechaHasta) {
        const [sucursal, resumen, serie, topProductos] = await Promise.all([
            Sucursal.findByPk(sucursalId),
            this.obtenerResumen(sucursalId, fechaDesde, fechaHasta),
            this.ventasPorPeriodo(sucursalId, fechaDesde, fechaHasta),
            this.productosMasVendidos(sucursalId, fechaDesde, fechaHasta, 15),
        ]);
        return new Promise((resolve, reject) => {
            const doc = new PDFDocument({ margin: 45, size: 'LETTER' });
            const chunks = [];
            doc.on('data', (chunk) => chunks.push(chunk));
            doc.on('end', () => resolve(Buffer.concat(chunks)));
            doc.on('error', reject);
            const q = (val) => `Q ${val.toFixed(2)}`;
            doc.fontSize(18).font('Helvetica-Bold').text(sucursal?.nombre ?? 'POS Restaurante', { align: 'left' });
            doc.fontSize(10).font('Helvetica').fillColor('#444444');
            doc.text(`NIT: ${sucursal?.nit ?? 'N/A'} | ${sucursal?.direccion ?? ''}`);
            doc.moveDown(0.5);
            doc
                .fontSize(14)
                .font('Helvetica-Bold')
                .fillColor('#111111')
                .text('Reporte Ejecutivo de Ventas, Costos y Rentabilidad');
            doc
                .fontSize(10)
                .font('Helvetica')
                .fillColor('#555555')
                .text(`Período: ${resumen.periodo.fechaDesde} al ${resumen.periodo.fechaHasta}  |  Generado: ${formatDateTimeInTimezone(new Date())}`);
            doc.moveDown(1);
            doc.fontSize(12).font('Helvetica-Bold').fillColor('#111111').text('1. Resumen Financiero');
            doc.moveDown(0.4);
            doc.fontSize(10).font('Helvetica');
            const k = resumen.kpis;
            doc.text(`• Ventas completadas: ${k.cantidadVentas}   |   Ticket promedio: ${q(k.ticketPromedio)}`);
            doc.text(`• Facturas anuladas: ${k.cantidadAnuladas}   |   Total anulado: ${q(k.totalAnulado)}`);
            doc.text(`• Ingresos totales (IVA incluido): ${q(k.ingresosTotales)}   (Base: ${q(k.subtotalSinIva)} | IVA 12%: ${q(k.ivaTotal)})`);
            if (k.ingresosEnvioDomicilio > 0) doc.text(`• Ingresos por envío a domicilio incluidos: ${q(k.ingresosEnvioDomicilio)}`);
            if ((resumen.porCobrar?.cantidad ?? 0) > 0) doc.text(`• Por cobrar (domicilios facturados pendientes, informativo): ${resumen.porCobrar.cantidad} venta(s) por ${q(resumen.porCobrar.monto)}`);
            doc.text(`• Costo por recetas vendidas: ${q(k.costoRecetasTotal)}   |   Costo por mermas: ${q(k.costoMermasTotal)}`);
            doc.text(`• Ganancia antes de salarios y otros gastos: ${q(k.utilidadBruta)}   |   Margen: ${k.margenBrutoPct.toFixed(2)}%`);
            doc.text(`• Compras del período: ${q(k.totalCompras)}   |   Inventario actual al costo: ${q(k.valorInventarioActual)}`);
            if (k.insumosConStockSinCosto > 0) doc.text(`• Insumos con existencia y costo pendiente: ${k.insumosConStockSinCosto}`);
            doc.text(`• Efectivo: ${q(resumen.porMetodoPago.EFECTIVO?.total ?? 0)} (${resumen.porMetodoPago.EFECTIVO?.cantidad ?? 0})   |   Tarjeta: ${q(resumen.porMetodoPago.TARJETA?.total ?? 0)} (${resumen.porMetodoPago.TARJETA?.cantidad ?? 0})`);
            doc.moveDown(1);
            doc.fontSize(12).font('Helvetica-Bold').text('2. Productos Más Vendidos');
            doc.moveDown(0.4);
            doc.fontSize(9).font('Helvetica');
            if (topProductos.length === 0) {
                doc.text('Sin ventas registradas en el período seleccionado.');
            }
            else {
                for (const [idx, prod] of topProductos.entries()) {
                    doc.text(`${idx + 1}. ${prod.nombre} — Cant: ${prod.cantidadVendida} | Ingresos: ${q(prod.ingresos)} | Costo: ${q(prod.costoTotal)} | Utilidad: ${q(prod.utilidad)}`);
                }
            }
            doc.moveDown(1);
            doc.fontSize(12).font('Helvetica-Bold').text('3. Desglose Diario de Ventas');
            doc.moveDown(0.4);
            doc.fontSize(9).font('Helvetica');
            if (serie.length === 0) {
                doc.text('Sin movimientos diarios en el período.');
            }
            else {
                for (const dia of serie) {
                    doc.text(`${dia.fecha} | Ventas sin IVA: ${q(dia.ingresosSinIva)} | Costos: ${q(dia.costos + dia.mermas)} | Ganancia: ${q(dia.utilidad)}`);
                }
            }
            doc.end();
        });
    }
    static async exportarExcel(sucursalId, fechaDesde, fechaHasta) {
        const [sucursal, resumen, serie, topProductos] = await Promise.all([
            Sucursal.findByPk(sucursalId),
            this.obtenerResumen(sucursalId, fechaDesde, fechaHasta),
            this.ventasPorPeriodo(sucursalId, fechaDesde, fechaHasta),
            this.productosMasVendidos(sucursalId, fechaDesde, fechaHasta, 50),
        ]);
        const workbook = new ExcelJS.Workbook();
        workbook.creator = 'POS Restaurante Guatemala';
        workbook.created = new Date();
        const wsResumen = workbook.addWorksheet('Resumen');
        wsResumen.columns = [
            { header: 'Indicador', key: 'indicador', width: 36 },
            { header: 'Valor', key: 'valor', width: 22 },
        ];
        wsResumen.getRow(1).font = { bold: true };
        wsResumen.addRows([
            { indicador: 'Sucursal', valor: sucursal?.nombre ?? '' },
            { indicador: 'Período', valor: `${resumen.periodo.fechaDesde} a ${resumen.periodo.fechaHasta}` },
            { indicador: 'Cantidad de Ventas', valor: resumen.kpis.cantidadVentas },
            { indicador: 'Cantidad de Anuladas', valor: resumen.kpis.cantidadAnuladas },
            { indicador: 'Total Anulado (GTQ)', valor: resumen.kpis.totalAnulado },
            { indicador: 'Ingresos Totales (GTQ)', valor: resumen.kpis.ingresosTotales },
            { indicador: 'Ingresos por Envío a Domicilio (GTQ)', valor: resumen.kpis.ingresosEnvioDomicilio },
            { indicador: 'Por cobrar informativo (cantidad)', valor: resumen.porCobrar?.cantidad ?? 0 },
            { indicador: 'Por cobrar informativo (GTQ)', valor: resumen.porCobrar?.monto ?? 0 },
            { indicador: 'Base Imponible sin IVA (GTQ)', valor: resumen.kpis.subtotalSinIva },
            { indicador: 'IVA 12% Incluido (GTQ)', valor: resumen.kpis.ivaTotal },
            { indicador: 'Costo por Recetas (GTQ)', valor: resumen.kpis.costoRecetasTotal },
            { indicador: 'Costo por Mermas (GTQ)', valor: resumen.kpis.costoMermasTotal },
            { indicador: 'Ganancia antes de salarios y otros gastos (GTQ)', valor: resumen.kpis.utilidadBruta },
            { indicador: 'Compras del período (GTQ)', valor: resumen.kpis.totalCompras },
            { indicador: 'Inventario actual al costo (GTQ)', valor: resumen.kpis.valorInventarioActual },
            { indicador: 'Insumos con existencia y costo pendiente', valor: resumen.kpis.insumosConStockSinCosto },
            { indicador: 'Margen Bruto (%)', valor: resumen.kpis.margenBrutoPct },
            { indicador: 'Ticket Promedio (GTQ)', valor: resumen.kpis.ticketPromedio },
            { indicador: 'Ventas Efectivo (GTQ)', valor: resumen.porMetodoPago.EFECTIVO?.total ?? 0 },
            { indicador: 'Ventas Tarjeta (GTQ)', valor: resumen.porMetodoPago.TARJETA?.total ?? 0 },
        ]);
        const wsSerie = workbook.addWorksheet('Ventas por Día');
        wsSerie.columns = [
            { header: 'Fecha', key: 'fecha', width: 16 },
            { header: 'Cantidad Ventas', key: 'cantidadVentas', width: 18 },
            { header: 'Ingresos (Q)', key: 'ingresos', width: 18 },
            { header: 'Ventas sin IVA (Q)', key: 'ingresosSinIva', width: 20 },
            { header: 'Costo Recetas (Q)', key: 'costos', width: 18 },
            { header: 'Mermas (Q)', key: 'mermas', width: 18 },
            { header: 'Utilidad (Q)', key: 'utilidad', width: 18 },
        ];
        wsSerie.getRow(1).font = { bold: true };
        wsSerie.addRows(serie);
        const wsTop = workbook.addWorksheet('Productos Más Vendidos');
        wsTop.columns = [
            { header: 'Platillo', key: 'nombre', width: 34 },
            { header: 'Unidades', key: 'cantidadVendida', width: 14 },
            { header: 'Ingresos (Q)', key: 'ingresos', width: 16 },
            { header: 'Costo Receta (Q)', key: 'costoTotal', width: 18 },
            { header: 'Utilidad (Q)', key: 'utilidad', width: 16 },
        ];
        wsTop.getRow(1).font = { bold: true };
        wsTop.addRows(topProductos);
        const arrayBuffer = await workbook.xlsx.writeBuffer();
        return Buffer.from(arrayBuffer);
    }
}

module.exports = { ReportesService };
