const { ACCIONES_AUDITORIA, CODIGOS_MOTIVO_AUDITORIA } = require('../config/constants');
const { withTransaction } = require('../config/database');
const { Op } = require('sequelize');
const { Categoria, Ingrediente, Platillo, RecetaIngrediente } = require('../models');
const { BadRequestError, ConflictError, NotFoundError } = require('../shared/errors/AppError');
const { AuditService } = require('../shared/services/audit.service');
const { round2, round4 } = require('../shared/utils/tax');
const { cantidadRecetaOz } = require('../shared/utils/receta');

/**
 * Aislamiento por sucursal: la categoría debe ser de la sucursal del usuario (o global)
 * y todos los ingredientes de la receta deben pertenecer a su sucursal y estar activos.
 */
async function validarReferenciasSucursal(sucursalId, { categoriaId, receta }, tx) {
  if (categoriaId !== undefined) {
    const categoria = await Categoria.findOne({
      where: {
        id: categoriaId,
        activa: true,
        [Op.or]: [{ sucursalId }, { sucursalId: null }],
      },
      transaction: tx,
    });
    if (!categoria) {
      throw new NotFoundError('La categoría seleccionada no existe en esta sucursal');
    }
  }

  if (receta?.length) {
    const ids = receta.map((r) => r.ingredienteId);
    const unicos = new Set(ids);
    if (unicos.size !== ids.length) {
      throw new BadRequestError('La receta contiene ingredientes repetidos');
    }
    const ingredientes = await Ingrediente.findAll({
      where: { id: { [Op.in]: Array.from(unicos) }, sucursalId, activo: true },
      attributes: ['id', 'costoPromedioOz', 'ozPorUnidad'],
      transaction: tx,
    });
    if (ingredientes.length !== unicos.size) {
      throw new NotFoundError('Uno o más ingredientes de la receta no existen en esta sucursal');
    }
    const porId = new Map(ingredientes.map((i) => [i.id, i]));
    let costoReceta = 0;
    const normalizada = receta.map((item) => {
      const ingrediente = porId.get(item.ingredienteId);
      if (item.cantidadUnidades && !ingrediente.ozPorUnidad) {
        throw new BadRequestError('Registra primero una compra con peso y conteo de piezas para ese ingrediente');
      }
      const cantidad = round4(cantidadRecetaOz(item, ingrediente.ozPorUnidad));
      const costo = Number(ingrediente.costoPromedioOz);
      if (!(cantidad > 0 && cantidad <= 999999.9999) || !(costo > 0)) {
        throw new BadRequestError('Cada ingrediente de la receta debe tener cantidad y costo positivos');
      }
      costoReceta = round4(costoReceta + cantidad * costo);
      return { ingredienteId: item.ingredienteId, cantidadOz: cantidad, cantidadUnidades: item.cantidadUnidades ?? null };
    });
    if (round2(costoReceta) < 0.01) {
      throw new BadRequestError('El costo de la receta debe ser de al menos Q0.01 por porción');
    }
    return normalizada;
  }
  return receta;
}

/**
 * Servicio dedicado al mantenimiento de platillos, precios y recetas en onzas.
 */
