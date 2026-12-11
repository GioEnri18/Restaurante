import React, { useEffect, useState } from 'react';
import { IngredienteModel, UnidadMedida } from '../../../models';
import { mensajeErrorFormulario } from '../../../services/httpClient';
import { Alert } from '../common/Alert';
import { Field } from '../common/Field';
import { Modal } from '../common/Modal';
import { UnidadInventarioSelect } from './UnidadInventarioSelect';

export interface AjusteStockPayload {
  tipoAjuste: 'CONTEO';
  cantidad: number;
  unidad: UnidadMedida;
  motivo: string;
}

interface AjusteStockModalProps {
  target: IngredienteModel | null;
  onClose: () => void;
  onAplicar: (ingredienteId: number, payload: AjusteStockPayload) => Promise<void>;
}

const INITIAL_FORM = {
  cantidad: '',
  unidad: 'oz' as UnidadMedida,
  motivo: '',
};

export const AjusteStockModal: React.FC<AjusteStockModalProps> = ({
  target,
  onClose,
  onAplicar,
}) => {
  const [ajusteForm, setAjusteForm] = useState(INITIAL_FORM);
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    if (target) {
      setAjusteForm({ ...INITIAL_FORM, unidad: target.unidadBase ?? 'oz' });
      setError(null);
    }
  }, [target]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!target || guardando) return;
    const motivo = ajusteForm.motivo.trim();
    if (motivo.length < 4) {
      setError('Escribe un motivo de al menos 4 caracteres.');
      return;
    }
    setError(null);
    setGuardando(true);
    try {
      await onAplicar(target.id, {
        tipoAjuste: 'CONTEO',
        cantidad: Number(ajusteForm.cantidad),
        unidad: ajusteForm.unidad,
        motivo,
      });
      onClose();
    } catch (err) {
      setError(mensajeErrorFormulario(err, 'No se pudo aplicar el ajuste'));
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Modal
      open={Boolean(target)}
      title={`Corregir conteo — ${target?.nombre ?? ''}`}
      onClose={() => { if (!guardando) onClose(); }}
      maxWidthClass="max-w-md"
    >
      <form onSubmit={handleSubmit} className="space-y-3">
        <div className="grid grid-cols-2 gap-2">
          <p className="self-end py-2 text-sm text-slate-700">Existencia registrada: {target?.stockActualOz} {target?.unidadBase ?? 'oz'}</p>
          <Field label="Unidad" required>
            <UnidadInventarioSelect unidad={ajusteForm.unidad} esVolumen={target?.unidadBase === 'ml'}
              onChange={(unidad) => setAjusteForm({ ...ajusteForm, unidad })}
              className="min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm"
            />
          </Field>
        </div>
        <Field label="Cantidad física contada" required>
          <input
            type="number"
            step="0.0001"
            min="0"
            placeholder="Cantidad contada"
            value={ajusteForm.cantidad}
            onChange={(e) => setAjusteForm({ ...ajusteForm, cantidad: e.target.value })}
            className="min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm"
          />
        </Field>
        <Field label="Motivo del ajuste" required>
          <input
            minLength={4}
            maxLength={250}
            placeholder="Motivo del ajuste (obligatorio para auditoría)"
            value={ajusteForm.motivo}
            onChange={(e) => setAjusteForm({ ...ajusteForm, motivo: e.target.value })}
            className="min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm"
          />
        </Field>
        {error && <Alert type="error" message={error} />}
        <button
          type="submit"
          disabled={guardando}
          className="min-h-[46px] w-full rounded-xl bg-slate-900 text-sm font-bold text-white disabled:opacity-50"
        >
          {guardando ? 'Aplicando…' : 'Aplicar Ajuste'}
        </button>
      </form>
    </Modal>
  );
};
