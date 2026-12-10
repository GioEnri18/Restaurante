import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Bike,
  CheckCircle2,
  ChefHat,
  Clock,
  DollarSign,
  ExternalLink,
  Eye,
  Globe,
  MapPin,
  Phone,
  Printer,
  RefreshCw,
  SlidersHorizontal,
  Store,
  Truck,
  User,
  XCircle,
} from 'lucide-react';
import { env } from '../../config/env';
import {
  DomiciliosResumenModel,
  EstadoPedidoDomicilio,
  ModalidadPagoDomicilio,
  PaginationMeta,
  PedidoDomicilioModel,
  TicketImprimibleModel,
  TipoEntregaPedido,
  ZonaEntregaModel,
} from '../../models';
import {
  construirTicketEntregaDesdePedido,
  domiciliosService,
} from '../../services/domicilios.service';
import { isAbortError } from '../../services/httpClient';
import { useAuthStore } from '../../store/auth.store';
import { formatCurrency, formatDateTime } from '../../utils/formatters';
import { fechaGuatemala } from '../../utils/periodos';
import { Alert } from '../components/common/Alert';
import { Badge } from '../components/common/Badge';
import { EmptyState } from '../components/common/EmptyState';
import { Field } from '../components/common/Field';
import { Modal } from '../components/common/Modal';
import { Pagination } from '../components/common/Pagination';
import { TableSkeleton } from '../components/common/TableSkeleton';
import { ClientesWebPanel } from '../components/domicilios/ClientesWebPanel';
import { DOMICILIOS_UPDATED_EVENT } from '../components/domicilios/DomiciliosBell';
import { LiquidarPedidoModal } from '../components/domicilios/LiquidarPedidoModal';
import { MotoristasPanel } from '../components/domicilios/MotoristasPanel';
import { ProgresoPedido } from '../components/domicilios/ProgresoPedido';
import { RecargoDomicilioPanel } from '../components/domicilios/RecargoDomicilioPanel';
import { ZonasEntregaPanel } from '../components/domicilios/ZonasEntregaPanel';
import { PrintTicketsModal } from '../components/print/PrintTicketsModal';

const ETIQUETA_ESTADO: Record<EstadoPedidoDomicilio, string> = {
  NUEVO: 'Nuevo',
  EN_PREPARACION: 'En cocina',
  LISTO: 'Listo',
  EN_RUTA: 'En ruta',
  ENTREGADO: 'Entregado',
  CANCELADO: 'Cancelado',
  FALLIDO: 'Fallido',
};

const BADGE_ESTADO: Record<
  EstadoPedidoDomicilio,
  'neutral' | 'info' | 'warning' | 'success' | 'danger'
> = {
  NUEVO: 'info',
  EN_PREPARACION: 'warning',
  LISTO: 'success',
  EN_RUTA: 'info',
  ENTREGADO: 'success',
  CANCELADO: 'neutral',
  FALLIDO: 'danger',
};

const POLL_INTERVAL_MS = 10000;
const COLOR_ACCION: Partial<Record<EstadoPedidoDomicilio, string>> = {
  EN_PREPARACION: 'bg-amber-600 hover:bg-amber-700',
  LISTO: 'bg-teal-600 hover:bg-teal-700',
  EN_RUTA: 'bg-blue-600 hover:bg-blue-700',
  ENTREGADO: 'bg-emerald-600 hover:bg-emerald-700',
};

const BORDE_ESTADO: Record<EstadoPedidoDomicilio, string> = {
  NUEVO: 'border-l-sky-500',
  EN_PREPARACION: 'border-l-amber-500',
  LISTO: 'border-l-teal-500',
  EN_RUTA: 'border-l-blue-500',
  ENTREGADO: 'border-l-emerald-500',
  CANCELADO: 'border-l-slate-300',
  FALLIDO: 'border-l-rose-400',
};

