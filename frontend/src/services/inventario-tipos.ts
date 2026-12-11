import type { IngredienteModel } from '../models';

export interface MermaPorIngredienteItem {
  ingredienteId: number;
  codigo: string;
  nombre: string;
  unidadBase?: 'oz' | 'ml';
  stockActualOz: number;
  cantidadRegistros: number;
  totalOz: number;
  totalLb: number;
  costoTotal: number;
  porcentajeCosto: number;
  motivoPrincipal: string | null;
  ultimaMerma: string | null;
}

export interface MermaPorIngredienteResumen {
  ingredientesConMerma: number;
  totalRegistros: number;
  totalOzMermadas: number;
  totalLbMermadas: number;
  totalMlMermados?: number;
  costoTotalMermas: number;
}

export interface IngredienteEnNegativoItem extends IngredienteModel {
  deficitOz: number;
  deficitLb: number;
}

export interface ResumenEnNegativo {
  cantidadIngredientes: number;
  totalDeficitOz: number;
  totalDeficitLb: number;
  totalDeficitMl?: number;
}

export interface TotalesResumenIngrediente {
  stockCierreOz: number | null;
  comprasOz: number;
  costoCompras: number;
  consumoOz: number;
  costoConsumo: number;
  mermaOz: number;
  costoMerma: number;
  ajustesOz: number;
  reintegrosOz: number;
  costoReintegros: number;
  ventasCantidad: number;
  ventasVinculadas: number;
  ingresoEstimado: number;
  costoVendido: number;
  ventasPendientes: number;
  ventasSinEstimacion: number;
  resultadoEstimado: number | null;
}

export interface ResumenIngrediente {
  ingrediente: Pick<IngredienteModel, 'id' | 'codigo' | 'nombre' | 'stockActualOz' | 'costoPromedioOz' | 'unidadBase'> & {
    piezasActualesEstimadas?: number | null;
  };
  totales: TotalesResumenIngrediente & { stockInicialOz: number | null };
  dias: Array<TotalesResumenIngrediente & { fecha: string }>;
}

export interface BalanceIngrediente {
  id: number;
  nombre: string;
  codigo: string;
  activo: boolean;
  stockActualOz: number;
  piezasActualesEstimadas?: number | null;
  stockCierreOz: number | null;
  costoActualLb: number;
  valorActual: number | null;
  comprasOz: number;
  costoCompras: number;
  costoMedioCompraLb: number | null;
  primerPrecioLb: number | null;
  ultimoPrecioLb: number | null;
  consumoOz: number;
  costoConsumo: number;
  reintegroOz: number;
  mermaOz: number;
  costoMerma: number;
}

export interface BalanceExistencia {
  id: number;
  nombre: string;
  codigo: string;
  unidadBase?: 'oz' | 'ml';
  stockActualOz: number;
  stockMinimoOz?: number;
  ozPorUnidad: number | null;
  cantidadRegistradaOz: number;
  descontadoOz: number;
}
