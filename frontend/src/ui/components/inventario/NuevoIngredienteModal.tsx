import React, { useState } from 'react';
import { env } from '../../../config/env';
import { ProveedorModel, UnidadMedida } from '../../../models';
import { mensajeErrorFormulario } from '../../../services/httpClient';
import { convertirABase } from '../../../utils/unidadesInventario';
import { Alert } from '../common/Alert';
import { Field } from '../common/Field';
import { Modal } from '../common/Modal';
import { UnidadInventarioSelect } from './UnidadInventarioSelect';

export interface NuevoIngredientePayload {
  codigo: string;
  nombre: string;
  proveedorId: number | null;
  stockMinimo: number;
  unidadStockMinimo: UnidadMedida;
  stockInicial: number;
  unidadStockInicial: UnidadMedida;
  piezasPorLibra?: number;
  piezasPorLitro?: number;
  precioPorLb?: number;
  precioPorLitro?: number;
}

interface NuevoIngredienteModalProps {
  open: boolean;
  proveedores: ProveedorModel[];
  onClose: () => void;
  onGuardar: (payload: NuevoIngredientePayload) => Promise<void>;
}

const INITIAL_FORM = {
  codigo: '',
  nombre: '',
  proveedorId: '',
  stockMinimo: '2',
  unidadStockMinimo: 'lb' as UnidadMedida,
  stockInicial: '0',
  unidadStockInicial: 'lb' as UnidadMedida,
  controlarPorPiezas: false,
  piezasPorLibra: '',
  precioPorLb: '',
};
const CAMPO = 'min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm';
const ETIQUETA = 'mb-1 block text-sm font-semibold text-slate-700';

