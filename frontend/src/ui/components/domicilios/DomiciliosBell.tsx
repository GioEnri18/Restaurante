import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import {
  Bell,
  BellRing,
  Bike,
  ChevronRight,
  Clock,
  Globe,
  Store,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { env } from '../../../config/env';
import { PedidoDomicilioModel, TicketImprimibleModel } from '../../../models';
import { construirTicketEntregaDesdePedido, domiciliosService } from '../../../services/domicilios.service';
import { isAbortError } from '../../../services/httpClient';
import { useAuthStore } from '../../../store/auth.store';
import { formatCurrency, formatDateTime } from '../../../utils/formatters';
import {
  desbloquearAudioNotificaciones,
  reproducirCampanaOrden,
} from '../../../utils/notificationSound';

const POLL_MS = 10_000;
const RING_INTERVAL_MS = 4_000;
const RING_REPARTIDOR_MS = 2_000;
const SOUND_STORAGE_KEY = 'pos_gt_domicilios_bell_sound_v1';
const PrintTicketsModal = React.lazy(() => import('../print/PrintTicketsModal').then((m) => ({ default: m.PrintTicketsModal })));
export const DOMICILIOS_UPDATED_EVENT = 'pos:domicilios-updated';

type OrdenAlerta = Pick<PedidoDomicilioModel, 'id' | 'numeroPedido' | 'zonaNombre' | 'createdAt' | 'total'> &
  Partial<Pick<PedidoDomicilioModel, 'tipoEntrega' | 'origen' | 'clienteNombre' | 'detalles'>>;

function leerSonidoActivo(): boolean {
  if (typeof window === 'undefined' || !window.localStorage) return true;
  try {
    return window.localStorage.getItem(SOUND_STORAGE_KEY) !== '0';
  } catch {
    return true;
  }
}

/**
 * Campana de notificaciones en tiempo real para órdenes nuevas (Domicilio y Para llevar).
 * Visible en la barra superior (Caja, Ventas y todos los módulos) con aviso sonoro y redirección directa a /domicilios.
 */
export const DomiciliosBell: React.FC = () => {
  const navigate = useNavigate();
  const canVerDomicilios = useAuthStore((s) => s.can('domicilios:ver'));
  const puedeAceptar = useAuthStore((s) => s.can('domicilios:actualizar_estado'));
  const sucursal = useAuthStore((s) => s.usuario?.sucursal);
  const esRepartidor = useAuthStore((s) => s.usuario?.rol.codigo === 'REPARTIDOR' && s.can('domicilios:ver_propios'));
  const habilitado = env.ENABLE_DELIVERY && (canVerDomicilios || esRepartidor);

  const [ordenesNuevas, setOrdenesNuevas] = useState<OrdenAlerta[]>([]);
  const [cantidad, setCantidad] = useState(0);
  const [abierto, setAbierto] = useState(false);
  const [sonidoActivo, setSonidoActivo] = useState<boolean>(() => leerSonidoActivo());
  const [aceptando, setAceptando] = useState<number | null>(null);
  const [aviso, setAviso] = useState<{ texto: string; error: boolean } | null>(null);
  const [impresion, setImpresion] = useState<{ ticket: TicketImprimibleModel; factura: boolean; entrega: boolean } | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Desbloquear Web Audio tras la primera interacción del usuario en la página
  useEffect(() => {
    if (!habilitado) return;
    const onInteract = () => desbloquearAudioNotificaciones();
    window.addEventListener('pointerdown', onInteract, { once: true });
    window.addEventListener('click', onInteract, { once: true });
    window.addEventListener('keydown', onInteract, { once: true });
    return () => {
      window.removeEventListener('pointerdown', onInteract);
      window.removeEventListener('click', onInteract);
      window.removeEventListener('keydown', onInteract);
    };
  }, [habilitado]);

  const consultarNuevas = useCallback(async () => {
    if (!habilitado) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res = esRepartidor
        ? await domiciliosService.listarDisponibles(1, controller.signal, 15)
        : await domiciliosService.listarPedidos({ estado: 'NUEVO', limit: 20, page: 1 }, controller.signal);
      if (controller.signal.aborted) return;
      setOrdenesNuevas(res.items);
      setCantidad(res.meta.total);
    } catch (err) {
      if (isAbortError(err)) return;
      // Fallo silencioso para no interrumpir la operación en caja/ventas
    }
  }, [habilitado, esRepartidor]);

  useEffect(() => {
    if (!habilitado) return;
    setOrdenesNuevas([]);
    setCantidad(0);
    void consultarNuevas();

    // Se mantiene consultando incluso si el usuario está en otra vista o pestaña para que suene la campana
    const timer = window.setInterval(() => {
      void consultarNuevas();
    }, POLL_MS);

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void consultarNuevas();
      }
    };
    // Re-consultar al instante cuando el cajero acepta o cancela un pedido en /domicilios
    const onDomiciliosUpdated = () => {
      void consultarNuevas();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener(DOMICILIOS_UPDATED_EVENT, onDomiciliosUpdated);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener(DOMICILIOS_UPDATED_EVENT, onDomiciliosUpdated);
      abortRef.current?.abort();
    };
  }, [habilitado, consultarNuevas]);

  const tienePendientes = cantidad > 0;

  // Repite el aviso mientras haya pedidos pendientes para el rol actual.
  useEffect(() => {
    if (!habilitado || !sonidoActivo || !tienePendientes) return;

    reproducirCampanaOrden();
    const ringTimer = window.setInterval(() => {
      reproducirCampanaOrden();
    }, esRepartidor ? RING_REPARTIDOR_MS : RING_INTERVAL_MS);

    return () => {
      window.clearInterval(ringTimer);
    };
  }, [habilitado, sonidoActivo, tienePendientes, esRepartidor]);

  // Cerrar desplegable al hacer clic fuera o presionar Escape
  useEffect(() => {
    if (!abierto) return;
    const onClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setAbierto(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAbierto(false);
    };
    document.addEventListener('mousedown', onClickOutside);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onClickOutside);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [abierto]);

  if (!habilitado) return null;

  const alternarSonido = () => {
    const next = !sonidoActivo;
    setSonidoActivo(next);
    try {
      window.localStorage.setItem(SOUND_STORAGE_KEY, next ? '1' : '0');
    } catch {
      // Ignorar
    }
    if (next) {
      desbloquearAudioNotificaciones();
      reproducirCampanaOrden();
    }
  };

  const irADomicilios = () => {
    setAbierto(false);
    navigate('/domicilios');
  };

  async function aceptarPedido(orden: OrdenAlerta) {
    if (!puedeAceptar || !sucursal || aceptando !== null) return;
    setAceptando(orden.id);
    setAviso(null);
    try {
      const actualizado = await domiciliosService.actualizarEstado(orden.id, { estadoNuevo: 'EN_PREPARACION' });
      setAviso({ texto: `${actualizado.numeroPedido} enviado a cocina.`, error: false });
      window.dispatchEvent(new Event(DOMICILIOS_UPDATED_EVENT));
      if (actualizado.comanda) {
        setAbierto(false);
        setImpresion({
          ticket: construirTicketEntregaDesdePedido(actualizado, sucursal, actualizado.ticket),
          factura: Boolean(actualizado.ticket),
          entrega: actualizado.tipoEntrega === 'DELIVERY',
        });
      }
    } catch (err) {
      setAviso({ texto: err instanceof Error ? err.message : 'No se pudo enviar el pedido a cocina.', error: true });
      void consultarNuevas();
    } finally {
      setAceptando(null);
    }
  }

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => {
          desbloquearAudioNotificaciones();
          setAbierto((v) => !v);
        }}
        aria-expanded={abierto}
        aria-haspopup="menu"
        aria-label={
          esRepartidor ? `Pedidos disponibles para repartir (${cantidad})` : cantidad > 0
            ? `Órdenes nuevas a domicilio o para llevar (${cantidad})`
            : 'Órdenes a domicilio y para llevar (sin pendientes)'
        }
        title={
          esRepartidor ? 'Pedidos listos para repartir' : cantidad > 0
            ? `${cantidad} orden(es) nueva(s) a domicilio / para llevar`
            : 'Órdenes a domicilio y para llevar'
        }
        className={`relative inline-flex min-h-[38px] items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-extrabold transition ${
          cantidad > 0
            ? 'border-red-300 bg-red-50 text-red-700 shadow-sm hover:bg-red-100'
            : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-brand-300 hover:bg-brand-50 hover:text-brand-700'
        }`}
      >
        {cantidad > 0 ? (
          <BellRing className="h-4 w-4 animate-bounce text-red-600" aria-hidden="true" />
        ) : (
          <Bell className="h-4 w-4 text-slate-600" aria-hidden="true" />
        )}
        <span className="hidden sm:inline">
          {cantidad > 0 ? `${cantidad} orden${cantidad === 1 ? '' : 'es'}` : 'Pedidos'}
        </span>
        {cantidad > 0 && (
          <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-red-600 px-1.5 text-[11px] font-black text-white">
            {cantidad}
          </span>
        )}
      </button>

      {abierto && (
        <div
          role="menu"
          className="absolute right-0 z-50 mt-2 w-80 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl sm:w-96"
        >
          <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-3">
            <div>
              <p className="text-xs font-extrabold text-slate-900">
                {esRepartidor ? 'Pedidos listos para repartir' : 'Órdenes nuevas (Domicilio y Para llevar)'}
              </p>
              <p className="text-[11px] text-slate-500">
                {cantidad > 0
                  ? `${cantidad} ${esRepartidor ? 'sin tomar' : 'pendiente(s) de confirmar en caja'}`
                  : 'Al día · esperando nuevos pedidos'}
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  desbloquearAudioNotificaciones();
                  reproducirCampanaOrden();
                }}
                title="Probar sonido de campana"
                className="inline-flex h-8 items-center rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-bold text-slate-600 transition hover:bg-slate-100"
              >
                Probar
              </button>
              <button
                type="button"
                onClick={alternarSonido}
                title={sonidoActivo ? 'Silenciar campana' : 'Activar sonido de campana'}
                aria-label={sonidoActivo ? 'Silenciar campana' : 'Activar sonido de campana'}
                className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-[11px] font-bold transition ${
                  sonidoActivo
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                    : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-100'
                }`}
              >
                {sonidoActivo ? (
                  <>
                    <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Sonido</span>
                  </>
                ) : (
                  <>
                    <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Mudo</span>
                  </>
                )}
              </button>
            </div>
          </div>
          {aviso && <p role={aviso.error ? 'alert' : 'status'} className={`px-4 py-2 text-xs font-semibold ${aviso.error ? 'text-red-700' : 'text-emerald-800'}`}>{aviso.texto}</p>}

          <div className="max-h-80 divide-y divide-slate-100 overflow-y-auto">
            {ordenesNuevas.length === 0 ? (
              <div className="px-4 py-6 text-center text-xs text-slate-500">
                {esRepartidor ? 'No hay pedidos listos sin tomar.' : 'No hay órdenes nuevas a domicilio ni para llevar en este momento.'}
              </div>
            ) : (
              ordenesNuevas.map((orden) => (
                <div key={orden.id} className="space-y-1">
                <button
                  type="button"
                  role="menuitem"
                  onClick={irADomicilios}
                  className="flex w-full items-start justify-between gap-3 px-4 py-3 text-left transition hover:bg-brand-50/60"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-black text-slate-900">
                        {orden.numeroPedido}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          orden.tipoEntrega === 'LLEVAR'
                            ? 'bg-sky-100 text-sky-800'
                            : 'bg-amber-100 text-amber-900'
                        }`}
                      >
                        {orden.tipoEntrega === 'LLEVAR' ? (
                          <>
                            <Store className="h-3 w-3" aria-hidden="true" />
                            Para llevar
                          </>
                        ) : (
                          <>
                            <Bike className="h-3 w-3" aria-hidden="true" />
                            Domicilio
                          </>
                        )}
                      </span>
                      {orden.origen === 'WEB' && (
                        <span className="inline-flex items-center gap-0.5 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-700">
                          <Globe className="h-3 w-3" aria-hidden="true" />
                          Web
                        </span>
                      )}
                    </div>
                    {(orden.clienteNombre || orden.zonaNombre) && <p className="truncate text-xs font-semibold text-slate-700">
                      {[orden.clienteNombre, orden.zonaNombre].filter(Boolean).join(' · ')}
                    </p>}
                    <p className="flex items-center gap-1 text-[11px] text-slate-500">
                      <Clock className="h-3 w-3" aria-hidden="true" />
                      {formatDateTime(orden.createdAt)}{orden.detalles && ` · ${orden.detalles.length} ítem(s)`}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <span className="text-xs font-black text-brand-700">
                      {formatCurrency(orden.total)}
                    </span>
                    <ChevronRight className="h-4 w-4 text-slate-400" aria-hidden="true" />
                  </div>
                </button>
                {!esRepartidor && puedeAceptar && (
                  <button type="button" role="menuitem" disabled={aceptando !== null}
                    aria-label={`Aceptar y enviar a cocina ${orden.numeroPedido}`}
                    onClick={() => void aceptarPedido(orden)}
                    className="mx-4 mb-3 min-h-10 rounded-lg border border-emerald-300 bg-emerald-50 px-3 text-xs font-bold text-emerald-900 hover:bg-emerald-100 disabled:opacity-50">
                    {aceptando === orden.id ? 'Enviando…' : 'Aceptar y enviar a cocina'}
                  </button>
                )}
                </div>
              ))
            )}
          </div>

          <div className="border-t border-slate-200 bg-slate-50 px-4 py-2.5">
            <button
              type="button"
              onClick={irADomicilios}
              className="flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl bg-brand-700 px-3 text-xs font-extrabold text-white transition hover:bg-brand-800"
            >
              <span>{esRepartidor ? 'Ver pedidos pendientes' : 'Ver todas en Servicio a Domicilio'}</span>
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}
      {impresion && createPortal(
        <React.Suspense fallback={null}>
          <PrintTicketsModal ticket={impresion.ticket} includeFactura={impresion.factura} includeComanda
            includeComandaMostrador={!impresion.factura} includeEntrega={impresion.entrega} reimpresionComanda={false}
            autoPrint onClose={() => setImpresion(null)} />
        </React.Suspense>, document.body,
      )}
    </div>
  );
};
