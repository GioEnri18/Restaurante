export interface LineaRecetaForm {
  ingredienteId: number;
  cantidad: string;
  porPiezas?: boolean;
}

export function recetaParaGuardar({ ingredienteId, cantidad, porPiezas }: LineaRecetaForm) {
  return { ingredienteId, ...(porPiezas ? { cantidadUnidades: Number(cantidad) } : { cantidadOz: Number(cantidad) }) };
}
