import { env } from '../config/env';
import type { UnidadMedida } from '../models';

export const UNIDADES_PESO = ['lb', 'oz'] as const;
export const UNIDADES_VOLUMEN = ['l', 'ml'] as const;
export const NOMBRE_UNIDAD = { lb: 'libra', oz: 'onza', l: 'litro', ml: 'mililitro' } as const;
export const ETIQUETA_UNIDAD = { lb: 'Libras (lb)', oz: 'Onzas (oz)', l: 'Litros (l)', ml: 'Mililitros (ml)' } as const;

export function unidadesInventario(esVolumen: boolean): readonly UnidadMedida[] {
  return esVolumen ? UNIDADES_VOLUMEN : UNIDADES_PESO;
}

export function convertirABase(cantidad: number, unidad: UnidadMedida): number {
  return cantidad * (unidad === 'lb' ? env.OZ_PER_LB : unidad === 'l' ? 1000 : 1);
}
