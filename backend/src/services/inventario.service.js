const { Op, QueryTypes, col, fn, where: comparar } = require('sequelize');
const { ACCIONES_AUDITORIA, CODIGOS_MOTIVO_AUDITORIA } = require('../config/constants');
const { sequelize, withTransaction } = require('../config/database');
const { CajaSesion, Compra, CompraDetalle, EstadoCaja, Ingrediente, InventarioMovimiento, Proveedor, TipoMovimientoInventario, Usuario } = require('../models');
const { BadRequestError, NotFoundError } = require('../shared/errors/AppError');
const { AuditService } = require('../shared/services/audit.service');
const { UnitConversionService } = require('../shared/services/unitConversion.service');
const { normalizarCodigoMotivo, validarMotivoObligatorio } = require('../shared/utils/auditoriaSeveridad');
const { endOfDayInTimezone, startOfDayInTimezone } = require('../shared/utils/dates');
const { patronContiene } = require('../shared/utils/busqueda');
const { buildPaginationMeta, parsePagination } = require('../shared/utils/pagination');
const { round2, round4 } = require('../shared/utils/tax');
const { exigirTurnoVigente } = require('../shared/utils/cajaVigencia');
const { prepararDetalleCompra } = require('./inventario-compras');
class InventarioService {
    static enrichIngrediente(ing) {
        const plain = ing.get({ plain: true });
        const stockActualOz = Number(ing.stockActualOz);
        const stockMinimoOz = Number(ing.stockMinimoOz);
        const costoPromedioOz = Number(ing.costoPromedioOz);
        return {
            ...plain,
            stockActualOz,
            stockActualLb: UnitConversionService.ozToLb(stockActualOz),
            stockMinimoOz,
            stockMinimoLb: UnitConversionService.ozToLb(stockMinimoOz),
            costoPromedioOz,
            ozPorUnidad: ing.ozPorUnidad === null ? null : Number(ing.ozPorUnidad),
            costoPromedioLb: UnitConversionService.costPerOzToPricePerLb(costoPromedioOz),
            bajoStock: stockActualOz <= stockMinimoOz,
        };
    }
    static async listarIngredientes(sucursalId, search, opciones = {}) {
        const paginacion = opciones.page === undefined ? null : parsePagination(opciones.page, 15, 15);
        const where = {
            sucursalId,
            activo: true,
            ...(search
                ? {
                    [Op.or]: [
                        { nombre: { [Op.iLike]: patronContiene(search) } },
                        { codigo: { [Op.iLike]: patronContiene(search) } },
                        { '$proveedor.nombre$': { [Op.iLike]: patronContiene(search) } },
                    ],
                }
                : {}),
            ...(opciones.soloNegativos
                ? { stockActualOz: { [Op.lt]: 0 } }
                : opciones.porReponer
                    ? {
                        [Op.and]: comparar(col('Ingrediente.stock_actual_oz'), Op.lte, col('Ingrediente.stock_minimo_oz')),
                    }
                    : {}),
        };
        const consulta = {
            where,
            order: opciones.soloNegativos
                ? [['stockActualOz', 'ASC'], ['nombre', 'ASC'], ['id', 'ASC']]
                : [['nombre', 'ASC'], ['id', 'ASC']],
            include: [{ model: Proveedor, as: 'proveedor', attributes: ['id', 'nombre', 'telefono'] }],
        };
        if (paginacion) {
            const { rows, count } = await Ingrediente.findAndCountAll({
                ...consulta, limit: paginacion.limit, offset: paginacion.skip,
            });
            return {
                data: rows.map((i) => this.enrichIngrediente(i)),
                meta: buildPaginationMeta(count, paginacion.page, paginacion.limit),
            };
        }
        const ingredientes = await Ingrediente.findAll(consulta);
        return ingredientes.map((i) => this.enrichIngrediente(i));
    }
    static async obtenerAlertas(sucursalId) {
        return this.listarIngredientes(sucursalId, undefined, { porReponer: true });
    }
    /**
     * Lista todos los ingredientes activos con saldo negativo (`stock_actual_oz < 0`) ordenados
     * por mayor déficit primero, junto con el resumen agregado en onzas y libras.
     */
    static async obtenerEnNegativo(sucursalId) {
        const ingredientes = await Ingrediente.findAll({
            where: {
                sucursalId,
                activo: true,
                stockActualOz: { [Op.lt]: 0 },
            },
            order: [['stockActualOz', 'ASC'], ['nombre', 'ASC'], ['id', 'ASC']],
            include: [{ model: Proveedor, as: 'proveedor', attributes: ['id', 'nombre', 'telefono'] }],
        });
        const totales = { oz: 0, ml: 0 };
        const items = ingredientes.map((ing) => {
            const base = this.enrichIngrediente(ing);
            const deficitOz = round4(Math.abs(base.stockActualOz));
            const unidad = UnitConversionService.unidadBasePara(ing.unidadBase);
            totales[unidad] = round4(totales[unidad] + deficitOz);
            return {
                ...base,
                deficitOz,
                deficitLb: unidad === 'oz' ? UnitConversionService.ozToLb(deficitOz) : 0,
            };
        });
        return {
            items,
            resumen: {
                cantidadIngredientes: items.length,
                totalDeficitOz: totales.oz, totalDeficitLb: UnitConversionService.ozToLb(totales.oz), totalDeficitMl: totales.ml,
            },
        };
    }
    static async crearIngrediente(user, input, clientMeta) {
        return withTransaction(async (tx) => {
            const unidadBase = UnitConversionService.unidadBasePara(input.unidadStockMinimo);
            const esVolumen = unidadBase === 'ml';
            const unidadMayor = esVolumen ? 'l' : 'lb';
            const stockMinimoOz = UnitConversionService.toBaseOz(input.stockMinimo, input.unidadStockMinimo, unidadBase);
            const stockInicialOz = input.stockInicial
                ? UnitConversionService.toMovimientoOz(input.stockInicial, input.unidadStockInicial ?? unidadMayor, false, unidadBase)
                : 0;
            UnitConversionService.validarSaldoOz(stockMinimoOz);
            const factor = UnitConversionService.factorUnidad(unidadMayor);
            const costoPromedioOz = round4((esVolumen ? input.precioPorLitro : input.precioPorLb) / factor);
            if (!(costoPromedioOz > 0)) throw new BadRequestError(`Indica un costo válido por ${esVolumen ? 'litro' : 'libra'}`);
            if (esVolumen ? input.piezasPorLibra : input.piezasPorLitro) throw new BadRequestError('La medida por pieza no corresponde al ingrediente');
            const piezas = esVolumen ? input.piezasPorLitro : input.piezasPorLibra;
            const ozPorUnidad = piezas ? Number((factor / piezas).toFixed(8)) : null;
            const ingrediente = await Ingrediente.create({
                sucursalId: user.sucursalId,
                proveedorId: input.proveedorId ?? null,
                codigo: input.codigo.trim().toUpperCase(),
                nombre: input.nombre.trim(),
                unidadBase,
                stockActualOz: stockInicialOz,
                stockMinimoOz,
                costoPromedioOz,
                ozPorUnidad,
            }, { transaction: tx });
            if (stockInicialOz > 0) {
                await InventarioMovimiento.create({
                    sucursalId: user.sucursalId,
                    ingredienteId: ingrediente.id,
                    usuarioId: user.id,
                    tipo: TipoMovimientoInventario.AJUSTE_MANUAL,
                    cantidadOz: stockInicialOz,
                    stockAnteriorOz: 0,
                    stockNuevoOz: stockInicialOz,
                    costoUnitarioOz: costoPromedioOz,
                    referenciaTipo: 'CREACION',
                    referenciaId: ingrediente.id,
                    motivo: 'Existencia inicial al registrar ingrediente',
                }, { transaction: tx });
            }
            await AuditService.registrarEvento({ user, clientMeta }, {
                accion: ACCIONES_AUDITORIA.AJUSTE_INVENTARIO,
                entidad: 'Ingrediente',
                entidadId: ingrediente.id,
                valorAnterior: null,
                valorNuevo: {
                    codigo: ingrediente.codigo,
                    nombre: ingrediente.nombre,
                    stockActualOz: stockInicialOz,
                    stockMinimoOz,
                    costoPromedioOz,
                    piezasPorLibra: input.piezasPorLibra ?? null,
                    piezasPorLitro: input.piezasPorLitro ?? null,
                },
                codigoMotivo: CODIGOS_MOTIVO_AUDITORIA.AJUSTE_DE_CONTEO,
                motivo: 'Creación de ingrediente',
                impactoFinanciero: round2(stockInicialOz * costoPromedioOz),
            }, tx);
            const conProveedor = await Ingrediente.findByPk(ingrediente.id, {
                include: [{ model: Proveedor, as: 'proveedor', attributes: ['id', 'nombre'] }],
                transaction: tx,
            });
            return this.enrichIngrediente(conProveedor ?? ingrediente);
        });
    }
    static async actualizarIngrediente(user, ingredienteId, input, clientMeta) {
        return withTransaction(async (tx) => {
            const actual = await Ingrediente.findOne({
                where: { id: ingredienteId, sucursalId: user.sucursalId },
                transaction: tx,
            });
            if (!actual) {
                throw new NotFoundError('Ingrediente no encontrado');
            }
            const prevNombre = actual.nombre;
            const prevStockMinimoOz = Number(actual.stockMinimoOz);
            const prevProveedorId = actual.proveedorId;
            const nuevoStockMinimoOz = input.stockMinimo !== undefined
                ? UnitConversionService.toBaseOz(input.stockMinimo, input.unidadStockMinimo ?? actual.unidadBase,
                    UnitConversionService.unidadBasePara(actual.unidadBase))
                : prevStockMinimoOz;
            UnitConversionService.validarSaldoOz(nuevoStockMinimoOz);
            await actual.update({
                nombre: input.nombre ? input.nombre.trim() : actual.nombre,
                proveedorId: input.proveedorId !== undefined ? input.proveedorId : actual.proveedorId,
                stockMinimoOz: nuevoStockMinimoOz,
                activo: input.activo ?? actual.activo,
            }, { transaction: tx });
            await AuditService.registrarEvento({ user, clientMeta }, {
                accion: ACCIONES_AUDITORIA.AJUSTE_INVENTARIO,
                entidad: 'Ingrediente',
                entidadId: ingredienteId,
                valorAnterior: {
                    nombre: prevNombre,
                    stockMinimoOz: prevStockMinimoOz,
                    proveedorId: prevProveedorId,
                },
                valorNuevo: {
                    nombre: actual.nombre,
                    stockMinimoOz: Number(actual.stockMinimoOz),
                    proveedorId: actual.proveedorId,
                },
                codigoMotivo: CODIGOS_MOTIVO_AUDITORIA.GESTION_CATALOGO,
                motivo: 'Actualización de ficha de ingrediente',
                impactoFinanciero: 0,
            }, tx);
            const actualizado = await Ingrediente.findByPk(ingredienteId, {
                include: [{ model: Proveedor, as: 'proveedor', attributes: ['id', 'nombre'] }],
                transaction: tx,
            });
            return this.enrichIngrediente(actualizado ?? actual);
        });
    }
    static async ajustarStock(user, ingredienteId, input, clientMeta) {
        return withTransaction(async (tx) => {
            // Bloqueo FOR UPDATE sobre la fila del ingrediente
            const ingrediente = await Ingrediente.findOne({
                where: { id: ingredienteId, sucursalId: user.sucursalId, activo: true },
                lock: tx.LOCK.UPDATE,
                transaction: tx,
            });
            if (!ingrediente) {
                throw new NotFoundError('Ingrediente no encontrado');
            }
            const base = UnitConversionService.unidadBasePara(ingrediente.unidadBase);
            const esConteo = input.tipoAjuste === 'CONTEO';
            const stockAnteriorOz = Number(ingrediente.stockActualOz);
            const cantidadOz = esConteo
                ? UnitConversionService.toBaseOz(input.cantidad, input.unidad, base)
                : UnitConversionService.toMovimientoOz(input.cantidad, input.unidad, false, base);
            const deltaOz = round4(esConteo ? cantidadOz - stockAnteriorOz : input.tipoAjuste === 'ENTRADA' ? cantidadOz : -cantidadOz);
            if (deltaOz === 0) return { ingrediente: this.enrichIngrediente(ingrediente), movimiento: null };
            if (deltaOz > 0 && Number(ingrediente.costoPromedioOz) <= 0) {
                throw new BadRequestError('Registra una compra con costo antes de agregar existencias por ajuste');
            }
            const stockNuevoOz = round4(stockAnteriorOz + deltaOz);
            if (deltaOz < 0 && stockNuevoOz < 0) {
                throw new BadRequestError(`El ajuste dejaría el stock negativo (disponible: ${stockAnteriorOz} ${base})`);
            }
            UnitConversionService.validarSaldoOz(stockNuevoOz, true);
            await ingrediente.update({ stockActualOz: stockNuevoOz }, { transaction: tx });
            const movimiento = await InventarioMovimiento.create({
                sucursalId: user.sucursalId,
                ingredienteId,
                usuarioId: user.id,
                tipo: TipoMovimientoInventario.AJUSTE_MANUAL,
                cantidadOz: deltaOz,
                stockAnteriorOz,
                stockNuevoOz,
                costoUnitarioOz: Number(ingrediente.costoPromedioOz),
                referenciaTipo: 'AJUSTE',
                motivo: `${input.motivo.trim()} (${input.cantidad} ${input.unidad} = ${cantidadOz} ${base})`,
            }, { transaction: tx });
            const motivoAjuste = input.motivo.trim();
            const codigoMotivo = normalizarCodigoMotivo(
                input.codigoMotivo,
                CODIGOS_MOTIVO_AUDITORIA.AJUSTE_DE_CONTEO,
            );
            validarMotivoObligatorio(ACCIONES_AUDITORIA.AJUSTE_INVENTARIO, motivoAjuste, codigoMotivo);
            const cajaAbierta = await CajaSesion.findOne({
                where: { sucursalId: user.sucursalId, estado: EstadoCaja.ABIERTA },
                attributes: ['id'],
                transaction: tx,
            });
            const impactoFinanciero = round2(deltaOz * Number(ingrediente.costoPromedioOz));
            const repeticionesEnTurno = await AuditService.contarRepeticionesEnTurno({
                sucursalId: user.sucursalId,
                usuarioId: user.id,
                cajaSesionId: cajaAbierta?.id ?? null,
                accion: ACCIONES_AUDITORIA.AJUSTE_INVENTARIO,
            }, tx);
            await AuditService.registrarEvento({
                user,
                clientMeta,
                cajaSesionId: cajaAbierta?.id ?? null,
            }, {
                accion: ACCIONES_AUDITORIA.AJUSTE_INVENTARIO,
                entidad: 'Ingrediente',
                entidadId: ingredienteId,
                valorAnterior: {
                    nombre: ingrediente.nombre,
                    stockActualOz: stockAnteriorOz,
                    stockActualLb: UnitConversionService.ozToLb(stockAnteriorOz),
                },
                valorNuevo: {
                    nombre: ingrediente.nombre,
                    stockActualOz: stockNuevoOz,
                    stockActualLb: UnitConversionService.ozToLb(stockNuevoOz),
                    tipoAjuste: input.tipoAjuste,
                    cantidadOriginal: `${input.cantidad} ${input.unidad}`,
                    impactoFinanciero,
                },
                codigoMotivo,
                motivo: motivoAjuste,
                impactoFinanciero,
                repeticionesEnTurno,
            }, tx);
            return {
                ingrediente: this.enrichIngrediente(ingrediente),
                movimiento: {
                    ...movimiento.get({ plain: true }),
                    cantidadOz: Number(movimiento.cantidadOz),
                    stockAnteriorOz: Number(movimiento.stockAnteriorOz),
                    stockNuevoOz: Number(movimiento.stockNuevoOz),
                    costoUnitarioOz: Number(movimiento.costoUnitarioOz),
                },
            };
        });
    }
    static async listarProveedores(sucursalId, soloSelector = false) {
        if (soloSelector) {
            return Proveedor.findAll({
                where: { sucursalId, activo: true },
                attributes: ['id', 'nombre'],
                order: [['nombre', 'ASC']],
            });
        }
        const [proveedores, ingCounts, compCounts] = await Promise.all([
            Proveedor.findAll({
                where: { sucursalId, activo: true },
                order: [['nombre', 'ASC']],
            }),
            Ingrediente.findAll({
                where: { sucursalId, proveedorId: { [Op.ne]: null } },
                attributes: ['proveedorId', [fn('COUNT', col('id')), 'cnt']],
                group: ['proveedorId'],
                raw: true,
            }),
            Compra.findAll({
                where: { sucursalId },
                attributes: ['proveedorId', [fn('COUNT', col('id')), 'cnt']],
                group: ['proveedorId'],
                raw: true,
            }),
        ]);
        const ingMap = new Map(ingCounts.map((i) => [Number(i.proveedorId), Number(i.cnt)]));
        const compMap = new Map(compCounts.map((c) => [Number(c.proveedorId), Number(c.cnt)]));
        return proveedores.map((p) => ({
            ...p.get({ plain: true }),
            _count: {
                ingredientes: ingMap.get(p.id) ?? 0,
                compras: compMap.get(p.id) ?? 0,
            },
        }));
    }
    static async crearProveedor(sucursalId, input) {
        const proveedor = await Proveedor.create({
            sucursalId,
            nombre: input.nombre.trim(),
            nit: input.nit?.trim() || null,
            telefono: input.telefono?.trim() || null,
            email: input.email?.trim() || null,
            contacto: input.contacto?.trim() || null,
        });
        return proveedor.get({ plain: true });
    }
    static async actualizarProveedor(sucursalId, id, input) {
        const existente = await Proveedor.findOne({ where: { id, sucursalId } });
        if (!existente) {
            throw new NotFoundError('Proveedor no encontrado');
        }
        await existente.update({
            nombre: input.nombre ? input.nombre.trim() : existente.nombre,
            nit: input.nit !== undefined ? input.nit.trim() || null : existente.nit,
            telefono: input.telefono !== undefined ? input.telefono.trim() || null : existente.telefono,
            email: input.email !== undefined ? input.email.trim() || null : existente.email,
            contacto: input.contacto !== undefined ? input.contacto.trim() || null : existente.contacto,
        });
        return existente.get({ plain: true });
    }
    /**
     * REGLA DE NEGOCIO:
     * Las compras se registran en libras u onzas y opcionalmente se cuentan las piezas del lote,
     * bloqueando ingredientes en orden ascendente (FOR UPDATE), recalculando costo promedio ponderado por onza
     * y registrando entradas en Kardex.
     */
    static async registrarCompra(user, input, clientMeta, transaction) {
        const registrar = async (tx) => {
            if (user.rolCodigo === 'CAJERO') {
                const turno = await CajaSesion.findOne({
                    where: { sucursalId: user.sucursalId, estado: EstadoCaja.ABIERTA },
                    attributes: ['fechaApertura'],
                    lock: tx.LOCK.UPDATE,
                    transaction: tx,
                });
                if (turno) exigirTurnoVigente(turno);
            }
            const proveedor = await Proveedor.findOne({
                where: { id: input.proveedorId, sucursalId: user.sucursalId, activo: true },
                transaction: tx,
            });
            if (!proveedor) {
                throw new NotFoundError('Proveedor no encontrado');
            }
            const sortedIds = Array.from(new Set(input.items.map((i) => i.ingredienteId))).sort((a, b) => a - b);
            // Bloqueo pesimista ordenado por ID para evitar condiciones de carrera con ventas concurrentes
            const bloqueados = await sequelize.query(`SELECT id, stock_actual_oz, costo_promedio_oz, oz_por_unidad, unidad_base
         FROM ingredientes
         WHERE id IN (:ids) AND sucursal_id = :sucursalId AND activo = true
         ORDER BY id ASC
         FOR UPDATE`, {
                replacements: { ids: sortedIds, sucursalId: user.sucursalId },
                type: QueryTypes.SELECT,
                transaction: tx,
            });
            const estadoIngMap = new Map(bloqueados.map((b) => [
                b.id,
                { stockOz: Number(b.stock_actual_oz), costoOz: Number(b.costo_promedio_oz), ozPorUnidad: Number(b.oz_por_unidad) || null, base: UnitConversionService.unidadBasePara(b.unidad_base) },
            ]));
            let totalCompra = 0;
            const detallesPreparados = [];
            for (const item of input.items) {
                if (!estadoIngMap.has(item.ingredienteId)) {
                    throw new NotFoundError(`Ingrediente ID ${item.ingredienteId} no encontrado`);
                }
                const detalle = prepararDetalleCompra(item, estadoIngMap.get(item.ingredienteId).base);
                totalCompra = round2(totalCompra + detalle.subtotal);
                if (totalCompra > 9999999999.99) {
                    throw new BadRequestError('El total de la compra excede el máximo permitido');
                }
                detallesPreparados.push(detalle);
            }
            const compra = await Compra.create({
                sucursalId: user.sucursalId,
                proveedorId: proveedor.id,
                usuarioId: user.id,
                numeroDocumento: input.numeroDocumento?.trim() || null,
                total: totalCompra,
                observaciones: input.observaciones?.trim() || null,
            }, { transaction: tx });
            await CompraDetalle.bulkCreate(detallesPreparados.map((d) => ({ compraId: compra.id, ...d })), { transaction: tx });
            // Actualizar existencias (en oz), costo promedio ponderado por oz y Kardex
            for (const det of detallesPreparados) {
                const estado = estadoIngMap.get(det.ingredienteId);
                const stockAnteriorOz = estado.stockOz;
                const costoAnteriorOz = estado.costoOz;
                const stockNuevoOz = round4(stockAnteriorOz + det.cantidadOz);
                if (estado.ozPorUnidad && !det.cantidadUnidades) {
                    throw new BadRequestError('Indica cuántas piezas recibiste para el ingrediente que se controla por unidades');
                }
                if (det.cantidadUnidades) {
                    const ozPorPiezaLote = det.cantidadOz / det.cantidadUnidades;
                    if (ozPorPiezaLote < 0.0001) {
                        throw new BadRequestError('Verifica que el peso y la cantidad de piezas del lote sean correctos');
                    }
                    estado.ozPorUnidad = estado.ozPorUnidad && stockAnteriorOz > 0
                        ? stockNuevoOz / (stockAnteriorOz / estado.ozPorUnidad + det.cantidadUnidades)
                        : ozPorPiezaLote;
                }
                UnitConversionService.validarSaldoOz(stockNuevoOz, true);
                // Si el stock anterior era <= 0 (en negativo por ventas previas sin stock), no se ponderan
                // unidades negativas: el costo promedio adopta directamente el costo de la compra nueva.
                const nuevoCostoPromedioOz = stockAnteriorOz > 0 && stockNuevoOz > 0
                    ? round4((stockAnteriorOz * costoAnteriorOz + det.cantidadOz * det.costoPorOz) / stockNuevoOz)
                    : det.costoPorOz;
                estado.stockOz = stockNuevoOz;
                estado.costoOz = nuevoCostoPromedioOz;
                det.stockAnteriorOz = stockAnteriorOz;
                det.stockNuevoOz = stockNuevoOz;
                det.costoPromedioAnteriorOz = costoAnteriorOz;
                det.costoPromedioNuevoOz = nuevoCostoPromedioOz;
                await Ingrediente.update({
                    stockActualOz: stockNuevoOz,
                    costoPromedioOz: nuevoCostoPromedioOz,
                    ozPorUnidad: estado.ozPorUnidad,
                }, { where: { id: det.ingredienteId }, transaction: tx });
                await InventarioMovimiento.create({
                    sucursalId: user.sucursalId,
                    ingredienteId: det.ingredienteId,
                    usuarioId: user.id,
                    tipo: TipoMovimientoInventario.ENTRADA_COMPRA,
                    cantidadOz: det.cantidadOz,
                    stockAnteriorOz,
                    stockNuevoOz,
                    costoUnitarioOz: det.costoPorOz,
                    referenciaTipo: 'COMPRA',
                    referenciaId: compra.id,
                    motivo: `Compra #${compra.id} (${det.cantidad} ${det.unidad} @ Q ${det.costoUnitario.toFixed(2)}/${det.unidad})${det.cantidadUnidades ? ` · ${det.cantidadUnidades} piezas` : ''}`,
                }, { transaction: tx });
            }
            await AuditService.registrarEvento({ user, clientMeta }, {
                accion: ACCIONES_AUDITORIA.COMPRA_INVENTARIO,
                entidad: 'Compra',
                entidadId: compra.id,
                valorAnterior: {
                    items: detallesPreparados.map((d) => ({
                        ingredienteId: d.ingredienteId,
                        stockAnteriorOz: d.stockAnteriorOz,
                        costoPromedioAnteriorOz: d.costoPromedioAnteriorOz,
                    })),
                },
                valorNuevo: {
                    proveedor: proveedor.nombre,
                    numeroDocumento: compra.numeroDocumento,
                    total: totalCompra,
                    items: detallesPreparados.map((d) => ({
                        ingredienteId: d.ingredienteId,
                        cantidadLb: d.cantidadLb,
                        cantidadOz: d.cantidadOz,
                        cantidadUnidades: d.cantidadUnidades,
                        precioPorLb: d.precioPorLb,
                        unidadOriginal: d.unidad,
                        cantidadOriginal: d.cantidad,
                        costoUnitarioOriginal: d.costoUnitario,
                        stockAnteriorOz: d.stockAnteriorOz,
                        stockNuevoOz: d.stockNuevoOz,
                        costoPromedioAnteriorOz: d.costoPromedioAnteriorOz,
                        costoPromedioNuevoOz: d.costoPromedioNuevoOz,
                    })),
                },
                motivo: compra.observaciones || `Compra #${compra.id} a ${proveedor.nombre}`,
                impactoFinanciero: round2(-totalCompra),
            }, tx);
            const compraCompleta = await Compra.findByPk(compra.id, {
                include: [
                    { model: Proveedor, as: 'proveedor', attributes: ['id', 'nombre'] },
                    {
                        model: CompraDetalle,
                        as: 'detalles',
                        include: [{ model: Ingrediente, as: 'ingrediente', attributes: ['id', 'codigo', 'nombre'] }],
                    },
                ],
                transaction: tx,
            });
            return (compraCompleta ?? compra).get({ plain: true });
        };
        return transaction ? registrar(transaction) : withTransaction(registrar);
    }
    static async listarCompras(sucursalId, rawPage, rawLimit, usuarioDelDia) {
        const { page, limit, skip } = parsePagination(rawPage, rawLimit, 15);
        const { rows, count } = await Compra.findAndCountAll({
            where: {
                sucursalId,
                ...(usuarioDelDia ? {
                    usuarioId: usuarioDelDia,
                    fechaCompra: { [Op.between]: [startOfDayInTimezone(), endOfDayInTimezone()] },
                } : {}),
            },
            order: [['fechaCompra', 'DESC'], ['id', 'DESC']],
            offset: skip,
            limit,
            distinct: true,
            include: [
                { model: Proveedor, as: 'proveedor', attributes: ['id', 'nombre'] },
                { model: Usuario, as: 'usuario', attributes: ['id', 'nombreCompleto'] },
                {
                    model: CompraDetalle,
                    as: 'detalles',
                    include: [{ model: Ingrediente, as: 'ingrediente', attributes: ['id', 'codigo', 'nombre', 'unidadBase'] }],
                },
            ],
        });
        const items = rows.map((c) => {
            const plain = c.get({ plain: true });
            return {
                ...plain,
                total: Number(c.total),
                detalles: (plain.detalles ?? []).map((d) => ({
                    ...d,
                    cantidadLb: Number(d.cantidadLb),
                    cantidadOz: Number(d.cantidadOz),
                    precioPorLb: Number(d.precioPorLb),
                    costoPorOz: Number(d.costoPorOz),
                    subtotal: Number(d.subtotal),
                })),
            };
        });
        return { items, meta: buildPaginationMeta(count, page, limit) };
    }
    static async listarMovimientos(sucursalId, query) {
        const { page, limit, skip } = parsePagination(query.page, query.limit, 15);
        const where = { sucursalId };
        if (query.ingredienteId)
            where.ingredienteId = Number(query.ingredienteId);
        if (query.tipo)
            where.tipo = query.tipo;
        if (query.fechaDesde || query.fechaHasta) {
            const rango = {};
            if (query.fechaDesde)
                rango[Op.gte] = startOfDayInTimezone(query.fechaDesde);
            if (query.fechaHasta)
                rango[Op.lte] = endOfDayInTimezone(query.fechaHasta);
            where.createdAt = rango;
        }
        const { rows, count } = await InventarioMovimiento.findAndCountAll({
            where: where,
            order: [['createdAt', 'DESC']],
            offset: skip,
            limit,
            include: [
                { model: Ingrediente, as: 'ingrediente', attributes: ['id', 'codigo', 'nombre', 'unidadBase'] },
                { model: Usuario, as: 'usuario', attributes: ['id', 'nombreCompleto'] },
            ],
        });
        return {
            items: rows.map((m) => ({
                ...m.get({ plain: true }),
                cantidadOz: Number(m.cantidadOz),
                cantidadLb: UnitConversionService.ozToLb(Number(m.cantidadOz)),
                stockAnteriorOz: Number(m.stockAnteriorOz),
                stockNuevoOz: Number(m.stockNuevoOz),
                costoUnitarioOz: Number(m.costoUnitarioOz),
            })),
            meta: buildPaginationMeta(count, page, limit),
        };
    }
}

module.exports = { InventarioService };
