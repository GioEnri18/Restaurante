import React, { useEffect, useState } from 'react';
import { ShoppingBag } from 'lucide-react';
import { env } from '../../../config/env';
import { CompraModel, IngredienteModel, PaginationMeta, ProveedorModel, UnidadMedida } from '../../../models';
import { formatCurrency, formatDateTime } from '../../../utils/formatters';
import { convertirABase, NOMBRE_UNIDAD } from '../../../utils/unidadesInventario';
import { EmptyState } from '../common/EmptyState';
import { Field } from '../common/Field';
import { Pagination } from '../common/Pagination';
import { RadiosUnidadCompra } from './UnidadInventarioSelect';

export interface EntradaCompraForm {
  proveedorId: number;
  numeroDocumento?: string;
  observaciones?: string;
  ingredienteId: number;
  cantidad: number;
  unidad: UnidadMedida;
  precioUnitario: number;
  cantidadUnidades?: number;
}

interface ComprasPanelProps {
  cargando?: boolean;
  canBuy: boolean;
  soloCaja?: boolean;
  proveedores: ProveedorModel[];
  ingredientes: IngredienteModel[];
  compras: CompraModel[];
  comprasMeta: PaginationMeta;
  onPaginaCompras: (page: number) => void;
  ingredienteInicial: IngredienteModel | null;
  proveedorCompraNuevo: number | null;
  onNuevoProveedor?: () => void;
  onRegistrarCompra: (payload: EntradaCompraForm) => Promise<boolean>;
}

const INITIAL_COMPRA_FORM = {
  proveedorId: '',
  numeroDocumento: '',
  observaciones: '',
  ingredienteId: '',
  cantidad: '',
  unidad: 'lb' as UnidadMedida,
  precioUnitario: '',
  contarPiezas: false,
  cantidadUnidades: '',
};

