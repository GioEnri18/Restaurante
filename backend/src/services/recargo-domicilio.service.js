const { Op } = require('sequelize');
const { ACCIONES_AUDITORIA } = require('../config/constants');
const { withTransaction } = require('../config/database');
const {
  Categoria,
  MenuEspecial,
  MenuEspecialPlatillo,
  Platillo,
  RecargoDomicilio,
  Usuario,
} = require('../models');
const { BadRequestError } = require('../shared/errors/AppError');
const { AuditService } = require('../shared/services/audit.service');
const {
  PASOS_REDONDEO_RECARGO,
  TIPOS_RECARGO_DOMICILIO,
  calcularPrecioDomicilio,
  normalizarConfigRecargo,
} = require('../shared/utils/recargoDomicilio');
const { round2 } = require('../shared/utils/tax');
const { ORDEN_PRECEDENCIA_MENU_ESPECIAL, evaluarEstadoMenuEspecial } = require('./menu.service');

function formatearRecargo(row, sucursalId) {
  const base = normalizarConfigRecargo(row);
  return {
    sucursalId,
    activo: base.activo,
    tipo: base.tipo,
    valor: base.valor,
    redondeoA: base.redondeoA,
    aplicaAMenusEspeciales: base.aplicaAMenusEspeciales,
    updatedById: row?.updatedById ?? null,
    actualizadoPor: row?.actualizadoPor
      ? {
          id: row.actualizadoPor.id,
          nombreCompleto: row.actualizadoPor.nombreCompleto,
          username: row.actualizadoPor.username,
        }
      : null,
    updatedAt: row?.updatedAt ?? null,
  };
}

function validarConfigRecargo(input) {
  const tipo = input.tipo ?? TIPOS_RECARGO_DOMICILIO.PORCENTAJE;
  if (!Object.values(TIPOS_RECARGO_DOMICILIO).includes(tipo)) {
    throw new BadRequestError('El tipo de recargo debe ser PORCENTAJE o MONTO_FIJO');
  }
  const valor = round2(Number(input.valor ?? 0));
  if (!Number.isFinite(valor) || valor < 0) {
    throw new BadRequestError('El valor del recargo no puede ser negativo');
  }
  if (tipo === TIPOS_RECARGO_DOMICILIO.PORCENTAJE && valor > 100) {
    throw new BadRequestError('El recargo porcentual no puede superar 100%');
  }
  if (tipo === TIPOS_RECARGO_DOMICILIO.MONTO_FIJO && valor > 500) {
    throw new BadRequestError('El recargo de monto fijo no puede superar Q 500.00');
  }
  const redondeoA = Number(input.redondeoA ?? 0);
  if (!PASOS_REDONDEO_RECARGO.includes(redondeoA)) {
    throw new BadRequestError('El paso de redondeo debe ser 0, 0.25, 0.50 o 1.00');
  }
  return {
    activo: Boolean(input.activo),
    tipo,
    valor,
    redondeoA,
    aplicaAMenusEspeciales: input.aplicaAMenusEspeciales ?? true,
  };
}

class RecargoDomicilioService {
  /**
   * Lee la configuración de recargo a domicilio de la sucursal.
   * Si la sucursal es nueva y aún no tiene fila, devuelve la configuración inactiva por defecto.
   */
  static async obtener(sucursalId, transaction = null) {
    const row = await RecargoDomicilio.findOne({
      where: { sucursalId },
      include: [
        {
          model: Usuario,
          as: 'actualizadoPor',
          attributes: ['id', 'nombreCompleto', 'username'],
          required: false,
        },
      ],
      ...(transaction ? { transaction } : {}),
    });
    return formatearRecargo(row, sucursalId);
  }

