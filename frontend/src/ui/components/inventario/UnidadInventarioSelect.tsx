import type { ComponentPropsWithoutRef } from 'react';
import type { UnidadMedida } from '../../../models';
import { ETIQUETA_UNIDAD, unidadesInventario } from '../../../utils/unidadesInventario';

export function UnidadInventarioSelect({ unidad, esVolumen, onChange, ...selectProps }: {
  unidad: UnidadMedida;
  esVolumen: boolean;
  onChange: (unidad: UnidadMedida) => void;
} & Omit<ComponentPropsWithoutRef<'select'>, 'value' | 'onChange'>) {
  return (
    <select {...selectProps} value={unidad} onChange={(e) => onChange(e.target.value as UnidadMedida)}>
      {unidadesInventario(esVolumen).map((opcion) => <option key={opcion} value={opcion}>{ETIQUETA_UNIDAD[opcion]}</option>)}
    </select>
  );
}

export function RadiosUnidadCompra({ unidad, esVolumen, onChange }: {
  unidad: UnidadMedida;
  esVolumen: boolean;
  onChange: (unidad: UnidadMedida) => void;
}) {
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-bold text-slate-700">Unidad de compra</legend>
      <div className="flex flex-wrap gap-2">
        {unidadesInventario(esVolumen).map((opcion) => (
          <label key={opcion} className={`flex min-h-[44px] items-center gap-2 rounded-xl border px-3 text-sm font-semibold ${unidad === opcion ? 'border-teal-400 bg-teal-50 text-teal-950' : 'border-slate-200 text-slate-700'}`}>
            <input type="radio" name="compra-unidad" checked={unidad === opcion} onChange={() => onChange(opcion)} />
            {ETIQUETA_UNIDAD[opcion]}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
