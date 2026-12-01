import { CartItemModel, TipoBebidaCombo, TipoPapas } from '../models';

/**
 * Reglas de personalización de platillos en el frontend (espejo de
 * backend/src/shared/utils/personalizacionPlatillo.js).
 * Nota: el precio definitivo siempre se recalcula y valida en el servidor.
 */
export const REGLAS_PERSONALIZACION = {
  EXTRA_PAPOTAS_Q: 6,
  COMBO_BEBIDA_NATURAL_Q: 10,
  COMBO_GASEOSA_MAX_Q: 8,
  COMBO_DESCUENTO_MINIMO_Q: 2,
} as const;

export interface PlatilloPersonalizableMinimo {
  id: number;
  nombre: string;
  categoriaNombre?: string | null;
  precioVenta: number;
  precioDomicilio?: number | null;
  precioPapotasDomicilio?: number | null;
  precioComboDomicilio?: number | null;
  disponible?: boolean;
  receta?: Array<{ ingredienteNombre?: string | null }>;
}

export interface NotasPersonalizacionParsed {
  esCombo: boolean;
  etiquetaCombo: string | null;
  papas: string | null;
  notasAdicionales: string[];
  cambios: string[];
}

function round2(valor: number): number {
  return Math.round((Number(valor || 0) + Number.EPSILON) * 100) / 100;
}

