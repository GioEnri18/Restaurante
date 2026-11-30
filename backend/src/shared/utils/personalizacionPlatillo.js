const { BadRequestError } = require('../errors/AppError');
const { round2 } = require('./tax');

/**
 * Reglas centralizadas de personalización de platillos (papas y combos con bebida).
 * Los precios se calculan estrictamente en el servidor (nunca se confía en precios del cliente).
 */
const TIPOS_PAPAS = Object.freeze({
  FRANCESA: 'FRANCESA',
  PAPOTAS: 'PAPOTAS',
});

const REGLAS_PERSONALIZACION = Object.freeze({
  EXTRA_PAPOTAS_Q: 6,
  COMBO_BEBIDA_NATURAL_Q: 10,
  COMBO_GASEOSA_MAX_Q: 8,
  COMBO_DESCUENTO_MINIMO_Q: 2,
});

function normalizarTexto(texto) {
  return String(texto || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/**
 * Determina si un platillo admite elección de papas (A la francesa / Papotas).
 */
function platilloTienePapas(platillo) {
  const nombre = normalizarTexto(platillo?.nombre);
  if (nombre.includes('con papas') || nombre.startsWith('papas ')) return true;
  const receta = Array.isArray(platillo?.receta) ? platillo.receta : [];
  for (const r of receta) {
    const ingNombre = normalizarTexto(r?.ingrediente?.nombre || r?.ingredienteNombre);
    if (ingNombre.includes('papas para freir')) return true;
  }
  return false;
}

/**
 * Clasifica una bebida para aplicar precio especial de combo ('NATURAL' | 'GASEOSA' | null).
 */
function clasificarBebidaCombo(platillo) {
  const cat = normalizarTexto(platillo?.categoria?.nombre || platillo?.categoriaNombre);
  const nombre = normalizarTexto(platillo?.nombre);

  if (
    cat.includes('bebidas naturales') ||
    cat.includes('naturales') ||
    /^(jamaica|horchata|tamarindo)\b/.test(nombre)
  ) {
    return 'NATURAL';
  }
  if (
    cat.includes('gaseosa') ||
    cat.includes('bebida') ||
    cat.includes('refresco') ||
    /\b(lata|pet|coca-cola|pepsi|mirinda|seven|grapette|agua pura)\b/.test(nombre)
  ) {
    return 'GASEOSA';
  }
  return null;
}

/**
 * Indica si un platillo puede convertirse en combo agregando una bebida con descuento.
 */
function esPlatoElegibleParaCombo(platillo) {
  if (clasificarBebidaCombo(platillo)) return false;
  const cat = normalizarTexto(platillo?.categoria?.nombre || platillo?.categoriaNombre);
  if (cat.includes('cajitas') || cat.includes('combo')) return false;
  return true;
}

/**
 * Calcula el precio de combo de una bebida garantizando que SIEMPRE cueste menos que individual.
 */
function calcularPrecioBebidaCombo(precioRegular, tipoBebida) {
  const regular = round2(Number(precioRegular));
  if (!(regular > 0)) return 0;

  const tope =
    tipoBebida === 'NATURAL'
      ? REGLAS_PERSONALIZACION.COMBO_BEBIDA_NATURAL_Q
      : REGLAS_PERSONALIZACION.COMBO_GASEOSA_MAX_Q;

  // Siempre al menos Q2.00 menos que individual (y mínimo Q1.00)
  const conDescuentoMinimo = round2(Math.max(1, regular - REGLAS_PERSONALIZACION.COMBO_DESCUENTO_MINIMO_Q));
  return round2(Math.min(tope, conDescuentoMinimo));
}

function combinarNotasPersonalizacion(prefijos, notaOriginal) {
  const base = String(notaOriginal || '').trim();
  const partes = [...prefijos];
  if (base) {
    // Evitar duplicar si la nota ya trae alguno de los prefijos
    const baseNorm = normalizarTexto(base);
    const yaIncluido = prefijos.some((p) => baseNorm.includes(normalizarTexto(p)));
    if (!yaIncluido) {
      partes.push(base);
    } else {
      return base.slice(0, 250);
    }
  }
  const resultado = partes.filter(Boolean).join(' | ').trim();
  return resultado ? resultado.slice(0, 250) : null;
}

/**
 * Valida en conjunto el cupo anti-fraude de bebidas en combo:
 * nunca se permiten más bebidas a precio combo que platillos principales en el mismo pedido.
 */
function validarCupoBebidasCombo(items, platillosMap) {
  let platosPrincipales = 0;
  let bebidasCombo = 0;

  for (const item of items) {
    const platillo = platillosMap.get(item.platilloId);
    if (!platillo) continue;
    const cant = Number(item.cantidad || 0);
    if (item.esBebidaCombo) {
      const tipoBebida = clasificarBebidaCombo(platillo);
      if (!tipoBebida) {
        throw new BadRequestError(
          `"${platillo.nombre}" no es una bebida válida para aplicar precio de combo`,
        );
      }
      bebidasCombo += cant;
    } else if (esPlatoElegibleParaCombo(platillo)) {
      platosPrincipales += cant;
    }
  }

  if (bebidasCombo > 0 && bebidasCombo > platosPrincipales) {
    throw new BadRequestError(
      'Las bebidas a precio de combo requieren al menos un platillo principal por cada bebida en la orden',
    );
  }
}

/**
 * Resuelve el precio unitario final y las notas normalizadas de una línea de pedido
 * aplicando recargo de Papotas o precio especial de bebida en combo.
 */
function resolverPrecioYNotasItem({ item, platillo, precioBase }) {
  let precioFinal = round2(Number(precioBase));
  const prefijos = [];

  if (item.tipoPapas) {
    if (!platilloTienePapas(platillo)) {
      throw new BadRequestError(`El platillo "${platillo.nombre}" no admite selección de papas`);
    }
    if (item.tipoPapas === TIPOS_PAPAS.PAPOTAS) {
      const extra = REGLAS_PERSONALIZACION.EXTRA_PAPOTAS_Q;
      precioFinal = round2(precioFinal + extra);
      prefijos.push(`Papas: Papotas (+Q ${extra.toFixed(2)})`);
    } else if (item.tipoPapas === TIPOS_PAPAS.FRANCESA) {
      prefijos.push('Papas: A la francesa');
    }
  }

  if (item.esBebidaCombo) {
    const tipoBebida = clasificarBebidaCombo(platillo);
    if (!tipoBebida) {
      throw new BadRequestError(`"${platillo.nombre}" no admite precio de bebida en combo`);
    }
    const precioCombo = calcularPrecioBebidaCombo(precioFinal, tipoBebida);
    const ahorro = round2(Math.max(0, precioFinal - precioCombo));
    precioFinal = precioCombo;
    const etiquetaTipo = tipoBebida === 'NATURAL' ? 'Bebida natural' : 'Gaseosa';
    prefijos.push(
      ahorro > 0
        ? `[COMBO] ${etiquetaTipo} en combo (ahorro Q ${ahorro.toFixed(2)})`
        : `[COMBO] ${etiquetaTipo} en combo`,
    );
  }

  return {
    precioUnitario: precioFinal,
    notas: combinarNotasPersonalizacion(prefijos, item.notas),
  };
}

module.exports = {
  TIPOS_PAPAS,
  REGLAS_PERSONALIZACION,
  platilloTienePapas,
  clasificarBebidaCombo,
  esPlatoElegibleParaCombo,
  calcularPrecioBebidaCombo,
  validarCupoBebidasCombo,
  resolverPrecioYNotasItem,
};