class PlatillosService {
  static async crearCategoria(user, input, clientMeta) {
    return withTransaction(async (tx) => {
      const nombreLimpio = input.nombre.trim();
      const existente = await Categoria.findOne({
        where: {
          nombre: { [Op.iLike]: nombreLimpio },
          [Op.or]: [{ sucursalId: user.sucursalId }, { sucursalId: null }],
        },
        transaction: tx,
      });

      if (existente) {
        throw new ConflictError(`Ya existe una categoría llamada "${existente.nombre}"`);
      }

      let orden = input.orden;
      if (orden === undefined) {
        const maxOrden = await Categoria.max('orden', {
          where: { [Op.or]: [{ sucursalId: user.sucursalId }, { sucursalId: null }] },
          transaction: tx,
        });
        orden = Number.isFinite(Number(maxOrden)) ? Number(maxOrden) + 1 : 1;
      }

      const categoria = await Categoria.create(
        {
          sucursalId: user.sucursalId,
          nombre: nombreLimpio,
          descripcion: input.descripcion?.trim() || null,
          orden,
          activa: true,
        },
        { transaction: tx },
      );

      await AuditService.registrarEvento(
        { user, clientMeta },
        {
          accion: ACCIONES_AUDITORIA.CAMBIO_PRECIO,
          entidad: 'Categoria',
          entidadId: categoria.id,
          valorAnterior: null,
          valorNuevo: {
            nombre: categoria.nombre,
            descripcion: categoria.descripcion,
            orden: categoria.orden,
          },
          codigoMotivo: CODIGOS_MOTIVO_AUDITORIA.GESTION_CATALOGO,
          motivo: 'Creación de categoría de menú',
        },
        tx,
      );

      return categoria.get({ plain: true });
    });
  }

  static async crearPlatillo(user, input, clientMeta) {
    return withTransaction(async (tx) => {
      const receta = await validarReferenciasSucursal(user.sucursalId, input, tx);
      const precioVenta = round2(input.precioVenta);
      if (!(precioVenta >= 0.01)) throw new BadRequestError('El precio debe ser de al menos Q0.01');
      const platillo = await Platillo.create(
        {
          sucursalId: user.sucursalId,
          categoriaId: input.categoriaId,
          sku: input.sku.trim().toUpperCase(),
          nombre: input.nombre.trim(),
          descripcion: input.descripcion?.trim() || null,
          precioVenta,
          disponible: input.disponible !== false,
        },
        { transaction: tx },
      );

      if (receta?.length) {
        await RecetaIngrediente.bulkCreate(
          receta.map((r) => ({
            platilloId: platillo.id,
            ...r,
          })),
          { transaction: tx },
        );
      }

      const completo = await Platillo.findByPk(platillo.id, {
        include: [
          { model: Categoria, as: 'categoria' },
          {
            model: RecetaIngrediente,
            as: 'receta',
            include: [{ model: Ingrediente, as: 'ingrediente' }],
          },
        ],
        transaction: tx,
      });

      await AuditService.registrarEvento(
        { user, clientMeta },
        {
          accion: ACCIONES_AUDITORIA.CAMBIO_PRECIO,
          entidad: 'Platillo',
          entidadId: platillo.id,
          valorAnterior: null,
          valorNuevo: {
            sku: platillo.sku,
            nombre: platillo.nombre,
            precioVenta: Number(platillo.precioVenta),
            recetaCount: completo?.receta?.length ?? 0,
          },
          codigoMotivo: CODIGOS_MOTIVO_AUDITORIA.GESTION_CATALOGO,
          motivo: 'Creación de platillo en menú',
        },
        tx,
      );

      return (completo ?? platillo).get({ plain: true });
    });
  }

