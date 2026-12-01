import React, { useEffect, useMemo, useState } from 'react';
import { Check, CupSoda, Minus, Plus, Sparkles, UtensilsCrossed } from 'lucide-react';
import { TipoBebidaCombo, TipoPapas } from '../../../models';
import { formatCurrency } from '../../../utils/formatters';
import {
  calcularPrecioBebidaCombo,
  calcularPrecioUnitarioPersonalizado,
  esPlatoElegibleParaCombo,
  obtenerBebidasComboDisponibles,
  obtenerPrecioCatalogoMostrar,
  PlatilloPersonalizableMinimo,
  platilloTienePapas,
  REGLAS_PERSONALIZACION,
} from '../../../utils/personalizacionPlatillo';
import { Modal } from './Modal';

export interface ConfirmarPersonalizacionResultado<T extends PlatilloPersonalizableMinimo> {
  platillo: T;
  cantidad: number;
  tipoPapas: TipoPapas | null;
  bebidaCombo: T | null;
  notas: string;
}

interface PersonalizarPlatilloModalProps<T extends PlatilloPersonalizableMinimo> {
  platillo: T | null;
  catalogo: T[];
  usarPrecioDomicilio?: boolean;
  onClose: () => void;
  onConfirm: (resultado: ConfirmarPersonalizacionResultado<T>) => void;
}

type ModoCombo = 'NINGUNO' | TipoBebidaCombo;

/**
 * Modal compartido (POS interno `/ventas` y portal público `/pedir`) para:
 * 1. Elegir tipo de papas (A la francesa o Papotas) cuando el platillo incluye papas.
 * 2. Convertir el platillo en combo con bebida natural o gaseosa a precio preferencial.
 */
