import type { PaginationMeta } from './index';

// --- INVENTARIO ---
export type UnidadMedida = 'lb' | 'oz' | 'l' | 'ml';

export interface ProveedorModel {
  id: number;
  nombre: string;
  nit: string | null;
  telefono: string | null;
  email: string | null;
  contacto: string | null;
  ingredientesCount: number;
  comprasCount: number;
}

export interface IngredienteModel {
  id: number;
  codigo: string;
  nombre: string;
  unidadBase?: 'oz' | 'ml';
  proveedorId: number | null;
  proveedorNombre: string | null;
  stockActualOz: number;
  stockActualLb: number;
  stockMinimoOz: number;
  stockMinimoLb: number;
  costoPromedioOz: number;
  ozPorUnidad?: number | null;
  costoPromedioLb: number;
  bajoStock: boolean;
}

export interface CompraModel {
  id: number;
  numeroDocumento: string | null;
  proveedorNombre: string;
  usuarioNombre: string;
  total: number;
  observaciones: string | null;
  fechaCompra: string;
  detalles: Array<{
    ingredienteNombre: string;
    cantidadLb: number;
    cantidadOz: number;
    cantidadUnidades?: number | null;
    unidadCompra?: UnidadMedida;
    cantidadCompra?: number;
    precioUnitarioCompra?: number;
    precioPorLb: number;
    costoPorOz: number;
    subtotal: number;
  }>;
}

export interface InventarioMovimientoModel {
  id: number;
  ingredienteNombre: string;
  ingredienteCodigo: string;
  unidadBase?: 'oz' | 'ml';
  usuarioNombre: string;
  tipo: string;
  cantidadOz: number;
  cantidadLb: number;
  stockAnteriorOz: number;
  stockNuevoOz: number;
  costoUnitarioOz: number;
  motivo: string | null;
  createdAt: string;
}

// --- MERMAS ---
export type MotivoMerma = 'VENCIMIENTO' | 'DANO' | 'ERROR_PREPARACION' | 'ACCIDENTE' | 'OTRO';

export interface MermaModel {
  id: number;
  ingredienteId: number;
  ingredienteNombre: string;
  ingredienteCodigo: string;
  usuarioNombre: string;
  cantidadOriginal: number;
  unidadOriginal: UnidadMedida;
  cantidadOz: number;
  costoEstimado: number;
  motivo: MotivoMerma;
  observacion: string | null;
  fecha: string;
}

export interface MermasListadoModel {
  items: MermaModel[];
  resumen: {
    costoTotalMermas: number;
    totalOzMermadas: number;
    totalLbMermadas: number;
    totalMlMermados?: number;
  };
  meta: PaginationMeta;
}