function normalizarTexto(texto: string | null | undefined): string {
  return String(texto || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/**
 * Determina si un platillo incluye papas y admite elección (A la francesa / Papotas).
 */
export function platilloTienePapas(platillo: PlatilloPersonalizableMinimo | null | undefined): boolean {
  if (!platillo) return false;
  const nombre = normalizarTexto(platillo.nombre);
  if (nombre.includes('con papas') || nombre.startsWith('papas ')) return true;
  const receta = Array.isArray(platillo.receta) ? platillo.receta : [];
  return receta.some((r) => normalizarTexto(r.ingredienteNombre).includes('papas para freir'));
}

/**
 * Clasifica una bebida para aplicar precio de combo ('NATURAL' | 'GASEOSA' | null).
 */
export function clasificarBebidaCombo(
  platillo: PlatilloPersonalizableMinimo | null | undefined,
): TipoBebidaCombo | null {
  if (!platillo) return null;
  const cat = normalizarTexto(platillo.categoriaNombre);
  const nombre = normalizarTexto(platillo.nombre);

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
export function esPlatoElegibleParaCombo(
  platillo: PlatilloPersonalizableMinimo | null | undefined,
): boolean {
  if (!platillo) return false;
  if (clasificarBebidaCombo(platillo)) return false;
  const cat = normalizarTexto(platillo.categoriaNombre);
  if (cat.includes('cajitas') || cat.includes('combo')) return false;
  return true;
}

/**
 * Calcula el precio de combo de una bebida garantizando que cueste menos que individual.
 */
export function calcularPrecioBebidaCombo(
  precioRegular: number,
  tipoBebida: TipoBebidaCombo,
): number {
  const regular = round2(precioRegular);
  if (!(regular > 0)) return 0;

  const tope =
    tipoBebida === 'NATURAL'
      ? REGLAS_PERSONALIZACION.COMBO_BEBIDA_NATURAL_Q
      : REGLAS_PERSONALIZACION.COMBO_GASEOSA_MAX_Q;

  const conDescuentoMinimo = round2(
    Math.max(1, regular - REGLAS_PERSONALIZACION.COMBO_DESCUENTO_MINIMO_Q),
  );
  return round2(Math.min(tope, conDescuentoMinimo));
}

/**
 * Devuelve el precio de catálogo a mostrar según el tipo de entrega, usando exclusivamente
 * el precio ya calculado por el servidor (`precioDomicilio` cuando aplica).
 */
export function obtenerPrecioCatalogoMostrar(
  platillo: Pick<PlatilloPersonalizableMinimo, 'precioVenta' | 'precioDomicilio'>,
  usarPrecioDomicilio = false,
): number {
  if (
    usarPrecioDomicilio &&
    typeof platillo.precioDomicilio === 'number' &&
    Number.isFinite(platillo.precioDomicilio)
  ) {
    return round2(platillo.precioDomicilio);
  }
  return round2(platillo.precioVenta);
}

/**
 * Calcula el precio unitario efectivo de una línea con personalización.
 * Cuando `usarPrecioDomicilio` es true, prioriza los precios ya calculados por el servidor
 * (`precioDomicilio`, `precioPapotasDomicilio`, `precioComboDomicilio`) sin duplicar fórmulas.
 */
export function calcularPrecioUnitarioPersonalizado(
  platillo: PlatilloPersonalizableMinimo,
  opciones?: { tipoPapas?: TipoPapas | null; esBebidaCombo?: boolean; usarPrecioDomicilio?: boolean },
): number {
  const usarDom = Boolean(opciones?.usarPrecioDomicilio);

  if (opciones?.esBebidaCombo) {
    const tipoBebida = clasificarBebidaCombo(platillo);
    if (tipoBebida) {
      if (
        usarDom &&
        typeof platillo.precioComboDomicilio === 'number' &&
        Number.isFinite(platillo.precioComboDomicilio)
      ) {
        return round2(platillo.precioComboDomicilio);
      }
      return calcularPrecioBebidaCombo(platillo.precioVenta, tipoBebida);
    }
  }

  if (opciones?.tipoPapas === 'PAPOTAS' && platilloTienePapas(platillo)) {
    if (
      usarDom &&
      typeof platillo.precioPapotasDomicilio === 'number' &&
      Number.isFinite(platillo.precioPapotasDomicilio)
    ) {
      return round2(platillo.precioPapotasDomicilio);
    }
    return round2(platillo.precioVenta + REGLAS_PERSONALIZACION.EXTRA_PAPOTAS_Q);
  }

  return obtenerPrecioCatalogoMostrar(platillo, usarDom);
}

export function construirLineKey(
  platilloId: number,
  tipoPapas?: TipoPapas | null,
  esBebidaCombo?: boolean,
): string {
  return `${platilloId}:${tipoPapas ?? ''}:${esBebidaCombo ? 'combo' : ''}`;
}

export function obtenerLineKey(item: Pick<CartItemModel, 'lineKey' | 'platillo' | 'tipoPapas' | 'esBebidaCombo'>): string {
  return item.lineKey || construirLineKey(item.platillo.id, item.tipoPapas, item.esBebidaCombo);
}

export function obtenerPrecioUnitarioItem(
  item: Pick<CartItemModel, 'platillo' | 'tipoPapas' | 'esBebidaCombo' | 'precioUnitarioEfectivo'>,
): number {
  if (typeof item.precioUnitarioEfectivo === 'number' && Number.isFinite(item.precioUnitarioEfectivo)) {
    return item.precioUnitarioEfectivo;
  }
  return calcularPrecioUnitarioPersonalizado(item.platillo, {
    tipoPapas: item.tipoPapas,
    esBebidaCombo: item.esBebidaCombo,
  });
}

/**
 * Agrupa las bebidas vendibles del catálogo en naturales y gaseosas/agua para ofrecer en combo.
 */
export function obtenerBebidasComboDisponibles<T extends PlatilloPersonalizableMinimo>(
  catalogo: T[],
): { naturales: T[]; gaseosas: T[] } {
  const naturales: T[] = [];
  const gaseosas: T[] = [];

  for (const p of catalogo) {
    if (p.disponible === false || !(p.precioVenta > 0)) continue;
    const tipo = clasificarBebidaCombo(p);
    if (tipo === 'NATURAL') naturales.push(p);
    else if (tipo === 'GASEOSA') gaseosas.push(p);
  }

  return { naturales, gaseosas };
}

/**
 * Determina si al hacer clic en un platillo debe abrirse el modal de personalización
 * (elección de papas y/o opción de hacerlo combo con bebida).
 */
export function debeAbrirPersonalizacion<T extends PlatilloPersonalizableMinimo>(
  platillo: T,
  catalogo: T[],
): boolean {
  if (platilloTienePapas(platillo)) return true;
  if (!esPlatoElegibleParaCombo(platillo)) return false;
  const { naturales, gaseosas } = obtenerBebidasComboDisponibles(catalogo);
  return naturales.length > 0 || gaseosas.length > 0;
}

/**
 * Etiqueta corta de papas para mostrar en carrito/tickets.
 */
export function etiquetaTipoPapas(tipoPapas: TipoPapas | null | undefined): string | null {
  if (tipoPapas === 'PAPOTAS') {
    return `Papas: Papotas (+Q ${REGLAS_PERSONALIZACION.EXTRA_PAPOTAS_Q.toFixed(2)})`;
  }
  if (tipoPapas === 'FRANCESA') {
    return 'Papas: A la francesa';
  }
  return null;
}

/**
 * Descompone la cadena `notas` persistida por el backend (ej.
 * `"Papas: Papotas (+Q 6.00) | Sin cebolla"` o `"[COMBO] Bebida natural en combo (ahorro Q 5.00)"`)
 * en sub-líneas estructuradas para renderizar tabuladas en facturas, comandas y carrito.
 */
export function parsearNotasPersonalizacion(
  notas: string | null | undefined,
): NotasPersonalizacionParsed {
  const raw = String(notas || '').trim();
  if (!raw) {
    return { esCombo: false, etiquetaCombo: null, papas: null, notasAdicionales: [], cambios: [] };
  }

  const segmentos = raw
    .split('|')
    .map((s) => s.trim())
    .filter(Boolean);

  let esCombo = false;
  let etiquetaCombo: string | null = null;
  let papas: string | null = null;
  const notasAdicionales: string[] = [];

  for (const seg of segmentos) {
    if (/^\[COMBO\]/i.test(seg)) {
      esCombo = true;
      etiquetaCombo = seg.replace(/^\[COMBO\]\s*/i, '').trim() || 'Bebida en combo';
    } else if (/^Papas:/i.test(seg)) {
      papas = seg;
    } else {
      notasAdicionales.push(seg);
    }
  }

  const cambios: string[] = [];
  if (papas) cambios.push(papas);
  if (etiquetaCombo) cambios.push(etiquetaCombo);
  for (const n of notasAdicionales) cambios.push(`Nota: ${n}`);

  return { esCombo, etiquetaCombo, papas, notasAdicionales, cambios };
}