export const DomiciliosPage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const usuario = useAuthStore((s) => s.usuario);
  const can = useAuthStore((s) => s.can);

  const canVerTodos = can('domicilios:ver');
  const esVistaRepartidor = usuario?.rol.codigo === 'REPARTIDOR' ||
    (!canVerTodos && can('domicilios:ver_propios'));
  const canActualizar = can('domicilios:actualizar_estado');
  const canCancelar = can('domicilios:cancelar');
  const canLiquidar = can('domicilios:liquidar');
  const canConfigurar = can('domicilios:configurar');
  const canAnularFacturaDirecto = can('facturas:anular');
  const rolCodigo = usuario?.rol.codigo ?? '';
  const puedeVerMotoristas = ['ADMIN', 'CAJERO'].includes(rolCodigo) && canVerTodos;
  const puedeConsultarCatalogos = canConfigurar || puedeVerMotoristas;
  const esRepartidor = rolCodigo === 'REPARTIDOR';
  const verEntregados = esRepartidor && searchParams.get('vista') === 'entregados';
  const verDisponibles = esRepartidor && !verEntregados;
  const [disponiblesPage, setDisponiblesPage] = useState(1);
  const [disponiblesMeta, setDisponiblesMeta] = useState({ page: 1, limit: 20, total: 0, totalPages: 1 });
  const [disponibles, setDisponibles] = useState<Awaited<ReturnType<typeof domiciliosService.listarDisponibles>>['items']>([]);

  const tabParam = searchParams.get('tab');
  const tab = (puedeVerMotoristas && tabParam === 'motoristas') ||
    ((canConfigurar && tabParam === 'recargo') || (puedeConsultarCatalogos && (tabParam === 'zonas' || tabParam === 'clientes'))) ? tabParam : 'pedidos';
  const [estadoFiltro, setEstadoFiltro] = useState<EstadoPedidoDomicilio | ''>('');
  const [modalidadFiltro, setModalidadFiltro] = useState<ModalidadPagoDomicilio | ''>('');
  const [tipoEntregaFiltro, setTipoEntregaFiltro] = useState<TipoEntregaPedido | ''>('');
  const [soloPendientes, setSoloPendientes] = useState(
    () => searchParams.get('pendientes') === 'true',
  );
  const [page, setPage] = useState(1);
  const [fechaAsignacion, setFechaAsignacion] = useState('');

  const [pedidos, setPedidos] = useState<PedidoDomicilioModel[]>([]);
  const [resumen, setResumen] = useState<DomiciliosResumenModel | null>(null);
  const [meta, setMeta] = useState<PaginationMeta>({ page: 1, limit: 20, total: 0, totalPages: 1 });
  const [zonas, setZonas] = useState<ZonaEntregaModel[]>([]);
  const [zonaFiltro, setZonaFiltro] = useState<number | ''>('');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [procesandoId, setProcesandoId] = useState<number | null>(null);
  const [mostrarFiltros, setMostrarFiltros] = useState(false);
  const [subVistaRepartidor, setSubVistaRepartidor] = useState<'mis-entregas' | 'disponibles' | null>(null);

  // Modales operativos
  const [detallePedido, setDetallePedido] = useState<PedidoDomicilioModel | null>(null);
  const [liquidarTarget, setLiquidarTarget] = useState<PedidoDomicilioModel | null>(null);
  const [cierreTarget, setCierreTarget] = useState<{
    pedido: PedidoDomicilioModel;
    estadoNuevo: 'CANCELADO' | 'FALLIDO';
  } | null>(null);
  const [motivoCierre, setMotivoCierre] = useState('');
  const [supUser, setSupUser] = useState('');
  const [supPass, setSupPass] = useState('');
  const [ticketImprimir, setTicketImprimir] = useState<{
    ticket: TicketImprimibleModel;
    documento: 'recepcion' | 'recepcion-facturada' | 'cocina' | 'entrega' | 'factura';
    automatico: boolean;
    esReimpresion?: boolean;
  } | null>(null);

  const ultimoServerTimeRef = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const cargarCatalogos = useCallback(async () => {
    if (esVistaRepartidor) return;
    try {
      const zs = await domiciliosService.listarZonas(false);
      setZonas(zs);
    } catch {
      // Catálogos auxiliares opcionales
    }
  }, [esVistaRepartidor]);

  const cargarPedidos = useCallback(
    async (opts?: { incremental?: boolean; targetPage?: number; targetDisponiblesPage?: number }) => {
      const incremental = Boolean(opts?.incremental && ultimoServerTimeRef.current && !esRepartidor);
      const paginaConsulta = opts?.targetPage ?? page;

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      if (!opts?.incremental) setLoading(true);
      try {
        const [res, disponiblesRes] = await Promise.all([
          domiciliosService.listarPedidos(
            {
              page: incremental ? 1 : paginaConsulta,
              limit: 20,
              estado: verEntregados ? 'ENTREGADO' : soloPendientes ? '' : estadoFiltro,
              modalidadPago: soloPendientes ? '' : modalidadFiltro,
              tipoEntrega: tipoEntregaFiltro,
              zonaEntregaId: zonaFiltro,
              pendientesLiquidar: soloPendientes,
              soloActivos: esVistaRepartidor ? !verEntregados : undefined,
              fechaAsignacion: esVistaRepartidor ? fechaAsignacion || undefined : undefined,
              desde: incremental ? ultimoServerTimeRef.current ?? undefined : undefined,
            },
            controller.signal,
          ),
          verDisponibles ? domiciliosService.listarDisponibles(opts?.targetDisponiblesPage ?? disponiblesPage, controller.signal) : null,
        ]);
        if (disponiblesRes) {
          setDisponibles(disponiblesRes.items);
          setDisponiblesMeta(disponiblesRes.meta);
        }

        ultimoServerTimeRef.current = res.serverTime;
        setResumen(res.resumen);
        setError(null);

        if (incremental) {
          if (res.items.length > 0) {
            setPedidos((prev) => {
              const mapa = new Map(prev.map((p) => [p.id, p]));
              for (const cambio of res.items) {
                mapa.set(cambio.id, cambio);
              }
              return Array.from(mapa.values()).sort(
                (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
              );
            });
          }
        } else {
          setPedidos(res.items);
          setMeta(res.meta);
        }
      } catch (err) {
        if (isAbortError(err)) return;
        setError(err instanceof Error ? err.message : 'Error cargando pedidos a domicilio');
      } finally {
        if (!controller.signal.aborted && !incremental) {
          setLoading(false);
        }
      }
    },
    [page, estadoFiltro, modalidadFiltro, tipoEntregaFiltro, soloPendientes, zonaFiltro, esVistaRepartidor, esRepartidor, verDisponibles, verEntregados, disponiblesPage, fechaAsignacion],
  );

  useEffect(() => {
    setPage(1);
    setDisponiblesPage(1);
  }, [verEntregados]);

  useEffect(() => {
    void cargarCatalogos();
  }, [cargarCatalogos]);

  useEffect(() => {
    if (tab !== 'pedidos') return;
    ultimoServerTimeRef.current = null;
    void cargarPedidos({ incremental: false });
  }, [tab, cargarPedidos]);

  // Polling incremental respetando visibilidad de la pestaña
  useEffect(() => {
    if (tab !== 'pedidos') return;
    const ejecutarPoll = () => {
      if (document.visibilityState === 'visible') {
        void cargarPedidos({ incremental: true });
      }
    };
    const timer = window.setInterval(ejecutarPoll, POLL_INTERVAL_MS);
    const onVisChange = () => {
      if (document.visibilityState === 'visible') void cargarPedidos({ incremental: true });
    };
    document.addEventListener('visibilitychange', onVisChange);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisChange);
      abortRef.current?.abort();
    };
  }, [tab, cargarPedidos]);

  const abrirDetalle = async (id: number) => {
    setError(null);
    try {
      setDetallePedido(await domiciliosService.obtenerPedido(id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cargar el detalle del pedido');
    }
  };

  const handleAvanzarEstado = async (
    pedido: PedidoDomicilioModel,
    estadoNuevo: EstadoPedidoDomicilio,
  ) => {
    setProcesandoId(pedido.id);
    setError(null);
    setFeedback(null);
    try {
      const act = await domiciliosService.actualizarEstado(pedido.id, { estadoNuevo });
      if (estadoNuevo === 'EN_PREPARACION' && act.comanda) {
        imprimirPedido(act, 'recepcion-facturada', true, act.ticket);
      } else if (estadoNuevo === 'EN_RUTA' && act.ticket) {
        setTicketImprimir({ ticket: act.ticket, documento: 'factura', automatico: true });
      }
      setFeedback(`Pedido ${act.numeroPedido} actualizado a ${ETIQUETA_ESTADO[estadoNuevo]}.`);
      window.dispatchEvent(new Event(DOMICILIOS_UPDATED_EVENT));
      await cargarPedidos({ incremental: false });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo actualizar el estado');
    } finally {
      setProcesandoId(null);
    }
  };

  async function gestionarComoRepartidor(id: number, accion: 'tomar' | 'confirmar') {
    if (procesandoId !== null) return;
    setProcesandoId(id);
    setError(null);
    setFeedback(null);
    try {
      if (accion === 'tomar') {
        await domiciliosService.tomarPedido(id);
        setPage(1);
        setDisponiblesPage(1);
        setSubVistaRepartidor('mis-entregas');
        setFeedback('Pedido aceptado. Ya estás en ruta con esta entrega.');
        if (fechaAsignacion) setFechaAsignacion('');
        else await cargarPedidos({ targetPage: 1, targetDisponiblesPage: 1 });
      } else {
        await domiciliosService.confirmarCobroRepartidor(id);
        setFeedback('Confirmaste la entrega del cobro. Caja ya puede liquidar el pedido.');
        await cargarPedidos({ incremental: false });
      }
      window.dispatchEvent(new Event(DOMICILIOS_UPDATED_EVENT));
    } catch (err) {
      await cargarPedidos({ incremental: false });
      setError(err instanceof Error ? err.message : 'No se pudo actualizar el pedido.');
    } finally {
      setProcesandoId(null);
    }
  }

  const confirmarCierreNegativo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cierreTarget) return;
    setProcesandoId(cierreTarget.pedido.id);
    setError(null);
    setFeedback(null);
    try {
      const requiereSup =
        cierreTarget.pedido.modalidadPago === 'PREPAGADO' && !canAnularFacturaDirecto;
      const act = await domiciliosService.actualizarEstado(cierreTarget.pedido.id, {
        estadoNuevo: cierreTarget.estadoNuevo,
        motivo: motivoCierre.trim(),
        ...(requiereSup
          ? { autorizacionSupervisor: { identifier: supUser.trim(), password: supPass } }
          : {}),
      });
      setCierreTarget(null);
      setMotivoCierre('');
      setSupUser('');
      setSupPass('');
      setFeedback(
        `Pedido ${act.numeroPedido} marcado como ${ETIQUETA_ESTADO[act.estado]}.${act.mermaGenerada ? ' Se generó merma automática.' : ''}`,
      );
      window.dispatchEvent(new Event(DOMICILIOS_UPDATED_EVENT));
      await cargarPedidos({ incremental: false });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cerrar el pedido');
    } finally {
      setProcesandoId(null);
    }
  };

  const imprimirPedido = (
    pedido: PedidoDomicilioModel,
    documento: 'recepcion' | 'recepcion-facturada' | 'cocina' | 'entrega',
    automatico = false,
    ticketVenta?: TicketImprimibleModel,
    esReimpresion = !automatico,
  ) => {
    const sucursal = usuario?.sucursal
      ? {
          nombre: usuario.sucursal.nombre,
          nit: usuario.sucursal.nit,
          direccion: usuario.sucursal.direccion,
          telefono: usuario.sucursal.telefono,
        }
      : { nombre: env.APP_NAME, nit: 'CF', direccion: 'Guatemala', telefono: null };
    const ticket = construirTicketEntregaDesdePedido(pedido, sucursal, ticketVenta);
    setTicketImprimir({ ticket, documento, automatico, esReimpresion });
  };

  const botonesSiguienteEstado = useMemo(() => {
    return (pedido: PedidoDomicilioModel): EstadoPedidoDomicilio | null => {
      if (!canActualizar) return null;
      if (rolCodigo === 'CHEF') {
        if (pedido.estado === 'NUEVO') return 'EN_PREPARACION';
        if (pedido.estado === 'EN_PREPARACION') return 'LISTO';
        return null;
      }
      if (rolCodigo === 'REPARTIDOR' || esVistaRepartidor) {
        if (pedido.estado === 'LISTO') return 'EN_RUTA';
        if (pedido.estado === 'EN_RUTA') return 'ENTREGADO';
        return null;
      }
      if (pedido.estado === 'NUEVO') return 'EN_PREPARACION';
      if (pedido.estado === 'EN_PREPARACION') return 'LISTO';
      if (pedido.estado === 'LISTO') {
        // Solo el motorista pone en ruta un pedido a domicilio al aceptarlo
        return pedido.tipoEntrega === 'LLEVAR' ? 'ENTREGADO' : null;
      }
      if (pedido.estado === 'EN_RUTA') return 'ENTREGADO';
      return null;
    };
  }, [canActualizar, rolCodigo, esVistaRepartidor]);

  const requiereSupervisorCierre = Boolean(
    cierreTarget &&
      cierreTarget.pedido.modalidadPago === 'PREPAGADO' &&
      !canAnularFacturaDirecto,
  );

  const filtrosSecundariosActivos =
    (tipoEntregaFiltro ? 1 : 0) +
    (modalidadFiltro && !soloPendientes ? 1 : 0) +
    (zonaFiltro ? 1 : 0) +
    (!soloPendientes && (estadoFiltro === 'CANCELADO' || estadoFiltro === 'FALLIDO') ? 1 : 0);

  const hayAlgunFiltro = Boolean(
    estadoFiltro || modalidadFiltro || tipoEntregaFiltro || zonaFiltro || soloPendientes,
  );

  const subVistaRepartidorActiva: 'mis-entregas' | 'disponibles' =
    subVistaRepartidor ??
    (pedidos.length === 0 && disponibles.length > 0 ? 'disponibles' : 'mis-entregas');

  const limpiarTodosLosFiltros = () => {
    setEstadoFiltro('');
    setModalidadFiltro('');
    setTipoEntregaFiltro('');
    setZonaFiltro('');
    setSoloPendientes(false);
    setPage(1);
  };

  return (
    <div className="space-y-4">
      {/* Encabezado limpio y navegación organizada */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-brand-100 text-brand-700">
              <Bike className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-xl font-extrabold text-slate-900 sm:text-2xl">
                {esRepartidor
                  ? verEntregados
                    ? 'Pedidos entregados'
                    : 'Mis entregas'
                  : esVistaRepartidor
                    ? 'Servicio a domicilio · Mis entregas'
                    : 'Servicio a domicilio'}
              </h1>
              <p className="text-xs text-slate-500">
                {esRepartidor
                  ? verEntregados
                    ? 'Confirma los cobros entregados a caja y revisa tu historial.'
                    : 'Toma pedidos listos y actualiza el estado de tus entregas.'
                  : esVistaRepartidor
                    ? 'Entregas activas asignadas a tu usuario'
                    : 'Gestiona pedidos web, domicilio, para llevar y liquidaciones'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!esVistaRepartidor && env.ENABLE_DELIVERY && env.ENABLE_PUBLIC_ORDERS && (
              <a
                href="/pedir"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-brand-200 bg-brand-50 px-3 text-xs font-bold text-brand-800 transition hover:bg-brand-100"
              >
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                Menú público
              </a>
            )}

            {tab === 'pedidos' && (
              <button
                type="button"
                onClick={() => void cargarPedidos({ incremental: false })}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 transition hover:bg-slate-50"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Actualizar
              </button>
            )}
          </div>
        </div>

        {/* Pestañas claras: Operación vs Configuración */}
        {puedeConsultarCatalogos && !esVistaRepartidor && (
          <nav
            aria-label="Secciones de servicio a domicilio"
            className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-3"
          >
            <button
              type="button"
              onClick={() => setSearchParams({})}
              className={`min-h-[38px] rounded-xl px-3.5 text-xs font-extrabold transition ${
                tab === 'pedidos'
                  ? 'bg-slate-900 text-white shadow-sm'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              Pedidos
            </button>
            {puedeVerMotoristas && (
              <button
                type="button"
                onClick={() => setSearchParams({ tab: 'motoristas' })}
                aria-pressed={tab === 'motoristas'}
                className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-extrabold transition ${
                  tab === 'motoristas'
                    ? 'bg-slate-900 text-white shadow-sm'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Truck className="h-3.5 w-3.5" aria-hidden="true" />
                Motoristas
              </button>
            )}

            <span className="mx-1 hidden h-5 w-px bg-slate-200 sm:inline-block" aria-hidden="true" />

            <button
              type="button"
              onClick={() => setSearchParams({ tab: 'zonas' })}
              className={`min-h-[38px] rounded-xl px-3 text-xs font-bold transition ${
                tab === 'zonas'
                  ? 'bg-brand-50 text-brand-800 ring-1 ring-brand-200'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              Zonas
            </button>
            {canConfigurar && (
              <button
                type="button"
                onClick={() => setSearchParams({ tab: 'recargo' })}
                className={`min-h-[38px] rounded-xl px-3 text-xs font-bold transition ${
                  tab === 'recargo'
                    ? 'bg-brand-50 text-brand-800 ring-1 ring-brand-200'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                Precios a domicilio
              </button>
            )}
            <button
              type="button"
              onClick={() => setSearchParams({ tab: 'clientes' })}
              className={`min-h-[38px] rounded-xl px-3 text-xs font-bold transition ${
                tab === 'clientes'
                  ? 'bg-brand-50 text-brand-800 ring-1 ring-brand-200'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              Clientes web
            </button>
          </nav>
        )}
      </div>

      {error && <Alert type="error" message={error} />}
      {feedback && <Alert type="success" message={feedback} />}

      {tab === 'zonas' && puedeConsultarCatalogos ? (
        <ZonasEntregaPanel puedeEditar={canConfigurar} onZonasActualizadas={() => void cargarCatalogos()} />
      ) : tab === 'recargo' && canConfigurar ? (
        <RecargoDomicilioPanel />
      ) : tab === 'clientes' && puedeConsultarCatalogos ? (
        <ClientesWebPanel puedeEditar={canConfigurar} />
      ) : tab === 'motoristas' && puedeVerMotoristas ? (
        <MotoristasPanel />
      ) : (
        <>
          {/* Barra única de estados + filtros secundarios plegables (solo personal) */}
          {!esVistaRepartidor && (
            <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setSoloPendientes(false);
                      setEstadoFiltro('');
                      setPage(1);
                    }}
                    className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3 text-xs font-extrabold transition ${
                      !estadoFiltro && !soloPendientes
                        ? 'bg-slate-900 text-white shadow-sm'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    Todos
                  </button>

                  {resumen &&
                    (
                      [
                        { label: 'Nuevos', est: 'NUEVO' as const, val: resumen.porEstado.NUEVO, badge: 'bg-sky-100 text-sky-900' },
                        { label: 'En cocina', est: 'EN_PREPARACION' as const, val: resumen.porEstado.EN_PREPARACION, badge: 'bg-amber-100 text-amber-900' },
                        { label: 'Listos', est: 'LISTO' as const, val: resumen.porEstado.LISTO, badge: 'bg-teal-100 text-teal-900' },
                        { label: 'En ruta', est: 'EN_RUTA' as const, val: resumen.porEstado.EN_RUTA, badge: 'bg-blue-100 text-blue-900' },
                        { label: 'Entregados', est: 'ENTREGADO' as const, val: resumen.porEstado.ENTREGADO, badge: 'bg-emerald-100 text-emerald-900' },
                      ]
                    ).map((k) => {
                      const activo = estadoFiltro === k.est && !soloPendientes;
                      return (
                        <button
                          key={k.est}
                          type="button"
                          onClick={() => {
                            setSoloPendientes(false);
                            setEstadoFiltro(activo ? '' : k.est);
                            setPage(1);
                          }}
                          className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3 text-xs font-bold transition ${
                            activo
                              ? 'bg-brand-700 text-white shadow-sm'
                              : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                          }`}
                        >
                          <span>{k.label}</span>
                          <span
                            className={`rounded-full px-1.5 py-0.5 text-[10px] font-black ${
                              activo ? 'bg-white/20 text-white' : k.val > 0 ? k.badge : 'bg-slate-200/80 text-slate-500'
                            }`}
                          >
                            {k.val}
                          </span>
                        </button>
                      );
                    })}

                  {resumen && (
                    <button
                      type="button"
                      onClick={() => {
                        setSoloPendientes(!soloPendientes);
                        setEstadoFiltro('');
                        setPage(1);
                      }}
                      className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3 text-xs font-extrabold transition ${
                        soloPendientes
                          ? 'bg-violet-700 text-white shadow-sm'
                          : resumen.pendientesLiquidarCount > 0
                            ? 'bg-violet-100 text-violet-900 hover:bg-violet-200'
                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      <span>Sin liquidar</span>
                      <span
                        className={`rounded-full px-1.5 py-0.5 text-[10px] font-black ${
                          soloPendientes
                            ? 'bg-white/20 text-white'
                            : resumen.pendientesLiquidarCount > 0
                              ? 'bg-violet-700 text-white'
                              : 'bg-slate-200 text-slate-500'
                        }`}
                      >
                        {resumen.pendientesLiquidarCount}
                      </span>
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    aria-expanded={mostrarFiltros}
                    onClick={() => setMostrarFiltros((prev) => !prev)}
                    className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition ${
                      mostrarFiltros || filtrosSecundariosActivos > 0
                        ? 'border-brand-300 bg-brand-50 text-brand-800'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Filtros</span>
                    {filtrosSecundariosActivos > 0 && (
                      <span className="rounded-full bg-brand-700 px-1.5 py-0.5 text-[10px] font-black text-white">
                        {filtrosSecundariosActivos}
                      </span>
                    )}
                  </button>

                  {hayAlgunFiltro && (
                    <button
                      type="button"
                      onClick={limpiarTodosLosFiltros}
                      className="min-h-[38px] rounded-xl px-2.5 text-xs font-bold text-slate-500 transition hover:bg-slate-100 hover:text-slate-800"
                    >
                      Limpiar
                    </button>
                  )}
                </div>
              </div>

              {mostrarFiltros && (
                <div className="grid grid-cols-1 gap-3 border-t border-slate-100 pt-3 sm:grid-cols-2 lg:grid-cols-4">
                  <Field label="Tipo de entrega">
                    <select
                      value={tipoEntregaFiltro}
                      onChange={(e) => {
                        setTipoEntregaFiltro(e.target.value as TipoEntregaPedido | '');
                        setPage(1);
                      }}
                      className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
                    >
                      <option value="">Todos</option>
                      <option value="DELIVERY">Domicilio</option>
                      <option value="LLEVAR">Para llevar (Web)</option>
                    </select>
                  </Field>

                  <Field label="Modalidad de pago">
                    <select
                      value={modalidadFiltro}
                      disabled={soloPendientes}
                      onChange={(e) => {
                        setModalidadFiltro(e.target.value as ModalidadPagoDomicilio | '');
                        setPage(1);
                      }}
                      className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm disabled:opacity-50"
                    >
                      <option value="">Todas</option>
                      <option value="CONTRA_ENTREGA">Contra entrega</option>
                      <option value="PREPAGADO">Prepagado</option>
                    </select>
                  </Field>

                  <Field label="Zona">
                    <select
                      value={zonaFiltro}
                      onChange={(e) => {
                        setZonaFiltro(e.target.value ? Number(e.target.value) : '');
                        setPage(1);
                      }}
                      className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
                    >
                      <option value="">Todas las zonas</option>
                      {zonas.map((z) => (
                        <option key={z.id} value={z.id}>
                          {z.nombre}
                        </option>
                      ))}
                    </select>
                  </Field>

                  <Field label="Ver cerrados">
                    <select
                      value={estadoFiltro === 'CANCELADO' || estadoFiltro === 'FALLIDO' ? estadoFiltro : ''}
                      disabled={soloPendientes}
                      onChange={(e) => {
                        setSoloPendientes(false);
                        setEstadoFiltro(e.target.value as EstadoPedidoDomicilio | '');
                        setPage(1);
                      }}
                      className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm disabled:opacity-50"
                    >
                      <option value="">Activos / Entregados</option>
                      <option value="CANCELADO">Solo cancelados</option>
                      <option value="FALLIDO">Solo fallidos</option>
                    </select>
                  </Field>
                </div>
              )}
            </div>
          )}

          {/* Switcher móvil súper simple para Repartidor: Disponibles vs Mis entregas */}
          {verDisponibles && (
            <div
              role="tablist"
              aria-label="Vista de repartidor"
              className="grid grid-cols-2 gap-2 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-sm"
            >
              <button
                type="button"
                role="tab"
                aria-selected={subVistaRepartidorActiva === 'disponibles'}
                onClick={() => setSubVistaRepartidor('disponibles')}
                className={`flex min-h-[46px] items-center justify-center gap-2 rounded-xl px-3 text-sm font-extrabold transition ${
                  subVistaRepartidorActiva === 'disponibles'
                    ? 'bg-teal-700 text-white shadow-sm'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <span>Disponibles</span>
                <span
                  className={`rounded-full px-2 py-0.5 text-xs font-black ${
                    subVistaRepartidorActiva === 'disponibles'
                      ? 'bg-white/20 text-white'
                      : disponiblesMeta.total > 0
                        ? 'bg-teal-100 text-teal-900'
                        : 'bg-slate-200 text-slate-600'
                  }`}
                >
                  {disponiblesMeta.total}
                </span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={subVistaRepartidorActiva === 'mis-entregas'}
                onClick={() => setSubVistaRepartidor('mis-entregas')}
                className={`flex min-h-[46px] items-center justify-center gap-2 rounded-xl px-3 text-sm font-extrabold transition ${
                  subVistaRepartidorActiva === 'mis-entregas'
                    ? 'bg-slate-900 text-white shadow-sm'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <span>Mis entregas</span>
                <span
                  className={`rounded-full px-2 py-0.5 text-xs font-black ${
                    subVistaRepartidorActiva === 'mis-entregas'
                      ? 'bg-white/20 text-white'
                      : pedidos.length > 0
                        ? 'bg-blue-100 text-blue-900'
                        : 'bg-slate-200 text-slate-600'
                  }`}
                >
                  {meta.total || pedidos.length}
                </span>
              </button>
            </div>
          )}

          {/* Lista de disponibles para el Repartidor */}
          {esVistaRepartidor && (!verDisponibles || subVistaRepartidorActiva === 'mis-entregas') && (
            <div className="flex flex-wrap items-end gap-2">
              <label className="flex flex-col gap-1 text-sm font-semibold text-slate-700">
                Fecha en que tomaste los pedidos
                <input type="date" value={fechaAsignacion || fechaGuatemala.format(new Date())}
                  max={fechaGuatemala.format(new Date())}
                  onChange={(event) => { setFechaAsignacion(event.target.value); setPage(1); }}
                  className="min-h-10 rounded-xl border border-slate-300 bg-white px-3" />
              </label>
              {fechaAsignacion && (
                <button type="button" onClick={() => { setFechaAsignacion(''); setPage(1); }}
                  className="min-h-10 rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold">
                  Hoy
                </button>
              )}
            </div>
          )}
          {verDisponibles && subVistaRepartidorActiva === 'disponibles' ? (
            <section className="space-y-3" aria-label="Pedidos disponibles">
              {loading ? (
                <TableSkeleton rows={3} cols={3} />
              ) : disponibles.length === 0 ? (
                <EmptyState
                  icon={Bike}
                  title="No hay pedidos pendientes ni en cocina"
                  description="Cuando caja envíe un pedido a domicilio a cocina o quede Listo, aparecerá aquí para que sepas que viene en camino."
                />
              ) : (
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                  {disponibles.map((pedido) => {
                    const estaListo = pedido.estado === 'LISTO';
                    return (
                      <article
                        key={pedido.id}
                        className={`flex flex-col justify-between gap-4 rounded-2xl border border-slate-200 border-l-4 ${
                          estaListo ? 'border-l-teal-500' : 'border-l-amber-400'
                        } bg-white p-4 shadow-sm`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="space-y-1">
                            <span
                              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                                estaListo
                                  ? 'bg-teal-50 text-teal-800'
                                  : 'bg-amber-100 text-amber-900'
                              }`}
                            >
                              {estaListo ? 'Listo para recoger' : 'En cocina · Preparando'}
                            </span>
                            <h2 className="text-lg font-black text-slate-900">{pedido.numeroPedido}</h2>
                            <p className="flex items-center gap-1.5 text-sm font-semibold text-slate-700">
                              <MapPin
                                className={`h-4 w-4 shrink-0 ${estaListo ? 'text-teal-600' : 'text-amber-600'}`}
                                aria-hidden="true"
                              />
                              {pedido.zonaNombre}
                            </p>
                            <p className="flex items-center gap-1 text-xs text-slate-500">
                              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                              {formatDateTime(pedido.createdAt)}
                            </p>
                          </div>
                          <p className="text-right text-xl font-black text-brand-700">
                            {formatCurrency(pedido.total)}
                          </p>
                        </div>

                        {estaListo ? (
                          <button
                            type="button"
                            disabled={procesandoId !== null}
                            onClick={() => void gestionarComoRepartidor(pedido.id, 'tomar')}
                            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-teal-600 px-4 text-sm font-extrabold text-white shadow-sm transition hover:bg-teal-700 disabled:opacity-50"
                          >
                            <Truck className="h-4 w-4" aria-hidden="true" />
                            Aceptar y salir en ruta
                          </button>
                        ) : (
                          <div className="flex min-h-[46px] items-center justify-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 text-xs font-bold text-amber-900">
                            <ChefHat className="h-4 w-4 shrink-0" aria-hidden="true" />
                            En preparación · Espera a que cocina lo marque listo
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
              {disponiblesMeta.totalPages > 1 && (
                <Pagination meta={disponiblesMeta} onPageChange={setDisponiblesPage} />
              )}
            </section>
          ) : (
            <>
              {/* Tarjetas de pedidos (Tablero operativo o Mis entregas del repartidor) */}
              {loading ? (
                <TableSkeleton rows={4} cols={4} />
              ) : pedidos.length === 0 ? (
                <EmptyState
                  icon={Bike}
                  title={
                    esVistaRepartidor
                      ? verEntregados
                        ? 'Todavía no tienes pedidos entregados'
                        : 'No tienes entregas en curso'
                      : hayAlgunFiltro
                        ? 'No hay pedidos con ese filtro'
                        : 'Sin pedidos por ahora'
                  }
                  description={
                    esVistaRepartidor
                      ? verEntregados
                        ? 'Aquí verás tus entregas completadas y su estado de cobro en caja.'
                        : 'Revisa la pestaña Disponibles para tomar un pedido listo.'
                      : hayAlgunFiltro
                        ? 'Prueba limpiar los filtros para ver todos los pedidos.'
                        : 'Los pedidos del menú web y de Menú / Ventas (A Domicilio) aparecerán aquí.'
                  }
                />
              ) : (
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                  {pedidos.map((p) => {
                    const siguiente = botonesSiguienteEstado(p);
                    const ocupado = procesandoId === p.id;
                    const puedeCancelarEste =
                      canCancelar &&
                      !esVistaRepartidor &&
                      ['NUEVO', 'EN_PREPARACION', 'LISTO'].includes(p.estado);
                    const puedeFallarEste = canActualizar && p.estado === 'EN_RUTA';
                    const esperandoRepartidor =
                      !esVistaRepartidor &&
                      p.tipoEntrega === 'DELIVERY' &&
                      p.estado === 'LISTO' &&
                      !p.repartidorId;
                    const itemsVisibles = p.detalles.slice(0, 3);
                    const itemsRestantes = Math.max(0, p.detalles.length - itemsVisibles.length);
                    const tieneSecundarias =
                      puedeCancelarEste ||
                      puedeFallarEste ||
                      (!esVistaRepartidor && Boolean(p.comanda)) ||
                      (p.tipoEntrega === 'DELIVERY' &&
                        (p.estado === 'EN_RUTA' || (!esVistaRepartidor && p.estado === 'ENTREGADO'))) ||
                      !esVistaRepartidor;

                    return (
                      <article
                        key={p.id}
                        className={`flex flex-col justify-between rounded-2xl border border-slate-200 border-l-4 ${
                          p.pendienteLiquidar ? 'border-l-violet-500 ring-1 ring-violet-200' : BORDE_ESTADO[p.estado]
                        } bg-white p-4 shadow-sm transition hover:shadow-md`}
                      >
                        <div className="space-y-3">
                          {/* Cabecera: Número, estado y total */}
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-base font-black text-slate-900">
                                  {p.numeroPedido}
                                </span>
                                {p.estado === 'EN_RUTA' || p.estado === 'ENTREGADO' ? (
                                  <span
                                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                                      p.estado === 'EN_RUTA'
                                        ? 'bg-blue-100 text-blue-900'
                                        : 'bg-emerald-100 text-emerald-900'
                                    }`}
                                  >
                                    {ETIQUETA_ESTADO[p.estado]}
                                  </span>
                                ) : (
                                  <Badge variant={BADGE_ESTADO[p.estado]}>
                                    {ETIQUETA_ESTADO[p.estado]}
                                  </Badge>
                                )}
                                {p.liquidadoEn && (
                                  <span className="rounded-full bg-violet-100 px-2 py-0.5 text-[11px] font-bold text-violet-900">
                                    Liquidado
                                  </span>
                                )}
                              </div>

                              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500">
                                <span className="inline-flex items-center gap-1">
                                  <Clock className="h-3 w-3" aria-hidden="true" />
                                  {formatDateTime(p.createdAt)}
                                </span>
                                {p.origen === 'WEB' && (
                                  <span className="inline-flex items-center gap-0.5 font-semibold text-slate-600">
                                    <Globe className="h-3 w-3" aria-hidden="true" />
                                    Pedido Web
                                  </span>
                                )}
                                {p.tipoEntrega === 'LLEVAR' && (
                                  <span className="inline-flex items-center gap-0.5 font-semibold text-sky-700">
                                    <Store className="h-3 w-3" aria-hidden="true" />
                                    Para llevar
                                  </span>
                                )}
                              </div>
                            </div>

                            <div className="shrink-0 text-right">
                              <p className="text-lg font-black leading-tight text-slate-900">
                                {formatCurrency(p.total)}
                              </p>
                              <p
                                className={`text-[11px] font-bold ${
                                  p.modalidadPago === 'PREPAGADO'
                                    ? 'text-emerald-700'
                                    : 'text-amber-700'
                                }`}
                              >
                                {p.modalidadPago === 'PREPAGADO' ? 'Prepagado' : 'Contra entrega'}
                              </p>
                            </div>
                          </div>

                          {/* Barra limpia de progreso */}
                          <ProgresoPedido pedido={p} soloEntrega={esVistaRepartidor} />

                          {/* Bloque central: Cliente, dirección y cobro */}
                          <div className="space-y-2 rounded-xl bg-slate-50 p-3 text-xs text-slate-700">
                            <div className="flex items-start justify-between gap-2">
                              <p className="font-extrabold text-slate-900">{p.clienteNombre}</p>
                              {!esVistaRepartidor && p.tipoEntrega === 'DELIVERY' && (
                                <span
                                  className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${
                                    p.repartidor
                                      ? 'bg-blue-50 text-blue-800'
                                      : 'bg-slate-200/70 text-slate-600'
                                  }`}
                                >
                                  <User className="h-3 w-3" aria-hidden="true" />
                                  {p.repartidor ? p.repartidor.nombreCompleto : 'Sin motorista'}
                                </span>
                              )}
                            </div>

                            <p className="flex items-start gap-1.5 text-slate-700">
                              <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                              <span>
                                <strong className="text-slate-900">{p.zonaNombre}</strong>
                                {p.direccion ? ` · ${p.direccion}` : ''}
                                {p.referencia ? (
                                  <span className="block text-slate-500">Ref: {p.referencia}</span>
                                ) : null}
                              </span>
                            </p>

                            {esVistaRepartidor && !p.clienteTelefono.includes('*') ? (
                              <a
                                href={`tel:${p.clienteTelefono}`}
                                className="flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg border border-brand-200 bg-white px-3 text-xs font-extrabold text-brand-700 transition hover:bg-brand-50"
                              >
                                <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                                Llamar · {p.clienteTelefono}
                              </a>
                            ) : (
                              <p className="flex items-center gap-1.5 text-slate-600">
                                <Phone className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                                <span>{p.clienteTelefono}</span>
                              </p>
                            )}

                            {p.clienteTelefonoReferencia && (
                              <a href={`tel:${p.clienteTelefonoReferencia}`} className="block font-semibold text-brand-800 hover:underline">
                                Tel. de referencia · {p.clienteTelefonoReferencia}
                              </a>
                            )}

                            {p.modalidadPago === 'CONTRA_ENTREGA' && !p.liquidadoEn && (
                              <div className="rounded-lg bg-amber-100/90 px-2.5 py-1.5 font-extrabold text-amber-950">
                                Cobrar {formatCurrency(p.total)} ({p.metodoPagoEsperado === 'TARJETA' ? 'Tarjeta' : 'Efectivo'})
                                {p.montoConQuePaga && p.montoConQuePaga > p.total
                                  ? ` · Vuelto ${formatCurrency(p.montoConQuePaga - p.total)}`
                                  : ''}
                              </div>
                            )}
                          </div>

                          {/* Resumen corto de platillos */}
                          <div className="space-y-1 text-xs text-slate-700">
                            {itemsVisibles.map((d) => (
                              <p key={d.id} className="truncate">
                                <span className="font-extrabold text-slate-900">{d.cantidad}×</span>{' '}
                                {d.nombrePlatillo}
                                {d.notas ? <span className="text-slate-500"> ({d.notas})</span> : ''}
                              </p>
                            ))}
                            {itemsRestantes > 0 && (
                              <button
                                type="button"
                                onClick={() => void abrirDetalle(p.id)}
                                className="text-[11px] font-bold text-brand-700 hover:underline"
                              >
                                +{itemsRestantes} platillo(s) más…
                              </button>
                            )}
                            <p className="pt-0.5 text-[11px] text-slate-400">
                              {p.tipoEntrega === 'LLEVAR'
                                ? 'Recoger en sucursal'
                                : `Envío ${formatCurrency(p.costoEnvio)}`}
                              {p.comanda ? ` · Comanda ${p.comanda.numeroComanda}` : ''}
                            </p>
                          </div>
                        </div>

                        {/* Pie de tarjeta en 2 niveles: Acción principal arriba, utilidades abajo */}
                        <div className="mt-4 space-y-2 border-t border-slate-100 pt-3">
                          {esperandoRepartidor && (
                            <p className="rounded-xl bg-slate-100 px-3 py-2 text-center text-xs font-semibold text-slate-600">
                              Esperando que un motorista acepte el pedido
                            </p>
                          )}

                          {siguiente && !esperandoRepartidor && (
                            <button
                              type="button"
                              disabled={ocupado}
                              onClick={() => void handleAvanzarEstado(p, siguiente)}
                              className={`flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl px-4 text-sm font-extrabold text-white shadow-sm transition disabled:opacity-50 ${
                                COLOR_ACCION[siguiente] ?? 'bg-slate-800 hover:bg-slate-900'
                              }`}
                            >
                              {siguiente === 'EN_PREPARACION' ? (
                                <ChefHat className="h-4 w-4" aria-hidden="true" />
                              ) : siguiente === 'EN_RUTA' ? (
                                <Truck className="h-4 w-4" aria-hidden="true" />
                              ) : (
                                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                              )}
                              {siguiente === 'EN_PREPARACION'
                                ? p.origen === 'WEB'
                                  ? 'Confirmar y enviar a cocina'
                                  : 'Iniciar cocina'
                                : siguiente === 'LISTO'
                                  ? 'Marcar listo'
                                  : siguiente === 'EN_RUTA'
                                    ? 'Salir en ruta'
                                    : p.tipoEntrega === 'LLEVAR'
                                      ? 'Entregar en mostrador'
                                      : 'Marcar entregado'}
                            </button>
                          )}

                          {esRepartidor &&
                            p.pendienteLiquidar &&
                            p.requiereConfirmacionRepartidor &&
                            !p.confirmadoRepartidorEn && (
                              <button
                                type="button"
                                disabled={ocupado}
                                onClick={() => void gestionarComoRepartidor(p.id, 'confirmar')}
                                className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-violet-700 px-4 text-sm font-extrabold text-white shadow-sm transition hover:bg-violet-800 disabled:opacity-50"
                              >
                                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                                Confirmar cobro entregado a caja
                              </button>
                            )}

                          {p.pendienteLiquidar &&
                            p.requiereConfirmacionRepartidor &&
                            (p.confirmadoRepartidorEn || !esRepartidor) && (
                              <p className="rounded-lg bg-violet-50 px-2.5 py-1.5 text-center text-[11px] font-bold text-violet-900">
                                {p.confirmadoRepartidorEn
                                  ? 'Cobro confirmado por motorista · Listo para liquidar en caja'
                                  : 'Esperando confirmación de cobro del motorista'}
                              </p>
                            )}

                          {canLiquidar && p.pendienteLiquidar && (
                            <button
                              type="button"
                              onClick={() => setLiquidarTarget(p)}
                              disabled={p.requiereConfirmacionRepartidor && !p.confirmadoRepartidorEn}
                              className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-violet-700 px-4 text-sm font-extrabold text-white shadow-sm transition hover:bg-violet-800 disabled:opacity-50"
                            >
                              <DollarSign className="h-4 w-4" aria-hidden="true" />
                              Liquidar cobro
                            </button>
                          )}

                          {/* Fila secundaria discreta */}
                          {tieneSecundarias && (
                            <div className="flex flex-wrap items-center justify-between gap-1.5 pt-0.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                {!esVistaRepartidor && p.comanda && (
                                  <button
                                    type="button"
                                    onClick={() => imprimirPedido(p, 'recepcion-facturada', true, undefined, true)}
                                    aria-label={`Imprimir ${p.venta?.factura?.id ? 'facturas y comanda' : 'comanda'} ${p.numeroPedido}`}
                                    className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
                                  >
                                    <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                                    Imprimir
                                  </button>
                                )}
                                {esVistaRepartidor &&
                                  p.tipoEntrega === 'DELIVERY' &&
                                  p.estado === 'EN_RUTA' && (
                                    <button
                                      type="button"
                                      onClick={() => imprimirPedido(p, 'entrega')}
                                      aria-label={`Imprimir ticket de entrega ${p.numeroPedido}`}
                                      className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
                                    >
                                      <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                                      Ticket
                                    </button>
                                  )}
                                {!esVistaRepartidor && (
                                  <button
                                    type="button"
                                    onClick={() => void abrirDetalle(p.id)}
                                    aria-label={`Ver detalle e historial de ${p.numeroPedido}`}
                                    className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
                                    title="Ver detalle e historial"
                                  >
                                    <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                                    Detalle
                                  </button>
                                )}
                              </div>

                              {puedeCancelarEste && (
                                <button
                                  type="button"
                                  disabled={ocupado}
                                  onClick={() => {
                                    setCierreTarget({ pedido: p, estadoNuevo: 'CANCELADO' });
                                    setMotivoCierre('');
                                  }}
                                  className="inline-flex min-h-[36px] items-center gap-1 rounded-lg px-2.5 text-xs font-bold text-rose-600 transition hover:bg-rose-50 hover:text-rose-700"
                                >
                                  <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                                  Cancelar
                                </button>
                              )}

                              {puedeFallarEste && (
                                <button
                                  type="button"
                                  disabled={ocupado}
                                  onClick={() => {
                                    setCierreTarget({ pedido: p, estadoNuevo: 'FALLIDO' });
                                    setMotivoCierre('');
                                  }}
                                  className="inline-flex min-h-[36px] items-center gap-1 rounded-lg px-2.5 text-xs font-bold text-rose-600 transition hover:bg-rose-50 hover:text-rose-700"
                                >
                                  <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                                  Fallido
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}

              {meta.totalPages > 1 && (
                <Pagination
                  meta={meta}
                  onPageChange={(nextPage) => {
                    setPage(nextPage);
                  }}
                />
              )}
            </>
          )}
        </>
      )}

      {/* Modal de Liquidación CONTRA_ENTREGA */}
      <LiquidarPedidoModal
        pedido={liquidarTarget}
        onClose={() => setLiquidarTarget(null)}
        onLiquidado={async ({ pedido, diferenciaLiquidacion, ticket }) => {
          setLiquidarTarget(null);
          setFeedback(
            `Pedido ${pedido.numeroPedido} liquidado correctamente.${diferenciaLiquidacion !== 0 ? ` Diferencia registrada: ${formatCurrency(diferenciaLiquidacion)}.` : ''}`,
          );
          if (ticket && pedido.tipoEntrega === 'LLEVAR') {
            setTicketImprimir({ ticket, documento: 'factura', automatico: true });
          }
          await cargarPedidos({ incremental: false });
        }}
      />

      {/* Modal de Cancelación / Fallido */}
      <Modal
        open={Boolean(cierreTarget)}
        onClose={() => setCierreTarget(null)}
        title={
          cierreTarget
            ? `${cierreTarget.estadoNuevo === 'CANCELADO' ? 'Cancelar' : 'Marcar fallido'} ${cierreTarget.pedido.numeroPedido}`
            : ''
        }
        maxWidthClass="max-w-lg"
      >
        {cierreTarget && (
          <form onSubmit={confirmarCierreNegativo} className="space-y-4">
            {(cierreTarget.estadoNuevo === 'FALLIDO' ||
              cierreTarget.pedido.estado === 'EN_PREPARACION' ||
              cierreTarget.pedido.estado === 'LISTO') && (
              <Alert
                type="warning"
                message="Este pedido ya inició preparación: se registrará merma automática de ingredientes según receta (PEDIDO_NO_ENTREGADO)."
              />
            )}
            {cierreTarget.pedido.modalidadPago === 'PREPAGADO' && (
              <Alert
                type="info"
                message="Pedido PREPAGADO: su factura se anulará automáticamente en la misma transacción."
              />
            )}
            <Field label="Motivo obligatorio (mínimo 5 caracteres)" required>
              <textarea
                rows={3}
                required
                minLength={5}
                maxLength={300}
                value={motivoCierre}
                onChange={(e) => setMotivoCierre(e.target.value)}
                placeholder="Ej. Cliente no contestó llamadas tras 15 min de espera..."
                className="w-full rounded-xl border border-slate-300 p-3 text-sm"
              />
            </Field>
            {requiereSupervisorCierre && (
              <div className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-3">
                <p className="text-xs font-bold text-amber-900">
                  Autorización de supervisor requerida para anular factura prepagada
                </p>
                <Field label="Usuario o correo de supervisor" required>
                  <input
                    type="text"
                    required
                    value={supUser}
                    onChange={(e) => setSupUser(e.target.value)}
                    autoComplete="off"
                    className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
                  />
                </Field>
                <Field label="Contraseña de supervisor" required>
                  <input
                    type="password"
                    required
                    value={supPass}
                    onChange={(e) => setSupPass(e.target.value)}
                    autoComplete="off"
                    className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
                  />
                </Field>
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCierreTarget(null)}
                className="min-h-[44px] rounded-xl border border-slate-300 px-4 text-sm font-bold text-slate-700"
              >
                Volver
              </button>
              <button
                type="submit"
                disabled={procesandoId === cierreTarget.pedido.id}
                className="min-h-[44px] rounded-xl bg-red-600 px-5 text-sm font-extrabold text-white hover:bg-red-700 disabled:opacity-50"
              >
                Confirmar
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Modal de Detalle e Historial de Estados */}
      <Modal
        open={Boolean(detallePedido)}
        onClose={() => setDetallePedido(null)}
        title={detallePedido ? `Detalle ${detallePedido.numeroPedido}` : ''}
        maxWidthClass="max-w-2xl"
      >
        {detallePedido && (
          <div className="space-y-4 text-sm">
            <div className="grid grid-cols-1 gap-3 rounded-xl bg-slate-50 p-4 sm:grid-cols-2">
              <div>
                <p className="text-xs font-bold uppercase text-slate-500">Cliente y entrega</p>
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-bold text-slate-900">{detallePedido.clienteNombre}</p>
                  {detallePedido.clienteBloqueadoWeb && (
                    <Badge variant="danger">Bloqueado web</Badge>
                  )}
                </div>
                <p className="text-xs text-slate-600">Tel: {detallePedido.clienteTelefono}</p>
                {detallePedido.clienteTelefonoReferencia && (
                  <p className="text-xs text-slate-600">
                    Tel. de referencia: <a className="font-semibold text-brand-800 hover:underline" href={`tel:${detallePedido.clienteTelefonoReferencia}`}>
                      {detallePedido.clienteTelefonoReferencia}
                    </a>
                  </p>
                )}
                <p className="text-xs text-slate-600">Zona: {detallePedido.zonaNombre}</p>
                {detallePedido.direccion && (
                  <p className="text-xs text-slate-600">Dir: {detallePedido.direccion}</p>
                )}
              </div>
              <div>
                <p className="text-xs font-bold uppercase text-slate-500">Pago y factura</p>
                <p className="font-bold text-slate-900">
                  {detallePedido.modalidadPago} · {formatCurrency(detallePedido.total)}
                </p>
                <p className="text-xs text-slate-600">
                  Platillos {formatCurrency(detallePedido.subtotalPlatillos)} + Envío{' '}
                  {formatCurrency(detallePedido.costoEnvio)}
                </p>
                {detallePedido.venta?.factura && (
                  <p className="text-xs font-bold text-emerald-700">
                    Factura {detallePedido.venta.factura.numeroCompleto} ({detallePedido.venta.factura.estado})
                  </p>
                )}
                {detallePedido.diferenciaLiquidacion !== null && detallePedido.diferenciaLiquidacion !== 0 && (
                  <p className="text-xs font-bold text-amber-800">
                    Diferencia liquidación: {formatCurrency(detallePedido.diferenciaLiquidacion)}
                  </p>
                )}
              </div>
            </div>

            <div>
              <h3 className="mb-2 text-xs font-extrabold uppercase tracking-wider text-slate-600">
                Historial inmutable de estados
              </h3>
              <ol className="space-y-2 border-l-2 border-slate-200 pl-4">
                {(detallePedido.historial ?? []).map((h) => (
                  <li key={h.id} className="text-xs">
                    <p className="font-bold text-slate-900">
                      {h.estadoAnterior ? `${ETIQUETA_ESTADO[h.estadoAnterior]} → ` : ''}
                      {ETIQUETA_ESTADO[h.estadoNuevo]}
                    </p>
                    <p className="text-slate-600">
                      {formatDateTime(h.createdAt)} · {h.usuarioNombre ?? 'Sistema'}
                      {h.observacion ? ` · ${h.observacion}` : ''}
                    </p>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        )}
      </Modal>

      <PrintTicketsModal
        ticket={ticketImprimir?.ticket ?? null}
        includeFactura={ticketImprimir?.documento === 'factura' || ticketImprimir?.documento === 'recepcion-facturada'}
        includeComanda={['recepcion', 'recepcion-facturada', 'cocina'].includes(ticketImprimir?.documento ?? '')}
        includeEntrega={['recepcion', 'entrega'].includes(ticketImprimir?.documento ?? '')}
        reimpresionComanda={ticketImprimir?.esReimpresion ?? !ticketImprimir?.automatico}
        autoPrint={ticketImprimir?.automatico}
        onClose={() => setTicketImprimir(null)}
      />
    </div>
  );
};