  /**
   * Actualiza (o crea) la configuración de recargo a domicilio de la sucursal del usuario
   * registrando auditoría `RECARGO_DOMICILIO_MODIFICADO` (severidad MEDIA).
   */
  static async actualizar(user, input, clientMeta) {
    const datos = validarConfigRecargo(input);

    return withTransaction(async (tx) => {
      const existente = await RecargoDomicilio.findOne({
        where: { sucursalId: user.sucursalId },
        lock: tx.LOCK.UPDATE,
        transaction: tx,
      });

      const valorAnterior = formatearRecargo(existente, user.sucursalId);
      const ahora = new Date();
      let guardado;

      if (existente) {
        guardado = await existente.update(
          {
            activo: datos.activo,
            tipo: datos.tipo,
            valor: datos.valor,
            redondeoA: datos.redondeoA,
            aplicaAMenusEspeciales: datos.aplicaAMenusEspeciales,
            updatedById: user.id,
            updatedAt: ahora,
          },
          { transaction: tx },
        );
      } else {
        guardado = await RecargoDomicilio.create(
          {
            sucursalId: user.sucursalId,
            activo: datos.activo,
            tipo: datos.tipo,
            valor: datos.valor,
            redondeoA: datos.redondeoA,
            aplicaAMenusEspeciales: datos.aplicaAMenusEspeciales,
            updatedById: user.id,
            updatedAt: ahora,
          },
          { transaction: tx },
        );
      }

      const resultado = await this.obtener(user.sucursalId, tx);

      await AuditService.registrarEvento(
        { user, clientMeta },
        {
          accion: ACCIONES_AUDITORIA.RECARGO_DOMICILIO_MODIFICADO,
          entidad: 'RecargoDomicilio',
          entidadId: guardado.id,
          valorAnterior: {
            activo: valorAnterior.activo,
            tipo: valorAnterior.tipo,
            valor: valorAnterior.valor,
            redondeoA: valorAnterior.redondeoA,
            aplicaAMenusEspeciales: valorAnterior.aplicaAMenusEspeciales,
          },
          valorNuevo: {
            activo: resultado.activo,
            tipo: resultado.tipo,
            valor: resultado.valor,
            redondeoA: resultado.redondeoA,
            aplicaAMenusEspeciales: resultado.aplicaAMenusEspeciales,
          },
          motivo: datos.activo
            ? `Recargo a domicilio activado (${datos.tipo === 'PORCENTAJE' ? `${datos.valor}%` : `Q ${datos.valor.toFixed(2)}`}, redondeo Q ${datos.redondeoA.toFixed(2)})`
            : 'Recargo a domicilio desactivado',
          impactoFinanciero: 0,
        },
        tx,
      );

      return resultado;
    });
  }

  /**
   * Genera una vista previa del impacto del recargo sobre una muestra de platillos activos
   * de la sucursal (sin persistir cambios).
   */
  static async previsualizar(sucursalId, configPropuesta) {
    const config = configPropuesta
      ? validarConfigRecargo(configPropuesta)
      : normalizarConfigRecargo(await this.obtener(sucursalId));

    const [platillos, menusEspeciales] = await Promise.all([
      Platillo.findAll({
        where: { sucursalId, activo: true, disponible: true, precioVenta: { [Op.gt]: 0 } },
        attributes: ['id', 'sku', 'nombre', 'precioVenta'],
        include: [{ model: Categoria, as: 'categoria', attributes: ['nombre'] }],
        order: [['nombre', 'ASC']],
        limit: 12,
      }),
      MenuEspecial.findAll({
        where: { sucursalId, activo: true },
        order: ORDEN_PRECEDENCIA_MENU_ESPECIAL,
        include: [{ model: MenuEspecialPlatillo, as: 'platillos', attributes: ['platilloId', 'precioEspecial'] }],
      }),
    ]);

    const menuActivo =
      menusEspeciales.find((m) => evaluarEstadoMenuEspecial(m).estado === 'ACTIVO_HOY') ?? null;
    const mapaEspecial = new Map();
    if (menuActivo) {
      for (const mp of menuActivo.platillos ?? []) {
        if (mp.precioEspecial !== null && mp.precioEspecial !== undefined) {
          mapaEspecial.set(mp.platilloId, round2(Number(mp.precioEspecial)));
        }
      }
    }

    const ejemplos = platillos.map((p) => {
      const esEspecialHoy = mapaEspecial.has(p.id);
      const precioBase = esEspecialHoy ? mapaEspecial.get(p.id) : round2(Number(p.precioVenta));
      const calc = calcularPrecioDomicilio(precioBase, config, { esMenuEspecial: esEspecialHoy });
      return {
        id: p.id,
        sku: p.sku,
        nombre: p.nombre,
        categoriaNombre: p.categoria?.nombre ?? '',
        esEspecialHoy,
        precioBase: calc.precioBase,
        precioDomicilio: calc.precioFinal,
        recargoUnitario: calc.recargoUnitario,
      };
    });

    return { config, ejemplos };
  }
}

module.exports = { RecargoDomicilioService };
