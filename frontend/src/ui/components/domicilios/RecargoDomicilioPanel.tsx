import React, { useEffect, useState } from 'react';
import { Eye, Percent, Save } from 'lucide-react';
import {
  RecargoDomicilioConfigModel,
  RecargoDomicilioPreviewItemModel,
  TipoRecargoDomicilio,
} from '../../../models';
import { domiciliosService } from '../../../services/domicilios.service';
import { isAbortError } from '../../../services/httpClient';
import { formatCurrency, formatDateTime } from '../../../utils/formatters';
import { Alert } from '../common/Alert';
import { Badge } from '../common/Badge';
import { Field } from '../common/Field';

const OPCIONES_REDONDEO = [
  { value: 0, label: 'Sin redondeo (exacto a 2 decimales)' },
  { value: 0.25, label: 'Redondear al Q 0.25 más cercano' },
  { value: 0.5, label: 'Redondear al Q 0.50 más cercano' },
  { value: 1, label: 'Redondear al Q 1.00 más cercano' },
] as const;

/**
 * Panel administrativo (permiso `domicilios:configurar`) para configurar el recargo
 * de precios aplicable exclusivamente a pedidos `DELIVERY` (tanto POS como portal público).
 */
export const RecargoDomicilioPanel: React.FC = () => {
  const [loading, setLoading] = useState(true);
  const [guardando, setGuardando] = useState(false);
  const [previsualizando, setPrevisualizando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [configActual, setConfigActual] = useState<RecargoDomicilioConfigModel | null>(null);
  const [activo, setActivo] = useState(false);
  const [tipo, setTipo] = useState<TipoRecargoDomicilio>('PORCENTAJE');
  const [valor, setValor] = useState('0');
  const [redondeoA, setRedondeoA] = useState<number>(0);
  const [aplicaAMenusEspeciales, setAplicaAMenusEspeciales] = useState(true);
  const [ejemplos, setEjemplos] = useState<RecargoDomicilioPreviewItemModel[]>([]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    domiciliosService
      .obtenerRecargo(controller.signal)
      .then((data) => {
        setConfigActual(data);
        setActivo(data.activo);
        setTipo(data.tipo);
        setValor(String(data.valor));
        setRedondeoA(data.redondeoA);
        setAplicaAMenusEspeciales(data.aplicaAMenusEspeciales);
      })
      .catch((err) => {
        if (!isAbortError(err)) {
          setError(err instanceof Error ? err.message : 'No se pudo cargar la configuración de recargo');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, []);

  const construirPayload = () => {
    const num = Number(valor);
    if (!Number.isFinite(num) || num < 0) {
      throw new Error('Ingresa un valor numérico mayor o igual a 0.');
    }
    if (tipo === 'PORCENTAJE' && num > 100) {
      throw new Error('El recargo porcentual no puede superar 100%.');
    }
    if (tipo === 'MONTO_FIJO' && num > 500) {
      throw new Error('El recargo fijo no puede superar Q 500.00.');
    }
    return {
      activo,
      tipo,
      valor: Math.round(num * 100) / 100,
      redondeoA,
      aplicaAMenusEspeciales,
    };
  };

  const handlePrevisualizar = async () => {
    setError(null);
    setFeedback(null);
    try {
      const payload = construirPayload();
      setPrevisualizando(true);
      const res = await domiciliosService.previsualizarRecargo(payload);
      setEjemplos(res.ejemplos);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo generar la vista previa');
    } finally {
      setPrevisualizando(false);
    }
  };

  const handleGuardar = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    try {
      const payload = construirPayload();
      setGuardando(true);
      const actualizado = await domiciliosService.actualizarRecargo(payload);
      setConfigActual(actualizado);
      setFeedback(
        actualizado.activo
          ? 'Configuración de recargo a domicilio guardada y activa.'
          : 'Configuración guardada: el recargo a domicilio quedó desactivado.',
      );
      const preview = await domiciliosService.previsualizarRecargo(payload);
      setEjemplos(preview.ejemplos);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar la configuración');
    } finally {
      setGuardando(false);
    }
  };

  if (loading) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-500 shadow-sm">
        Cargando configuración de precios a domicilio...
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-100 text-brand-700">
              <Percent className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-base font-extrabold text-slate-900">
                Recargo de precios para servicio a domicilio
              </h2>
              <p className="mt-0.5 text-xs text-slate-600">
                Aplica únicamente a pedidos con entrega a domicilio (<strong>DELIVERY</strong>) en el
                portal público y el POS. Nunca afecta Mostrador, Mesa ni Para llevar, y el precio final
                nunca queda por debajo del precio base.
              </p>
            </div>
          </div>
          <Badge variant={configActual?.activo ? 'success' : 'neutral'}>
            {configActual?.activo ? 'Activo' : 'Inactivo'}
          </Badge>
        </div>

        <form onSubmit={(e) => void handleGuardar(e)} className="mt-5 space-y-5">
          {error && <Alert type="error" message={error} />}
          {feedback && <Alert type="success" message={feedback} />}

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
            <div>
              <p className="text-sm font-bold text-slate-900">Activar recargo a domicilio</p>
              <p className="text-xs text-slate-600">
                Cuando está desactivado, los precios a domicilio coinciden exactamente con el menú base.
              </p>
            </div>
            <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-bold text-slate-800">
              <input
                type="checkbox"
                checked={activo}
                onChange={(e) => setActivo(e.target.checked)}
                className="h-5 w-5 rounded border-slate-300 text-brand-700 focus:ring-brand-600"
              />
              <span>{activo ? 'Activado' : 'Desactivado'}</span>
            </label>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <Field label="Tipo de recargo">
              <select
                aria-label="Tipo de recargo"
                value={tipo}
                onChange={(e) => setTipo(e.target.value as TipoRecargoDomicilio)}
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
              >
                <option value="PORCENTAJE">Porcentaje (%)</option>
                <option value="MONTO_FIJO">Monto fijo por platillo (Q)</option>
              </select>
            </Field>

            <Field
              label={tipo === 'PORCENTAJE' ? 'Porcentaje de recargo (%)' : 'Monto fijo por unidad (Q)'}
            >
              <input
                type="number"
                step="0.01"
                min="0"
                max={tipo === 'PORCENTAJE' ? '100' : '500'}
                value={valor}
                onChange={(e) => setValor(e.target.value)}
                aria-label="Valor del recargo"
                className="min-h-[42px] w-full rounded-xl border border-slate-300 px-3 text-sm font-semibold"
              />
            </Field>

            <Field label="Redondeo del precio final">
              <select
                aria-label="Redondeo del precio final"
                value={String(redondeoA)}
                onChange={(e) => setRedondeoA(Number(e.target.value))}
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
              >
                {OPCIONES_REDONDEO.map((op) => (
                  <option key={op.value} value={String(op.value)}>
                    {op.label}
                  </option>
                ))}
              </select>
            </Field>
          </div>

          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 px-4 py-3">
            <input
              type="checkbox"
              checked={aplicaAMenusEspeciales}
              onChange={(e) => setAplicaAMenusEspeciales(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-700 focus:ring-brand-600"
            />
            <span className="text-xs text-slate-700">
              <strong className="block text-sm text-slate-900">
                Aplicar también sobre precios de menús especiales activos
              </strong>
              Si se desmarca, los platillos con precio especial del día mantendrán su tarifa promocional
              sin recargo adicional.
            </span>
          </label>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
            <p className="text-xs text-slate-500">
              {configActual?.updatedAt
                ? `Última actualización: ${formatDateTime(configActual.updatedAt)}${
                    configActual.actualizadoPor
                      ? ` por ${configActual.actualizadoPor.nombreCompleto}`
                      : ''
                  }`
                : 'Sin modificaciones previas registradas'}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handlePrevisualizar()}
                disabled={previsualizando}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-xs font-extrabold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <Eye className="h-4 w-4" aria-hidden="true" />
                {previsualizando ? 'Calculando...' : 'Vista previa'}
              </button>
              <button
                type="submit"
                disabled={guardando}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-brand-700 px-4 text-xs font-extrabold text-white hover:bg-brand-800 disabled:opacity-50"
              >
                <Save className="h-4 w-4" aria-hidden="true" />
                {guardando ? 'Guardando...' : 'Guardar configuración'}
              </button>
            </div>
          </div>
        </form>
      </div>

      {ejemplos.length > 0 && (
        <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="text-sm font-extrabold text-slate-900">
            Vista previa de precios (muestra de platillos activos)
          </h3>
          <p className="mt-0.5 text-xs text-slate-500">
            Valores calculados directamente por el servidor con las reglas propuestas.
          </p>
          <table className="mt-3 w-full min-w-[540px] text-left text-sm">
            <caption className="sr-only">Comparativa de precios base vs domicilio</caption>
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                <th className="py-2 pr-3">Platillo</th>
                <th className="py-2 pr-3 text-right">Precio base</th>
                <th className="py-2 pr-3 text-right">Precio domicilio</th>
                <th className="py-2 text-right">Recargo</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {ejemplos.map((ej) => (
                <tr key={ej.id}>
                  <td className="py-2.5 pr-3 font-semibold text-slate-900">
                    {ej.nombre}
                    {ej.esEspecialHoy && (
                      <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                        Especial hoy
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 pr-3 text-right text-slate-600">
                    {formatCurrency(ej.precioBase)}
                  </td>
                  <td className="py-2.5 pr-3 text-right font-extrabold text-brand-700">
                    {formatCurrency(ej.precioDomicilio)}
                  </td>
                  <td className="py-2.5 text-right font-semibold text-emerald-700">
                    {ej.recargoUnitario > 0 ? `+${formatCurrency(ej.recargoUnitario)}` : 'Q 0.00'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
