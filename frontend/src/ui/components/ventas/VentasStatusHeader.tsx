import React from 'react';
import { Link } from 'react-router-dom';
import {
  Printer,
  AlertTriangle,
  Sparkles,
  Store,
  ShoppingBag,
  Bike,
  Utensils,
} from 'lucide-react';
import { MenuDataModel, TicketImprimibleModel, TipoServicio } from '../../../models';

interface VentasStatusHeaderProps {
  menu: MenuDataModel | null;
  canOpenCaja: boolean;
  ultimoTicket: TicketImprimibleModel | null;
  selectedCat: number | 'ESPECIAL' | null;
  tipoServicio: TipoServicio;
  habilitarMesas: boolean;
  habilitarDelivery: boolean;
  onSetTipoServicio: (tipo: TipoServicio) => void;
  onReimprimirUltimo: (ticket: TicketImprimibleModel) => void;
  onToggleEspecial: () => void;
}

export const VentasStatusHeader: React.FC<VentasStatusHeaderProps> = ({
  menu,
  canOpenCaja,
  ultimoTicket,
  selectedCat,
  tipoServicio,
  habilitarMesas,
  habilitarDelivery,
  onSetTipoServicio,
  onReimprimirUltimo,
  onToggleEspecial,
}) => {
  return (
    <>
      {/* Barra compacta de estado de caja, tipo de servicio y acciones rápidas */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-slate-200 bg-white px-4 py-2.5 shadow-sm">
        <div className="flex flex-wrap items-center gap-2.5">
          <div
            className={`flex items-center gap-2 rounded-full px-3.5 py-1 text-xs font-bold ${menu?.cajaAbierta
                ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
                : 'bg-red-50 text-red-700 ring-1 ring-red-200'
              }`}
          >
            <span
              className={`h-2.5 w-2.5 rounded-full ${menu?.cajaAbierta ? 'animate-pulse bg-emerald-500' : 'bg-red-500'
                }`}
              aria-hidden="true"
            />
            {menu?.cajaAbierta ? `Caja abierta · Turno #${menu.cajaSesionId}` : 'Caja cerrada'}
          </div>
          {!menu?.cajaAbierta && menu && !canOpenCaja && (
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-800">
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              Solicita al Administrador abrir caja para cobrar
            </span>
          )}
        </div>

        {/* Selector rápido de tipo de servicio: Mostrador / Para Llevar / A Domicilio (+ Mesa) */}
        <div
          role="group"
          aria-label="Tipo de servicio"
          className="inline-flex flex-wrap items-center gap-1.5 rounded-xl bg-slate-100/90 p-1"
        >
          <button
            type="button"
            aria-pressed={tipoServicio === 'MOSTRADOR'}
            onClick={() => onSetTipoServicio('MOSTRADOR')}
            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-3 text-xs font-extrabold transition ${tipoServicio === 'MOSTRADOR'
                ? 'bg-brand-700 text-white shadow-sm'
                : 'text-slate-700 hover:bg-white hover:text-slate-900'
              }`}
          >
            <Store className="h-4 w-4" aria-hidden="true" />
            Comer aquí
          </button>
          <button
            type="button"
            aria-pressed={tipoServicio === 'LLEVAR'}
            onClick={() => onSetTipoServicio('LLEVAR')}
            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-3 text-xs font-extrabold transition ${tipoServicio === 'LLEVAR'
                ? 'bg-brand-700 text-white shadow-sm'
                : 'text-slate-700 hover:bg-white hover:text-slate-900'
              }`}
          >
            <ShoppingBag className="h-4 w-4" aria-hidden="true" />
            Para Llevar
          </button>
          {habilitarDelivery && (
            <button
              type="button"
              aria-pressed={tipoServicio === 'DELIVERY'}
              onClick={() => onSetTipoServicio('DELIVERY')}
              className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-3 text-xs font-extrabold transition ${tipoServicio === 'DELIVERY'
                  ? 'bg-brand-700 text-white shadow-sm'
                  : 'text-slate-700 hover:bg-white hover:text-slate-900'
                }`}
            >
              <Bike className="h-4 w-4" aria-hidden="true" />
              A Domicilio
            </button>
          )}
          {habilitarMesas && (
            <button
              type="button"
              aria-pressed={tipoServicio === 'MESA'}
              onClick={() => onSetTipoServicio('MESA')}
              className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg px-3 text-xs font-extrabold transition ${tipoServicio === 'MESA'
                  ? 'bg-brand-700 text-white shadow-sm'
                  : 'text-slate-700 hover:bg-white hover:text-slate-900'
                }`}
            >
              <Utensils className="h-4 w-4" aria-hidden="true" />
              Mesa
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {ultimoTicket && (
            <button
              type="button"
              onClick={() => onReimprimirUltimo(ultimoTicket)}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-bold text-slate-700 hover:bg-slate-100"
            >
              <Printer className="h-4 w-4 text-brand-700" aria-hidden="true" />
              Reimprimir {ultimoTicket.factura.numeroCompleto}
            </button>
          )}
          {menu && !menu.cajaAbierta && canOpenCaja && (
            <Link
              to="/caja"
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-amber-600 px-3.5 text-xs font-bold text-white shadow-sm hover:bg-amber-700"
            >
              <AlertTriangle className="h-4 w-4" aria-hidden="true" />
              Abrir Caja para Vender
            </Link>
          )}
        </div>
      </div>

      {/* BANNER FESTIVO SI HAY UN MENÚ ESPECIAL ACTIVO HOY */}
      {menu?.menuEspecialActivo && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-gradient-to-r from-brand-700 to-rose-700 px-5 py-3.5 text-white shadow-md">
          <div className="flex items-center gap-3">
            <Sparkles className="h-6 w-6 shrink-0 text-amber-200" aria-hidden="true" />
            <div>
              <p className="text-sm font-black uppercase tracking-wide">
                Menú Especial Vigente Hoy: {menu.menuEspecialActivo.nombre}
              </p>
              {menu.menuEspecialActivo.descripcion && (
                <p className="text-xs text-white/90">{menu.menuEspecialActivo.descripcion}</p>
              )}
            </div>
          </div>
          {menu.menuEspecialActivo.platillosIds.length > 0 && (
            <button
              type="button"
              onClick={onToggleEspecial}
              className="rounded-xl bg-white px-3.5 py-2 text-xs font-extrabold text-brand-700 shadow-sm hover:bg-amber-50"
            >
              {selectedCat === 'ESPECIAL' ? 'Ver menú general' : 'Ver menú de temporada'}
            </button>
          )}
        </div>
      )}
    </>
  );
};
