const { round2 } = require('./tax');
const {
  REGLAS_PERSONALIZACION,
  calcularPrecioBebidaCombo,
  clasificarBebidaCombo,
  platilloTienePapas,
} = require('./personalizacionPlatillo');

const TIPOS_RECARGO_DOMICILIO = Object.freeze({
  PORCENTAJE: 'PORCENTAJE',
  MONTO_FIJO: 'MONTO_FIJO',
});

const PASOS_REDONDEO_RECARGO = Object.freeze([0, 0.25, 0.5, 1]);

const DEFAULT_RECARGO_DOMICILIO = Object.freeze({
  activo: false,
  tipo: TIPOS_RECARGO_DOMICILIO.PORCENTAJE,
  valor: 0,
  redondeoA: 0,
  aplicaAMenusEspeciales: true,
});

/**
 * Normaliza una configuración de recargo a domicilio (desde modelo Sequelize o literal)
 * en un objeto plano con números válidos.
 */
function normalizarConfigRecargo(config) {
  if (!config) {
    return { ...DEFAULT_RECARGO_DOMICILIO };
  }
  const tipo = config.tipo === TIPOS_RECARGO_DOMICILIO.MONTO_FIJO
    ? TIPOS_RECARGO_DOMICILIO.MONTO_FIJO
    : TIPOS_RECARGO_DOMICILIO.PORCENTAJE;
  const valor = Number.isFinite(Number(config.valor)) ? Math.max(0, round2(Number(config.valor))) : 0;
  const rawPaso = Number(config.redondeoA ?? config.redondeo_a ?? 0);
  const redondeoA = PASOS_REDONDEO_RECARGO.includes(rawPaso) ? rawPaso : 0;
  const aplicaAMenusEspeciales =
    config.aplicaAMenusEspeciales ?? config.aplica_a_menus_especiales ?? true;

  return {
    activo: Boolean(config.activo),
    tipo,
    valor,
    redondeoA,
    aplicaAMenusEspeciales: Boolean(aplicaAMenusEspeciales),
  };
}

/**
 * Indica si una configuración de recargo realmente modifica precios.
 */
function esRecargoActivo(config) {
  const norm = normalizarConfigRecargo(config);
  return norm.activo && norm.valor > 0;
}

/**
 * Redondeo "half-up" al múltiplo más cercano del paso indicado (0.25, 0.50 o 1.00).
 * Usa un pequeño epsilon (1e-9) para mitigar inexactitudes binarias IEEE-754 en mitades exactas.
 */
function redondearAlPasoMasCercano(monto, paso) {
  if (!(paso > 0)) return round2(monto);
  const unidades = Math.floor(monto / paso + 0.5 + 1e-9);
  return round2(unidades * paso);
}

/**
 * Calcula el precio unitario final para servicio a domicilio (tipoEntrega = 'DELIVERY')
 * a partir del precio base y la configuración de recargo de la sucursal.
 *
 * Reglas:
 * - Si el precio base es <= 0 (ej. cortesías o sin precio), devuelve 0.
 * - Si el recargo está inactivo o su valor es 0, devuelve el precio base intacto.
 * - Si `esMenuEspecial === true` y `aplicaAMenusEspeciales === false`, devuelve el precio base intacto.
 * - Aplica porcentaje (`base * (1 + valor/100)`) o monto fijo (`base + valor`).
 * - Redondea al múltiplo más cercano (`0`, `0.25`, `0.50`, `1.00`), garantizando SIEMPRE `precioFinal >= precioBase`.
 *
 * @returns {{ precioBase: number, precioFinal: number, recargoUnitario: number }}
 */
function calcularPrecioDomicilio(precioBase, config, opciones = {}) {
  const base = round2(Number(precioBase));
  if (!Number.isFinite(base) || base <= 0) {
    return { precioBase: 0, precioFinal: 0, recargoUnitario: 0 };
  }

  const norm = normalizarConfigRecargo(config);
  if (!norm.activo || norm.valor <= 0) {
    return { precioBase: base, precioFinal: base, recargoUnitario: 0 };
  }
  if (opciones.esMenuEspecial && !norm.aplicaAMenusEspeciales) {
    return { precioBase: base, precioFinal: base, recargoUnitario: 0 };
  }

  const bruto =
    norm.tipo === TIPOS_RECARGO_DOMICILIO.PORCENTAJE
      ? base * (1 + norm.valor / 100)
      : base + norm.valor;

  const redondeado = norm.redondeoA > 0
    ? redondearAlPasoMasCercano(bruto, norm.redondeoA)
    : round2(bruto);

  // Nunca puede quedar por debajo del precio base
  const precioFinal = round2(Math.max(base, redondeado));
  const recargoUnitario = round2(precioFinal - base);

  return {
    precioBase: base,
    precioFinal,
    recargoUnitario,
  };
}

/**
 * Calcula los precios de domicilio ya resueltos en servidor para un platillo del catálogo
 * (incluyendo variantes Papotas y Bebida en combo cuando correspondan) para que el frontend
 * nunca duplique fórmulas de recargo.
 */
function calcularPreciosDomicilioPlatillo(platillo, precioVigente, config, esEspecialHoy = false) {
  const norm = normalizarConfigRecargo(config);
  if (!norm.activo || norm.valor <= 0) return {};

  const opts = { esMenuEspecial: Boolean(esEspecialHoy) };
  const principal = calcularPrecioDomicilio(precioVigente, norm, opts);
  const campos = {
    precioDomicilio: principal.precioFinal,
  };

  if (platilloTienePapas(platillo)) {
    const basePapotas = round2(Number(precioVigente) + REGLAS_PERSONALIZACION.EXTRA_PAPOTAS_Q);
    campos.precioPapotasDomicilio = calcularPrecioDomicilio(basePapotas, norm, opts).precioFinal;
  }

  const tipoBebida = clasificarBebidaCombo(platillo);
  if (tipoBebida) {
    const baseCombo = calcularPrecioBebidaCombo(precioVigente, tipoBebida);
    campos.precioComboDomicilio = calcularPrecioDomicilio(baseCombo, norm, opts).precioFinal;
  }

  return campos;
}

module.exports = {
  TIPOS_RECARGO_DOMICILIO,
  PASOS_REDONDEO_RECARGO,
  DEFAULT_RECARGO_DOMICILIO,
  normalizarConfigRecargo,
  esRecargoActivo,
  calcularPrecioDomicilio,
  calcularPreciosDomicilioPlatillo,
};