export const ComprasPanel: React.FC<ComprasPanelProps> = ({
  cargando = false,
  canBuy,
  soloCaja = false,
  proveedores,
  ingredientes,
  compras,
  comprasMeta,
  onPaginaCompras,
  ingredienteInicial,
  proveedorCompraNuevo,
  onNuevoProveedor,
  onRegistrarCompra,
}) => {
  const [compraForm, setCompraForm] = useState(() => ({
    ...INITIAL_COMPRA_FORM,
    proveedorId: proveedores.some((p) => p.id === ingredienteInicial?.proveedorId)
      ? String(ingredienteInicial?.proveedorId) : '',
    ingredienteId: ingredienteInicial ? String(ingredienteInicial.id) : '',
    unidad: ingredienteInicial?.unidadBase === 'ml' ? 'l' as const : INITIAL_COMPRA_FORM.unidad,
  }));
  const [guardando, setGuardando] = useState(false);
  const ingredienteActual = ingredientes.find((i) => String(i.id) === compraForm.ingredienteId);

  useEffect(() => {
    if (proveedorCompraNuevo !== null) {
      setCompraForm((actual) => ({ ...actual, proveedorId: String(proveedorCompraNuevo) }));
    }
  }, [proveedorCompraNuevo]);

  const cantidad = Number(compraForm.cantidad || 0);
  const precio = Number(compraForm.precioUnitario || 0);
  const enLibras = compraForm.unidad === 'lb';
  const esVolumen = ingredienteActual?.unidadBase === 'ml';
  const cuentaPiezas = Boolean(ingredienteActual?.ozPorUnidad) || compraForm.contarPiezas;
  const piezas = Number(compraForm.cantidadUnidades);
  const previewOz = convertirABase(cantidad, compraForm.unidad);
  const previewSubtotal = cantidad * precio;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (guardando) return;
    setGuardando(true);
    try {
      const ok = await onRegistrarCompra({
        proveedorId: Number(compraForm.proveedorId),
        numeroDocumento: compraForm.numeroDocumento || undefined,
        observaciones: compraForm.observaciones || undefined,
        ingredienteId: Number(compraForm.ingredienteId),
        cantidad,
        unidad: compraForm.unidad,
        precioUnitario: precio,
        ...(cuentaPiezas ? { cantidadUnidades: piezas } : {}),
      });
      if (ok) setCompraForm((actual) => ({ ...actual, numeroDocumento: '', cantidad: '', precioUnitario: '', cantidadUnidades: '' }));
    } finally {
      setGuardando(false);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
      {canBuy && (
        <form
          onSubmit={handleSubmit}
          className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-12 2xl:col-span-6"
        >
          <h2 className="text-lg font-bold text-slate-900">Ingresar una compra</h2>
          <p className="text-sm text-slate-600">Elige la unidad en que compraste e ingresa la cantidad y el costo por esa unidad.</p>
          <div>
            <Field
              label="Proveedor"
              required
              labelClassName="text-sm font-bold text-slate-700"
              labelExtra={
                onNuevoProveedor ? (
                  <button
                    type="button"
                    onClick={onNuevoProveedor}
                    disabled={guardando}
                    className="min-h-9 rounded-lg border border-teal-300 px-3 text-xs font-bold text-teal-900 hover:bg-teal-50 disabled:opacity-50"
                  >
                    Nuevo proveedor
                  </button>
                ) : undefined
              }
            >
              <select
                value={compraForm.proveedorId}
                onChange={(e) => setCompraForm({ ...compraForm, proveedorId: e.target.value })}
                className="min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm"
              >
                <option value="">-- Seleccionar proveedor --</option>
                {proveedores.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nombre}
                  </option>
                ))}
              </select>
            </Field>
            {proveedores.length === 0 && <p className="mt-1 text-sm text-amber-800">Agrega un proveedor para poder registrar la compra.</p>}
          </div>
          <Field
            label="Ingrediente recibido"
            required
            labelClassName="mb-1 block text-sm font-bold text-slate-700"
          >
            <select
              value={compraForm.ingredienteId}
              onChange={(e) => setCompraForm({ ...compraForm, ingredienteId: e.target.value,
                unidad: ingredientes.find((i) => String(i.id) === e.target.value)?.unidadBase === 'ml' ? 'l' : 'lb',
                contarPiezas: false, cantidadUnidades: '', precioUnitario: '', cantidad: '' })}
              className="min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm"
            >
              <option value="">-- Seleccionar ingrediente --</option>
              {ingredientes.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.nombre}{!soloCaja && (i.unidadBase === 'ml' ? ` (${i.stockActualOz} ml)` : ` (actual: ${i.stockActualLb.toFixed(2)} lb)`)}
                </option>
              ))}
            </select>
          </Field>
          <RadiosUnidadCompra unidad={compraForm.unidad} esVolumen={esVolumen}
            onChange={(unidad) => setCompraForm((actual) => ({ ...actual, unidad, cantidad: '', precioUnitario: '' }))} />
          <label className="flex min-h-11 items-center gap-2 rounded-xl border border-teal-200 px-3 text-sm font-semibold text-teal-950">
            <input type="checkbox" checked={cuentaPiezas} disabled={Boolean(ingredienteActual?.ozPorUnidad)}
              onChange={(e) => setCompraForm({ ...compraForm, contarPiezas: e.target.checked, cantidadUnidades: '' })} />
            Registrar unidades (piezas)
          </label>
          {cuentaPiezas && <Field label="Piezas que trae todo el lote" required>
            <input type="number" min={1} max={1000000} step={1} value={compraForm.cantidadUnidades}
              onChange={(e) => setCompraForm({ ...compraForm, cantidadUnidades: e.target.value })}
              className="min-h-11 w-full rounded-xl border border-slate-300 px-3 text-sm" />
          </Field>}
          <div className="grid grid-cols-2 gap-3">
            <Field
              label={`Cantidad recibida (${compraForm.unidad})`}
              required
              labelClassName="mb-1 block text-sm font-bold text-slate-700"
            >
              <input
                type="number"
                step="0.0001"
                min="0.0001"
                max="999999.9999"
                value={compraForm.cantidad}
                onChange={(e) => setCompraForm({ ...compraForm, cantidad: e.target.value })}
                className="min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm font-bold"
              />
            </Field>
            <Field
              label={`Costo por ${NOMBRE_UNIDAD[compraForm.unidad]} (${env.CURRENCY_SYMBOL})`}
              required
              labelClassName="mb-1 block text-sm font-bold text-slate-700"
            >
              <input
                type="number"
                step="0.01"
                min="0.01"
                max={enLibras || esVolumen ? 99999999.99 : Math.floor(99999999.99 * 100 / env.OZ_PER_LB) / 100}
                value={compraForm.precioUnitario}
                onChange={(e) => setCompraForm({ ...compraForm, precioUnitario: e.target.value })}
                className="min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm font-bold"
              />
            </Field>
          </div>

          <div className="rounded-xl border border-teal-200 bg-teal-50 p-3.5 text-sm text-teal-950" aria-live="polite">
            {ingredienteActual && !soloCaja && (
              <p className="mb-1">
                Existencias actuales <strong>{esVolumen ? `${(ingredienteActual.stockActualOz / 1000).toFixed(2)} l` : `${ingredienteActual.stockActualLb.toFixed(2)} lb`}</strong>
                {' · '}Costo promedio actual <strong>{esVolumen ? `${formatCurrency(ingredienteActual.costoPromedioOz * 1000)}/l` : `${formatCurrency(ingredienteActual.costoPromedioLb)}/lb`}</strong>
              </p>
            )}
            <p>
              Se sumarán <strong>{previewOz.toLocaleString(env.LOCALE, { maximumFractionDigits: 4 })} {esVolumen ? 'ml' : 'oz'}</strong>
              {cuentaPiezas && piezas > 0 && ` · ${piezas} piezas recibidas`}
            </p>
            <p className="mt-1">
              Total de compra <strong>{formatCurrency(previewSubtotal)}</strong>
            </p>
          </div>

          <Field label="No. factura proveedor (opcional)" srOnlyLabel>
            <input
              type="text"
              placeholder="No. factura proveedor (opcional)"
              value={compraForm.numeroDocumento}
              onChange={(e) => setCompraForm({ ...compraForm, numeroDocumento: e.target.value })}
              className="min-h-[44px] w-full rounded-xl border border-slate-300 px-3 text-sm"
            />
          </Field>

          <button
            type="submit"
            disabled={guardando || proveedores.length === 0 || ingredientes.length === 0}
            className="min-h-[48px] w-full rounded-xl bg-brand-700 text-sm font-bold text-white hover:bg-brand-800 disabled:opacity-50"
          >
            {guardando ? 'Guardando compra…' : 'Guardar compra y actualizar existencias'}
          </button>
        </form>
      )}

      <div className={`rounded-2xl border border-slate-200 bg-white p-5 shadow-sm ${canBuy ? 'lg:col-span-12 2xl:col-span-6' : 'lg:col-span-12'}`}>
        <h2 className="mb-4 text-lg font-bold text-slate-900">{soloCaja ? 'Mis entradas de hoy' : 'Compras recientes'}</h2>
        <div className="space-y-3" aria-busy={cargando}>
          {cargando ? (
            <>
              <p role="status" className="sr-only">
                Cargando compras recientes...
              </p>
              {[1, 2, 3].map((n) => (
                <div
                  key={n}
                  aria-hidden="true"
                  className="animate-pulse space-y-2 rounded-xl border border-slate-200 p-3.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="h-4 w-40 rounded bg-slate-200" />
                    <div className="h-5 w-20 rounded bg-slate-200" />
                  </div>
                  <div className="h-3 w-56 rounded bg-slate-200" />
                  <div className="h-3 w-48 rounded bg-slate-200" />
                </div>
              ))}
            </>
          ) : compras.length === 0 ? (
            <EmptyState
              compact
              icon={ShoppingBag}
              title="Sin compras registradas"
              description={
                canBuy
                  ? 'Ingresa tu primera compra en el formulario para sumar existencias y actualizar el costo promedio.'
                  : 'Todavía no se han registrado compras de ingredientes.'
              }
            />
          ) : (
            compras.map((c) => (
              <div key={c.id} className="rounded-xl border border-slate-200 p-3.5 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-bold text-slate-900">{c.proveedorNombre}</p>
                    <p className="text-xs text-slate-500">
                      {formatDateTime(c.fechaCompra)} · Por {c.usuarioNombre}
                      {c.numeroDocumento ? ` · Doc: ${c.numeroDocumento}` : ''}
                    </p>
                  </div>
                  <span className="text-base font-extrabold text-brand-700">
                    {formatCurrency(c.total)}
                  </span>
                </div>
                <div className="mt-2 space-y-1 border-t border-slate-100 pt-2 text-xs text-slate-600">
                  {c.detalles.map((d, idx) => (
                    <p key={idx}>
                      <strong>{d.ingredienteNombre}</strong> · {d.unidadCompra ? `${d.cantidadCompra} ${d.unidadCompra}` : `${d.cantidadOz} oz`}
                      {d.cantidadUnidades && ` · ${d.cantidadUnidades} piezas`} · {formatCurrency(d.subtotal)}
                    </p>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
        {comprasMeta.totalPages > 1 && <Pagination meta={comprasMeta} onPageChange={onPaginaCompras} />}
      </div>
    </div>
  );
};
