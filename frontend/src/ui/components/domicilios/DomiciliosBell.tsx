import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, BellRing, Volume2, VolumeX } from 'lucide-react';
import { env } from '../../../config/env';
import { domiciliosService } from '../../../services/domicilios.service';
import { isAbortError } from '../../../services/httpClient';
import { useAuthStore } from '../../../store/auth.store';
import {
  desbloquearAudioNotificaciones,
  reproducirCampanaOrden,
} from '../../../utils/notificationSound';

const POLL_MS = 10_000;
const RING_INTERVAL_MS = 1_000;
const SOUND_STORAGE_KEY = 'pos_gt_domicilios_bell_sound_v1';
export const DOMICILIOS_UPDATED_EVENT = 'pos:domicilios-updated';

function leerSonidoActivo(): boolean {
  if (typeof window === 'undefined' || !window.localStorage) return true;
  try {
    return window.localStorage.getItem(SOUND_STORAGE_KEY) !== '0';
  } catch {
    return true;
  }
}

/**
 * Campana de notificaciones en tiempo real para órdenes nuevas (Domicilio y Para llevar)
 * y pedidos disponibles para repartidores.
 * - Al hacer clic en el botón "Pedidos" redirige directamente a `/domicilios`.
 * - Mientras existan órdenes pendientes y el sonido esté activo, emite timbre cada 1 segundo.
 */
export const DomiciliosBell: React.FC = () => {
  const navigate = useNavigate();
  const canVerDomicilios = useAuthStore((s) => s.can('domicilios:ver'));
  const esRepartidor = useAuthStore(
    (s) => s.usuario?.rol.codigo === 'REPARTIDOR' && s.can('domicilios:ver_propios'),
  );
  const habilitado = env.ENABLE_DELIVERY && (canVerDomicilios || esRepartidor);

  const [cantidad, setCantidad] = useState(0);
  const [sonidoActivo, setSonidoActivo] = useState<boolean>(() => leerSonidoActivo());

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
      // Para repartidores la campana suena solo por pedidos ya LISTOS para recoger (los EN_PREPARACION son informativos)
      const pendientes = esRepartidor
        ? res.items.filter((item) => item.estado === 'LISTO').length
        : res.meta.total;
      setCantidad(pendientes);
    } catch (err) {
      if (isAbortError(err)) return;
      // Fallo silencioso para no interrumpir la operación en caja/ventas
    }
  }, [habilitado, esRepartidor]);

  useEffect(() => {
    if (!habilitado) return;
    setCantidad(0);
    void consultarNuevas();

    const timer = window.setInterval(() => {
      void consultarNuevas();
    }, POLL_MS);

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void consultarNuevas();
      }
    };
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

  // Timbre persistente cada 1 segundo mientras existan órdenes pendientes y sonido activo
  useEffect(() => {
    if (!habilitado || !sonidoActivo || !tienePendientes) return;

    reproducirCampanaOrden();
    const ringTimer = window.setInterval(() => {
      reproducirCampanaOrden();
    }, RING_INTERVAL_MS);

    return () => {
      window.clearInterval(ringTimer);
    };
  }, [habilitado, sonidoActivo, tienePendientes]);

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
    desbloquearAudioNotificaciones();
    navigate('/domicilios');
  };

  return (
    <div className="inline-flex items-center gap-1">
      <button
        type="button"
        onClick={irADomicilios}
        aria-label={
          esRepartidor
            ? `Pedidos disponibles para repartir (${cantidad})`
            : cantidad > 0
              ? `Órdenes nuevas a domicilio o para llevar (${cantidad})`
              : 'Órdenes a domicilio y para llevar (sin pendientes)'
        }
        title={
          esRepartidor
            ? 'Pedidos listos para repartir · Ir a pedidos a domicilio'
            : cantidad > 0
              ? `${cantidad} orden(es) nueva(s) · Ir a pedidos a domicilio`
              : 'Ir a pedidos a domicilio'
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

      <button
        type="button"
        onClick={alternarSonido}
        title={sonidoActivo ? 'Silenciar campana de pedidos' : 'Activar sonido de campana'}
        aria-label={sonidoActivo ? 'Silenciar campana de pedidos' : 'Activar sonido de campana'}
        className={`inline-flex h-[38px] w-[38px] items-center justify-center rounded-full border transition ${
          sonidoActivo
            ? 'border-slate-200 bg-slate-50 text-slate-600 hover:border-brand-300 hover:bg-brand-50 hover:text-brand-700'
            : 'border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100'
        }`}
      >
        {sonidoActivo ? (
          <Volume2 className="h-4 w-4" aria-hidden="true" />
        ) : (
          <VolumeX className="h-4 w-4" aria-hidden="true" />
        )}
      </button>
    </div>
  );
};