export function PersonalizarPlatilloModal<T extends PlatilloPersonalizableMinimo>({
  platillo,
  catalogo,
  usarPrecioDomicilio = false,
  onClose,
  onConfirm,
}: PersonalizarPlatilloModalProps<T>) {
  const tienePapas = useMemo(() => platilloTienePapas(platillo), [platillo]);
  const elegibleCombo = useMemo(() => esPlatoElegibleParaCombo(platillo), [platillo]);
  const bebidas = useMemo(() => obtenerBebidasComboDisponibles(catalogo), [catalogo]);
  const hayBebidas = elegibleCombo && (bebidas.naturales.length > 0 || bebidas.gaseosas.length > 0);

  const [tipoPapas, setTipoPapas] = useState<TipoPapas>('FRANCESA');
  const [modoCombo, setModoCombo] = useState<ModoCombo>('NINGUNO');
  const [bebidaId, setBebidaId] = useState<number | null>(null);
  const [cantidad, setCantidad] = useState(1);
  const [notas, setNotas] = useState('');

  useEffect(() => {
    if (!platillo) return;
    setTipoPapas('FRANCESA');
    setModoCombo('NINGUNO');
    setBebidaId(null);
    setCantidad(1);
    setNotas('');
  }, [platillo]);

  const bebidasGrupoActual = useMemo(() => {
    if (modoCombo === 'NATURAL') return bebidas.naturales;
    if (modoCombo === 'GASEOSA') return bebidas.gaseosas;
    return [] as T[];
  }, [modoCombo, bebidas]);

  const seleccionarModoCombo = (modo: ModoCombo) => {
    setModoCombo(modo);
    if (modo === 'NINGUNO') {
      setBebidaId(null);
      return;
    }
    const lista = modo === 'NATURAL' ? bebidas.naturales : bebidas.gaseosas;
    setBebidaId(lista[0]?.id ?? null);
  };

  const bebidaSeleccionada = useMemo(() => {
    if (modoCombo === 'NINGUNO' || bebidaId === null) return null;
    return bebidasGrupoActual.find((b) => b.id === bebidaId) ?? null;
  }, [modoCombo, bebidaId, bebidasGrupoActual]);

  if (!platillo) return null;

  const precioBaseMostrar = obtenerPrecioCatalogoMostrar(platillo, usarPrecioDomicilio);
  const precioPlatilloUnit = calcularPrecioUnitarioPersonalizado(platillo, {
    tipoPapas: tienePapas ? tipoPapas : null,
    usarPrecioDomicilio,
  });

  const precioBebidaComboUnit =
    bebidaSeleccionada && modoCombo !== 'NINGUNO'
      ? calcularPrecioUnitarioPersonalizado(bebidaSeleccionada, {
          esBebidaCombo: true,
          usarPrecioDomicilio,
        })
      : 0;

  const precioBebidaIndividualMostrar = bebidaSeleccionada
    ? obtenerPrecioCatalogoMostrar(bebidaSeleccionada, usarPrecioDomicilio)
    : 0;

  const ahorroBebidaUnit =
    bebidaSeleccionada && modoCombo !== 'NINGUNO'
      ? Math.max(
          0,
          Math.round((precioBebidaIndividualMostrar - precioBebidaComboUnit) * 100) / 100,
        )
      : 0;

  const totalOrden =
    Math.round((precioPlatilloUnit + precioBebidaComboUnit) * cantidad * 100) / 100;

  const precioNaturalMin = bebidas.naturales.length
    ? Math.min(
        ...bebidas.naturales.map((b) =>
          usarPrecioDomicilio && typeof b.precioComboDomicilio === 'number'
            ? b.precioComboDomicilio
            : calcularPrecioBebidaCombo(b.precioVenta, 'NATURAL'),
        ),
      )
    : REGLAS_PERSONALIZACION.COMBO_BEBIDA_NATURAL_Q;

  const precioGaseosaMin = bebidas.gaseosas.length
    ? Math.min(
        ...bebidas.gaseosas.map((b) =>
          usarPrecioDomicilio && typeof b.precioComboDomicilio === 'number'
            ? b.precioComboDomicilio
            : calcularPrecioBebidaCombo(b.precioVenta, 'GASEOSA'),
        ),
      )
    : REGLAS_PERSONALIZACION.COMBO_GASEOSA_MAX_Q;

  const handleConfirmar = (e: React.FormEvent) => {
    e.preventDefault();
    onConfirm({
      platillo,
      cantidad,
      tipoPapas: tienePapas ? tipoPapas : null,
      bebidaCombo: bebidaSeleccionada,
      notas: notas.trim(),
    });
  };

  return (
    <Modal
      open={Boolean(platillo)}
      onClose={onClose}
      title={`Personalizar · ${platillo.nombre}`}
      maxWidthClass="max-w-xl"
    >
      <form onSubmit={handleConfirmar} className="space-y-5">
        {/* Cabecera del platillo */}
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3">
          <div className="min-w-0">
            <p className="text-xs font-bold uppercase tracking-wide text-slate-500">
              {platillo.categoriaNombre || 'Platillo'}
            </p>
            <p className="truncate text-base font-black text-slate-900">{platillo.nombre}</p>
          </div>
          <div className="shrink-0 text-right">
            <p className="text-[11px] font-bold uppercase text-slate-500">
              {usarPrecioDomicilio && typeof platillo.precioDomicilio === 'number'
                ? 'Precio domicilio'
                : 'Precio base'}
            </p>
            <p className="text-lg font-black text-brand-700">
              {formatCurrency(precioBaseMostrar)}
            </p>
          </div>
        </div>

        {/* 1. Elección de papas */}
        {tienePapas && (
          <fieldset className="space-y-2.5">
            <legend className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-slate-700">
              <UtensilsCrossed className="h-4 w-4 text-brand-700" aria-hidden="true" />
              1. Elige tus papas
            </legend>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <button
                type="button"
                aria-pressed={tipoPapas === 'FRANCESA'}
                onClick={() => setTipoPapas('FRANCESA')}
                className={`flex items-center justify-between rounded-2xl border-2 p-3.5 text-left transition ${
                  tipoPapas === 'FRANCESA'
                    ? 'border-brand-700 bg-brand-50/70 ring-2 ring-brand-200'
                    : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
              >
                <div>
                  <p className="text-sm font-black text-slate-900">A la francesa</p>
                  <p className="text-xs text-slate-600">Clásicas crujientes · Incluido</p>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="rounded-lg bg-emerald-100 px-2 py-0.5 text-xs font-extrabold text-emerald-800">
                    +Q 0.00
                  </span>
                  {tipoPapas === 'FRANCESA' && (
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-brand-700 text-white">
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    </span>
                  )}
                </div>
              </button>

              <button
                type="button"
                aria-pressed={tipoPapas === 'PAPOTAS'}
                onClick={() => setTipoPapas('PAPOTAS')}
                className={`flex items-center justify-between rounded-2xl border-2 p-3.5 text-left transition ${
                  tipoPapas === 'PAPOTAS'
                    ? 'border-brand-700 bg-brand-50/70 ring-2 ring-brand-200'
                    : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
              >
                <div>
                  <p className="text-sm font-black text-slate-900">Papotas</p>
                  <p className="text-xs text-slate-600">Gajos sazonados con especias</p>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="rounded-lg bg-amber-100 px-2 py-0.5 text-xs font-extrabold text-amber-900">
                    +{formatCurrency(REGLAS_PERSONALIZACION.EXTRA_PAPOTAS_Q)}
                  </span>
                  {tipoPapas === 'PAPOTAS' && (
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-brand-700 text-white">
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    </span>
                  )}
                </div>
              </button>
            </div>
          </fieldset>
        )}

        {/* 2. Opción de hacerlo combo con bebida natural o gaseosa */}
        {hayBebidas && (
          <fieldset className="space-y-3">
            <legend className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-slate-700">
              <Sparkles className="h-4 w-4 text-brand-700" aria-hidden="true" />
              {tienePapas ? '2.' : '1.'} ¿Deseas hacerlo combo con bebida? (más barato que individual)
            </legend>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <button
                type="button"
                aria-pressed={modoCombo === 'NINGUNO'}
                onClick={() => seleccionarModoCombo('NINGUNO')}
                className={`flex flex-col items-start justify-between rounded-xl border-2 p-3 text-left transition ${
                  modoCombo === 'NINGUNO'
                    ? 'border-brand-700 bg-brand-50/70 text-brand-950'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <span className="text-xs font-black">Solo platillo</span>
                <span className="mt-0.5 text-[11px] text-slate-500">Sin bebida en combo</span>
              </button>

              {bebidas.naturales.length > 0 && (
                <button
                  type="button"
                  aria-pressed={modoCombo === 'NATURAL'}
                  onClick={() => seleccionarModoCombo('NATURAL')}
                  className={`flex flex-col items-start justify-between rounded-xl border-2 p-3 text-left transition ${
                    modoCombo === 'NATURAL'
                      ? 'border-brand-700 bg-brand-50/70 text-brand-950'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <span className="flex items-center gap-1 text-xs font-black">
                    <CupSoda className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                    Bebida natural
                  </span>
                  <span className="mt-0.5 text-[11px] font-bold text-emerald-700">
                    Combo {formatCurrency(precioNaturalMin)}
                  </span>
                </button>
              )}

              {bebidas.gaseosas.length > 0 && (
                <button
                  type="button"
                  aria-pressed={modoCombo === 'GASEOSA'}
                  onClick={() => seleccionarModoCombo('GASEOSA')}
                  className={`flex flex-col items-start justify-between rounded-xl border-2 p-3 text-left transition ${
                    modoCombo === 'GASEOSA'
                      ? 'border-brand-700 bg-brand-50/70 text-brand-950'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <span className="flex items-center gap-1 text-xs font-black">
                    <CupSoda className="h-3.5 w-3.5 text-sky-700" aria-hidden="true" />
                    Gaseosa / Agua
                  </span>
                  <span className="mt-0.5 text-[11px] font-bold text-emerald-700">
                    Desde {formatCurrency(precioGaseosaMin)}
                  </span>
                </button>
              )}
            </div>

            {/* Lista de bebidas del grupo seleccionado */}
            {modoCombo !== 'NINGUNO' && bebidasGrupoActual.length > 0 && (
              <div className="max-h-48 space-y-1.5 overflow-y-auto rounded-2xl border border-slate-200 bg-slate-50/70 p-2.5">
                <p className="px-1 text-[11px] font-bold uppercase tracking-wide text-slate-500">
                  Elige tu bebida en combo:
                </p>
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {bebidasGrupoActual.map((b) => {
                    const precioCombo = calcularPrecioBebidaCombo(b.precioVenta, modoCombo);
                    const ahorro = Math.max(
                      0,
                      Math.round((b.precioVenta - precioCombo) * 100) / 100,
                    );
                    const selected = bebidaId === b.id;
                    return (
                      <button
                        key={b.id}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => setBebidaId(b.id)}
                        className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition ${
                          selected
                            ? 'border-brand-700 bg-white ring-2 ring-brand-200'
                            : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                      >
                        <div className="min-w-0">
                          <p className="truncate text-xs font-extrabold text-slate-900">
                            {b.nombre}
                          </p>
                          <div className="mt-0.5 flex items-center gap-1.5 text-[11px]">
                            <span className="font-black text-emerald-700">
                              +{formatCurrency(precioCombo)}
                            </span>
                            <span className="text-slate-400 line-through">
                              {formatCurrency(b.precioVenta)}
                            </span>
                            {ahorro > 0 && (
                              <span className="rounded bg-emerald-100 px-1 py-0.5 text-[10px] font-extrabold text-emerald-800">
                                -{formatCurrency(ahorro)}
                              </span>
                            )}
                          </div>
                        </div>
                        {selected && (
                          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand-700 text-white">
                            <Check className="h-3 w-3" aria-hidden="true" />
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </fieldset>
        )}

        {/* Cantidad y nota opcional */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-bold text-slate-700">Cantidad</label>
            <div className="flex items-center justify-between rounded-xl border border-slate-300 bg-white p-1">
              <button
                type="button"
                aria-label="Restar cantidad"
                onClick={() => setCantidad((c) => Math.max(1, c - 1))}
                className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-100 text-slate-700 hover:bg-slate-200"
              >
                <Minus className="h-4 w-4" aria-hidden="true" />
              </button>
              <span className="text-sm font-black text-slate-900">{cantidad}</span>
              <button
                type="button"
                aria-label="Sumar cantidad"
                onClick={() => setCantidad((c) => Math.min(25, c + 1))}
                className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-700 text-white hover:bg-brand-800"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="nota-personalizacion-platillo" className="mb-1 block text-xs font-bold text-slate-700">
              Nota para cocina (opcional)
            </label>
            <input
              id="nota-personalizacion-platillo"
              type="text"
              maxLength={140}
              value={notas}
              onChange={(e) => setNotas(e.target.value)}
              placeholder="Ej. Sin cebolla, salsa aparte, poco hielo..."
              className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm outline-none focus:border-brand-500"
            />
          </div>
        </div>

        {/* Vista previa tabulada de cómo saldrá en la orden y factura */}
        <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5 text-xs">
          <p className="mb-1.5 text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
            Resumen de cambios en orden y factura
          </p>
          <div className="space-y-1">
            <div className="flex justify-between font-extrabold text-slate-900">
              <span>
                {cantidad}× {platillo.nombre}
              </span>
              <span>{formatCurrency(precioPlatilloUnit * cantidad)}</span>
            </div>
            {tienePapas && (
              <p className="border-l-2 border-brand-300 pl-3 font-semibold text-slate-700">
                ↳ Papas:{' '}
                {tipoPapas === 'PAPOTAS'
                  ? `Papotas (+${formatCurrency(REGLAS_PERSONALIZACION.EXTRA_PAPOTAS_Q)})`
                  : 'A la francesa (Incluido)'}
              </p>
            )}
            {bebidaSeleccionada && (
              <div className="flex justify-between border-l-2 border-emerald-400 pl-3 font-semibold text-emerald-900">
                <span>
                  ↳ Combo: {cantidad}× {bebidaSeleccionada.nombre}
                  {ahorroBebidaUnit > 0 ? ` (ahorra ${formatCurrency(ahorroBebidaUnit)})` : ''}
                </span>
                <span>{formatCurrency(precioBebidaComboUnit * cantidad)}</span>
              </div>
            )}
            {notas.trim() && (
              <p className="border-l-2 border-amber-300 pl-3 text-slate-600">
                ↳ Nota: {notas.trim()}
              </p>
            )}
          </div>
        </div>

        {/* Acciones */}
        <div className="flex items-center justify-end gap-2.5 border-t border-slate-100 pt-3">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[46px] rounded-xl border border-slate-300 px-4 text-sm font-bold text-slate-700 hover:bg-slate-50"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={modoCombo !== 'NINGUNO' && !bebidaSeleccionada}
            className="min-h-[46px] flex-1 rounded-xl bg-brand-700 px-5 text-sm font-extrabold text-white shadow-md transition hover:bg-brand-800 disabled:opacity-50 sm:flex-none"
          >
            Agregar a la orden · {formatCurrency(totalOrden)}
          </button>
        </div>
      </form>
    </Modal>
  );
}