  static async actualizarPlatillo(user, platilloId, input, clientMeta) {
    return withTransaction(async (tx) => {
      // Alcance de sucursal: un platillo de otra sucursal se trata como inexistente (404)
      const actual = await Platillo.findOne({
        where: { id: platilloId, sucursalId: user.sucursalId },
        include: [{ model: RecetaIngrediente, as: 'receta' }],
        // FOR UPDATE OF solo sobre la fila del platillo (no admite el lado nullable del LEFT JOIN)
        lock: { level: tx.LOCK.UPDATE, of: Platillo },
        transaction: tx,
      });

      if (!actual) {
        throw new NotFoundError('Platillo no encontrado');
      }

      const receta = await validarReferenciasSucursal(user.sucursalId, input, tx);

      const prevNombre = actual.nombre;
      const prevDisponible = Boolean(actual.disponible);
      const precioAnterior = actual.precioVenta === null ? null : Number(actual.precioVenta);
      const precioNuevo =
        input.precioVenta !== undefined ? round2(input.precioVenta) : precioAnterior;
      if (input.precioVenta !== undefined && !(precioNuevo >= 0.01)) {
        throw new BadRequestError('El precio debe ser de al menos Q0.01');
      }
      const nuevoDisponible = precioNuevo >= 0.01 && (input.disponible ?? actual.disponible);
      const eventosTotales = Number(Boolean(input.receta))
        + Number(precioNuevo !== precioAnterior)
        + Number(nuevoDisponible !== prevDisponible);
      const correlacionId = eventosTotales > 1 ? AuditService.crearCorrelacionId() : null;

      await actual.update(
        {
          categoriaId: input.categoriaId ?? actual.categoriaId,
          nombre: input.nombre ? input.nombre.trim() : actual.nombre,
          descripcion:
            input.descripcion !== undefined ? input.descripcion.trim() || null : actual.descripcion,
          precioVenta: precioNuevo,
          disponible: nuevoDisponible,
        },
        { transaction: tx },
      );

      if (receta) {
        await RecetaIngrediente.destroy({ where: { platilloId }, transaction: tx });
        if (receta.length > 0) {
          await RecetaIngrediente.bulkCreate(
            receta.map((r) => ({
              platilloId,
              ...r,
            })),
            { transaction: tx },
          );
        }
        await AuditService.registrarEvento({ user, clientMeta, correlacionId }, {
          accion: ACCIONES_AUDITORIA.CAMBIO_RECETA,
          entidad: 'Platillo',
          entidadId: platilloId,
          valorAnterior: (actual.receta ?? []).map((r) => ({
            ingredienteId: r.ingredienteId, cantidadOz: Number(r.cantidadOz), cantidadUnidades: r.cantidadUnidades,
          })),
          valorNuevo: receta,
          codigoMotivo: CODIGOS_MOTIVO_AUDITORIA.GESTION_CATALOGO,
          motivo: input.motivo || 'Actualización de receta en menú',
        }, tx);
      }

      const actualizado = await Platillo.findByPk(platilloId, {
        include: [
          { model: Categoria, as: 'categoria' },
          {
            model: RecetaIngrediente,
            as: 'receta',
            include: [{ model: Ingrediente, as: 'ingrediente' }],
          },
        ],
        transaction: tx,
      });

      if (precioNuevo !== precioAnterior) {
        const deltaPrecio = precioAnterior !== null && precioNuevo !== null
          ? round2(precioNuevo - precioAnterior)
          : 0;
        await AuditService.registrarEvento(
          { user, clientMeta, correlacionId },
          {
            accion: ACCIONES_AUDITORIA.CAMBIO_PRECIO,
            entidad: 'Platillo',
            entidadId: platilloId,
            valorAnterior: { nombre: prevNombre, precioVenta: precioAnterior },
            valorNuevo: { nombre: actualizado?.nombre, precioVenta: precioNuevo },
            codigoMotivo: CODIGOS_MOTIVO_AUDITORIA.GESTION_CATALOGO,
            motivo: input.motivo || 'Actualización de precio en menú',
            impactoFinanciero: deltaPrecio,
          },
          tx,
        );
      }

      if (nuevoDisponible !== prevDisponible) {
        await AuditService.registrarEvento(
          { user, clientMeta, correlacionId },
          {
            accion: ACCIONES_AUDITORIA.CAMBIO_DISPONIBILIDAD_PLATILLO,
            entidad: 'Platillo',
            entidadId: platilloId,
            valorAnterior: { nombre: prevNombre, disponible: prevDisponible },
            valorNuevo: { nombre: actualizado?.nombre, disponible: nuevoDisponible },
            codigoMotivo: CODIGOS_MOTIVO_AUDITORIA.GESTION_CATALOGO,
            motivo: input.motivo || (nuevoDisponible ? 'Platillo habilitado en ventas' : 'Platillo deshabilitado en ventas'),
          },
          tx,
        );
      }

      return (actualizado ?? actual).get({ plain: true });
    });
  }
}

module.exports = { PlatillosService };