export const NuevoIngredienteModal: React.FC<NuevoIngredienteModalProps> = ({
  open,
  proveedores,
  onClose,
  onGuardar,
}) => {
  const [ingForm, setIngForm] = useState(INITIAL_FORM);
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const tieneExistenciasIniciales = Number(ingForm.stockInicial) > 0;
  const esVolumen = ingForm.unidadStockInicial === 'l' || ingForm.unidadStockInicial === 'ml';
  const inicial = convertirABase(Number(ingForm.stockInicial), ingForm.unidadStockInicial);
  const piezasPorLibra = Number(ingForm.piezasPorLibra);
  const piezasIniciales = inicial * piezasPorLibra / (esVolumen ? 1000 : env.OZ_PER_LB);

  const cerrar = () => {
    setError(null);
    setIngForm(INITIAL_FORM);
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (guardando) return;
    const codigo = ingForm.codigo.trim();
    const nombre = ingForm.nombre.trim();
    if (codigo.length < 2 || nombre.length < 2) {
      setError('El código y el nombre deben tener al menos 2 caracteres.');
      return;
    }
    const costo = Number(ingForm.precioPorLb || 0);
    const payload: NuevoIngredientePayload = {
      codigo,
      nombre,
      proveedorId: ingForm.proveedorId ? Number(ingForm.proveedorId) : null,
      stockMinimo: Number(ingForm.stockMinimo),
      unidadStockMinimo: ingForm.unidadStockMinimo,
      stockInicial: Number(ingForm.stockInicial || 0),
      unidadStockInicial: ingForm.unidadStockInicial,
      ...(esVolumen ? { precioPorLitro: costo } : { precioPorLb: costo }),
      ...(ingForm.controlarPorPiezas ? (esVolumen ? { piezasPorLitro: piezasPorLibra } : { piezasPorLibra }) : {}),
    };
    if (!Number.isFinite(costo) || costo < 0.01) {
      setError(`Indica un costo por ${esVolumen ? 'litro' : 'libra'} de al menos Q0.01.`);
      return;
    }
    setError(null);
    setGuardando(true);
    try {
      await onGuardar(payload);
      cerrar();
    } catch (err) {
      setError(mensajeErrorFormulario(err, 'No se pudo crear el ingrediente'));
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Modal open={open} title="Nuevo Ingrediente" onClose={() => { if (!guardando) cerrar(); }}>
      <form onSubmit={handleSubmit} className="space-y-5">
        <fieldset disabled={guardando} className="space-y-3">
          <legend className="mb-2 text-base font-bold text-slate-900">Datos del ingrediente</legend>
          <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
            <Field label="Nombre" required labelClassName={ETIQUETA}>
              <input maxLength={120} placeholder="Ej. Harina de trigo" value={ingForm.nombre}
                onChange={(e) => setIngForm({ ...ingForm, nombre: e.target.value })} className={CAMPO} />
            </Field>
            <Field label="Código único" required labelClassName={ETIQUETA}>
              <input maxLength={30} placeholder="Ej. ING-020" value={ingForm.codigo}
                onChange={(e) => setIngForm({ ...ingForm, codigo: e.target.value })} className={CAMPO} />
            </Field>
          </div>
          <Field label="Proveedor principal (opcional)" labelClassName={ETIQUETA}>
            <select value={ingForm.proveedorId} onChange={(e) => setIngForm({ ...ingForm, proveedorId: e.target.value })}
              className={CAMPO}>
              <option value="">Sin proveedor asignado</option>
              {proveedores.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
            </select>
          </Field>
        </fieldset>

        <fieldset disabled={guardando} className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
          <legend className="px-1 text-base font-bold text-slate-900">Existencias y costo</legend>
          <label className="flex min-h-11 items-center gap-2 text-sm font-semibold text-teal-950">
            <input type="checkbox" checked={esVolumen} onChange={(e) => {
              const unidad = e.target.checked ? 'l' : 'lb';
              setIngForm({ ...ingForm, unidadStockInicial: unidad, unidadStockMinimo: unidad,
                stockInicial: '0', precioPorLb: '', piezasPorLibra: '' });
            }} /> Medir por volumen (litros o mililitros)
          </label>
          <label className="flex min-h-11 items-center gap-2 rounded-xl border border-teal-200 bg-white px-3 text-sm font-semibold text-teal-950">
            <input type="checkbox" checked={ingForm.controlarPorPiezas}
              onChange={(e) => setIngForm({ ...ingForm, controlarPorPiezas: e.target.checked })} />
            Controlar por piezas
          </label>
          <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,0.75fr)] gap-2">
            <Field label="Stock inicial" labelClassName={ETIQUETA}>
              <input type="number" min="0" step="0.0001" value={ingForm.stockInicial}
                onChange={(e) => setIngForm({ ...ingForm, stockInicial: e.target.value })} className={CAMPO} />
            </Field>
            <Field label="Unidad de stock inicial" labelClassName={ETIQUETA}>
              <UnidadInventarioSelect unidad={ingForm.unidadStockInicial} esVolumen={esVolumen} className={CAMPO}
                onChange={(unidadStockInicial) => setIngForm({ ...ingForm, unidadStockInicial })} />
            </Field>
          </div>
          {ingForm.controlarPorPiezas && (
            <Field label={esVolumen ? 'Piezas por litro' : 'Piezas por libra'} required labelClassName={ETIQUETA}
              hint="Indica cuántas piezas equivalen a una unidad; luego podrás usar piezas en la receta.">
              <input type="number" min="0.0001" max="100000" step="0.0001" placeholder="Ej. 8"
                value={ingForm.piezasPorLibra} onChange={(e) => setIngForm({ ...ingForm, piezasPorLibra: e.target.value })}
                className={CAMPO} />
            </Field>
          )}
          <p className="text-xs text-slate-600" aria-live="polite">
            {tieneExistenciasIniciales ? `Se registrarán ${inicial} ${esVolumen ? 'ml' : 'oz'}${ingForm.controlarPorPiezas && piezasPorLibra > 0
              ? ` (aprox. ${piezasIniciales.toLocaleString(env.LOCALE, { maximumFractionDigits: 2 })} piezas)` : ''} al guardar.`
              : 'Deja el stock en 0 si registrarás una compra después.'}
          </p>
          <Field
            label={`Costo por ${esVolumen ? 'litro' : 'libra'} (${env.CURRENCY_SYMBOL})`}
            required
            labelClassName={ETIQUETA}
          >
            <input type="number" step="0.01" max="99999999.99" min="0.01"
              value={ingForm.precioPorLb}
              onChange={(e) => setIngForm({ ...ingForm, precioPorLb: e.target.value })} className={CAMPO} />
          </Field>
          <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,0.75fr)] gap-2">
            <Field label="Stock mínimo" required labelClassName={ETIQUETA}>
              <input type="number" min="0" step="0.0001" value={ingForm.stockMinimo}
                onChange={(e) => setIngForm({ ...ingForm, stockMinimo: e.target.value })} className={CAMPO} />
            </Field>
            <Field label="Unidad de stock mínimo" labelClassName={ETIQUETA}>
              <UnidadInventarioSelect unidad={ingForm.unidadStockMinimo} esVolumen={esVolumen} className={CAMPO}
                onChange={(unidadStockMinimo) => setIngForm({ ...ingForm, unidadStockMinimo })} />
            </Field>
          </div>
        </fieldset>
        {error && <Alert type="error" message={error} />}
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" disabled={guardando} onClick={cerrar}
            className="min-h-[44px] rounded-xl border border-slate-300 px-4 text-sm font-bold disabled:opacity-50">
            Cancelar
          </button>
          <button type="submit" disabled={guardando}
            className="min-h-[44px] rounded-xl bg-brand-700 px-5 text-sm font-bold text-white hover:bg-brand-800 disabled:opacity-50">
            {guardando ? 'Guardando…' : 'Guardar ingrediente'}
          </button>
        </div>
      </form>
    </Modal>
  );
};
