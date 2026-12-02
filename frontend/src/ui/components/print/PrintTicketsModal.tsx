import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Printer, Settings2, X } from 'lucide-react';
import { env } from '../../../config/env';
import { TicketImprimibleModel } from '../../../models';
import {
  ConfigImpresorasLocal,
  describirDestinoImpresora,
  DestinoImpresoraConfig,
  guardarConfigImpresoras,
  ImpresoraWindowsInfo,
  leerConfigImpresoras,
  printAgentService,
} from '../../../services/printAgent.service';
import { formatCurrency, formatDateTime } from '../../../utils/formatters';
import { parsearNotasPersonalizacion } from '../../../utils/personalizacionPlatillo';
import { Alert } from '../common/Alert';
import { ConfigImpresorasPanel } from './ConfigImpresorasPanel';

interface PrintTicketsModalProps {
  ticket: TicketImprimibleModel | null;
  includeFactura?: boolean;
  includeComanda?: boolean;
  includeComandaMostrador?: boolean;
  includeEntrega?: boolean;
  autoPrint?: boolean;
  reimpresionComanda?: boolean;
  onClose: () => void;
}

interface TicketHoja {
  key: 'factura-cliente' | 'comanda-cocina' | 'comanda-mostrador' | 'ticket-entrega';
  etiqueta: string;
  contenido: React.ReactNode;
}

function sonDestinosIguales(
  a: DestinoImpresoraConfig | null,
  b: DestinoImpresoraConfig | null,
): boolean {
  if (!a || !b || a.tipo !== b.tipo) return false;
  if (a.tipo === 'windows' && b.tipo === 'windows') return a.nombre === b.nombre;
  if (a.tipo === 'tcp' && b.tipo === 'tcp') return a.host === b.host && a.port === b.port;
  return false;
}

function renderFacturaContenido(ticket: TicketImprimibleModel) {
  return (
    <>
      <div className="border-b border-dashed border-slate-500 pb-2 text-center">
        <p className="text-sm font-bold uppercase">{ticket.sucursal.nombre}</p>
        <p>NIT: {ticket.sucursal.nit}</p>
        <p>{ticket.sucursal.direccion}</p>
        {ticket.sucursal.telefono && <p>Tel: {ticket.sucursal.telefono}</p>}
        <p className="mt-2 font-bold">
          FACTURA {ticket.factura.numeroCompleto}
          {ticket.factura.reimpresionesCount > 0 && ` (COPIA #${ticket.factura.reimpresionesCount})`}
        </p>
        {ticket.factura.estado === 'ANULADA' && (
          <p className="mt-1 font-bold text-red-600">*** ANULADA ***</p>
        )}
      </div>

      <div className="border-b border-dashed border-slate-500 py-2">
        <p>Fecha: {formatDateTime(ticket.factura.createdAt)}</p>
        <p>Cliente: {ticket.factura.clienteNombre}</p>
        <p>NIT: {ticket.factura.clienteNit}</p>
        <p>
          Servicio: {ticket.venta.tipoServicio}
          {ticket.comanda?.mesaNumero ? ` (${ticket.comanda.mesaNumero})` : ''}
        </p>
        {ticket.factura.zonaEntregaNombre && <p>Zona entrega: {ticket.factura.zonaEntregaNombre}</p>}
        {ticket.venta.tipoServicio === 'DELIVERY' && ticket.factura.clienteDireccion && (
          <p>Dirección: {ticket.factura.clienteDireccion}</p>
        )}
        {ticket.comanda?.nombreTurno && <p>Turno/Entrega: {ticket.comanda.nombreTurno}</p>}
        <p>Atendió: {ticket.venta.cajeroNombre}</p>
      </div>

      <div className="border-b border-dashed border-slate-500 py-2">
        <div className="mb-1 flex justify-between gap-2 font-bold">
          <span>CANT / DESC</span>
          <span className="shrink-0">SUBTOTAL</span>
        </div>
        {ticket.venta.detalles.map((item) => {
          const parsed = parsearNotasPersonalizacion(item.notas);
          return (
            <div
              key={item.id}
              className={
                parsed.esCombo
                  ? 'mb-1.5 ml-3 border-l-2 border-slate-400 pl-2'
                  : 'mb-1.5'
              }
            >
              <div className="flex items-start justify-between gap-2">
                <span className="min-w-0 break-words">
                  {parsed.esCombo && <span className="font-bold">↳ [Combo] </span>}
                  {item.cantidad}x {item.nombrePlatillo}
                  {!!item.cantidadCortesia && ` · ${item.cantidadCortesia} de cortesía`}
                </span>
                <span className="shrink-0 whitespace-nowrap tabular-nums">
                  {formatCurrency(item.subtotal)}
                </span>
              </div>
              {parsed.cambios.length > 0 && (
                <div className="mt-0.5 ml-2 space-y-0.5 border-l border-slate-400 pl-2 text-[11px] text-slate-700">
                  {parsed.cambios.map((cambio, idx) => (
                    <p key={idx} className="break-words">
                      ↳ {cambio}
                    </p>
                  ))}
                </div>
              )}
            </div>
          );
        })}
        {(ticket.factura.costoEnvio ?? 0) > 0 && (
          <div className="mt-1 border-t border-dotted border-slate-400 pt-1">
            <div className="flex items-start justify-between gap-2 font-semibold">
              <span className="min-w-0 break-words">
                Envío a domicilio
                {ticket.factura.zonaEntregaNombre ? ` (${ticket.factura.zonaEntregaNombre})` : ''}
              </span>
              <span className="shrink-0 whitespace-nowrap tabular-nums">
                {formatCurrency(ticket.factura.costoEnvio ?? 0)}
              </span>
            </div>
          </div>
        )}
      </div>

      <div className="space-y-1 border-b border-dashed border-slate-500 py-2">
        <div className="flex justify-between gap-2">
          <span>Base Imponible:</span>
          <span className="shrink-0 whitespace-nowrap tabular-nums">
            {formatCurrency(ticket.factura.subtotalSinIva)}
          </span>
        </div>
        <div className="flex justify-between gap-2">
          <span>IVA {(env.IVA_RATE * 100).toFixed(0)}% incluido:</span>
          <span className="shrink-0 whitespace-nowrap tabular-nums">
            {formatCurrency(ticket.factura.ivaMonto)}
          </span>
        </div>
        <div className="flex justify-between gap-2 text-sm font-bold">
          <span>TOTAL:</span>
          <span className="shrink-0 whitespace-nowrap tabular-nums">
            {formatCurrency(ticket.factura.total)}
          </span>
        </div>
      </div>

      <div className="pt-2 text-xs">
        <p>Pago: {ticket.venta.pendienteCobro ? 'Pendiente de pago' : ticket.venta.metodoPago === 'SIN_COBRO' ? 'Cortesía · sin cobro' : ticket.venta.metodoPago}</p>
        {!ticket.venta.pendienteCobro && ticket.venta.metodoPago === 'EFECTIVO' && (
          <>
            <p>Recibido: {formatCurrency(ticket.venta.montoRecibido)}</p>
            <p>Cambio: {formatCurrency(ticket.venta.cambio)}</p>
          </>
        )}
        {ticket.factura.felUuid && <p className="mt-1 break-all">FEL UUID: {ticket.factura.felUuid}</p>}
        <p className="mt-2 text-center font-semibold">¡Gracias por su preferencia!</p>
      </div>
    </>
  );
}

function renderComandaContenido(
  ticket: TicketImprimibleModel,
  titulo: 'COMANDA COCINA' | 'COMANDA MOSTRADOR',
  esReimpresion: boolean,
) {
  if (!ticket.comanda) return null;

  return (
    <>
      <div className="border-b-2 border-dashed border-slate-900 pb-2 text-center">
        <p className="text-base font-black tracking-wide">{titulo}</p>
        <p className="mt-0.5 text-sm font-bold">{ticket.comanda.numeroComanda}</p>
        {esReimpresion && <p className="text-xs font-bold">REIMPRESIÓN</p>}
        {titulo === 'COMANDA MOSTRADOR' && ticket.entrega?.modalidadPago === 'CONTRA_ENTREGA' && (
          <p className="mt-1 text-xs font-black">PENDIENTE DE PAGO</p>
        )}
        <p className="mt-1 text-sm font-bold uppercase">
          {ticket.comanda.tipoServicio === 'MOSTRADOR'
            ? 'EN MOSTRADOR'
            : ticket.comanda.tipoServicio}
          {ticket.comanda.mesaNumero ? ` — ${ticket.comanda.mesaNumero}` : ''}
        </p>
        {ticket.comanda.nombreTurno && (
          <p className="mt-1 rounded bg-slate-900 px-2 py-0.5 text-sm font-black text-white">
            LLAMAR A: {ticket.comanda.nombreTurno}
          </p>
        )}
      </div>

      <div className="border-b border-dashed border-slate-500 py-2">
        <p>Hora: {formatDateTime(ticket.comanda.createdAt)}</p>
        <p>Ref: {ticket.entrega?.numeroPedido ?? ticket.factura.numeroCompleto}</p>
        <p>Atendió: {ticket.venta.cajeroNombre}</p>
        {ticket.comanda.zonaEntregaNombre && (
          <p className="mt-1 font-bold">Zona: {ticket.comanda.zonaEntregaNombre}</p>
        )}
        {ticket.comanda.direccionEntrega && <p>Dir: {ticket.comanda.direccionEntrega}</p>}
        {ticket.comanda.referenciaEntrega && <p>Ref entrega: {ticket.comanda.referenciaEntrega}</p>}
      </div>

      <div className="space-y-2 py-3">
        {ticket.venta.detalles.map((item) => {
          const parsed = parsearNotasPersonalizacion(item.notas);
          return (
            <div
              key={item.id}
              className={
                parsed.esCombo
                  ? 'ml-3 border-b border-dotted border-slate-400 border-l-2 border-l-slate-900 pb-1.5 pl-2'
                  : 'border-b border-dotted border-slate-400 pb-1.5'
              }
            >
              <p className="min-w-0 break-words text-sm font-bold">
                {parsed.esCombo ? '↳ [COMBO] ' : ''}[{item.cantidad}] {item.nombrePlatillo}
                {!!item.cantidadCortesia && ` · ${item.cantidadCortesia} de cortesía`}
              </p>
              {parsed.cambios.length > 0 && (
                <div className="mt-1 ml-2 space-y-0.5 border-l-2 border-slate-700 pl-2">
                  {parsed.cambios.map((cambio, idx) => (
                    <p
                      key={idx}
                      className="rounded bg-amber-100 px-1.5 py-0.5 text-xs font-bold text-slate-900"
                    >
                      ↳ {cambio}
                    </p>
                  ))}
                </div>
              )}
            </div>
          );
        })}
        {(ticket.comanda.costoEnvio ?? 0) > 0 && (
          <div className="flex justify-between gap-2 border-t border-dashed border-slate-500 pt-1.5 font-bold">
            <span>ENVÍO A DOMICILIO:</span>
            <span className="shrink-0 whitespace-nowrap tabular-nums">
              {formatCurrency(ticket.comanda.costoEnvio ?? 0)}
            </span>
          </div>
        )}
      </div>
    </>
  );
}

function renderEntregaContenido(ticket: TicketImprimibleModel) {
  if (!ticket.entrega) return null;

  return (
    <>
      <div className="border-b-2 border-dashed border-slate-900 pb-2 text-center">
        <p className="text-base font-black tracking-wide">TICKET DE ENTREGA</p>
        <p className="text-sm font-bold">{ticket.entrega.numeroPedido}</p>
        <p className="mt-1 rounded bg-slate-900 px-2 py-0.5 text-xs font-black text-white">
          {ticket.entrega.modalidadPago === 'PREPAGADO'
            ? 'PREPAGADO · NO COBRAR'
            : `CONTRA ENTREGA · COBRAR ${formatCurrency(ticket.entrega.total)}`}
        </p>
      </div>

      <div className="space-y-0.5 border-b border-dashed border-slate-500 py-2">
        <p className="font-bold">Cliente: {ticket.entrega.clienteNombre}</p>
        <p>Tel: {ticket.entrega.clienteTelefono}</p>
        <p className="font-bold">Zona: {ticket.entrega.zonaNombre}</p>
        <p>Dir: {ticket.entrega.direccion}</p>
        {ticket.entrega.referencia && <p>Ref: {ticket.entrega.referencia}</p>}
        {ticket.entrega.observaciones && (
          <p className="mt-1 rounded bg-amber-100 px-1.5 py-0.5 font-bold">
            OBS: {ticket.entrega.observaciones}
          </p>
        )}
      </div>

      <div className="space-y-1.5 border-b border-dashed border-slate-500 py-2">
        {ticket.venta.detalles.map((item) => {
          const parsed = parsearNotasPersonalizacion(item.notas);
          return (
            <div
              key={item.id}
              className={parsed.esCombo ? 'ml-3 border-l-2 border-slate-400 pl-2' : undefined}
            >
              <div className="flex items-start justify-between gap-2">
                <span className="min-w-0 break-words">
                  {parsed.esCombo && <span className="font-bold">↳ [Combo] </span>}
                  {item.cantidad}x {item.nombrePlatillo}
                </span>
                <span className="shrink-0 whitespace-nowrap tabular-nums">
                  {formatCurrency(item.subtotal)}
                </span>
              </div>
              {parsed.cambios.length > 0 && (
                <div className="mt-0.5 ml-2 space-y-0.5 border-l border-slate-400 pl-2 text-[11px] text-slate-700">
                  {parsed.cambios.map((cambio, idx) => (
                    <p key={idx} className="break-words">
                      ↳ {cambio}
                    </p>
                  ))}
                </div>
              )}
            </div>
          );
        })}
        <div className="flex items-start justify-between gap-2 border-t border-dotted border-slate-400 pt-1 font-semibold">
          <span className="min-w-0 break-words">Envío ({ticket.entrega.zonaNombre})</span>
          <span className="shrink-0 whitespace-nowrap tabular-nums">
            {formatCurrency(ticket.entrega.costoEnvio)}
          </span>
        </div>
      </div>

      <div className="space-y-1 pt-2">
        <div className="flex justify-between gap-2 text-sm font-black">
          <span>TOTAL:</span>
          <span className="shrink-0 whitespace-nowrap tabular-nums">
            {formatCurrency(ticket.entrega.total)}
          </span>
        </div>
        {ticket.entrega.modalidadPago === 'CONTRA_ENTREGA' && (
          <>
            <p>Método esperado: {ticket.entrega.metodoPagoEsperado}</p>
            {ticket.entrega.montoConQuePaga !== null && ticket.entrega.montoConQuePaga > ticket.entrega.total && (
              <p className="font-bold">
                Paga con {formatCurrency(ticket.entrega.montoConQuePaga)} · Llevar vuelto:{' '}
                {formatCurrency(ticket.entrega.montoConQuePaga - ticket.entrega.total)}
              </p>
            )}
          </>
        )}
      </div>
    </>
  );
}

/**
 * Modal de vista previa e impresión térmica 80mm en un solo clic:
 * 1. Factura del cliente (o Ticket de entrega) (corte)
 * 2. Comanda Mostrador (corte)
 * 3. Ticket de entrega (si acompaña a factura en domicilio) (corte)
 * 4. Comanda Cocina — SIEMPRE DE ÚLTIMO (corte)
 */
export const PrintTicketsModal: React.FC<PrintTicketsModalProps> = ({
  ticket,
  includeFactura = true,
  includeComanda = true,
  includeComandaMostrador = true,
  includeEntrega = true,
  autoPrint = false,
  reimpresionComanda,
  onClose,
}) => {
  const titleId = useId();
  const printBtnRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const mouseDownOnBackdropRef = useRef(false);
  const ultimoIntentoRef = useRef<TicketImprimibleModel | null>(null);

  const [imprimiendo, setImprimiendo] = useState(false);
  const [impreso, setImpreso] = useState(false);
  const [errorImpresion, setErrorImpresion] = useState<string | null>(null);

  // Estado del agente local de impresoras (guardado automático en localStorage)
  const [configImpresoras, setConfigImpresoras] = useState<ConfigImpresorasLocal>(() =>
    leerConfigImpresoras(),
  );
  const [agenteConectado, setAgenteConectado] = useState(false);
  const [cargandoAgente, setCargandoAgente] = useState(false);
  const [impresorasWindows, setImpresorasWindows] = useState<ImpresoraWindowsInfo[]>([]);
  const [mostrarConfigImpresoras, setMostrarConfigImpresoras] = useState(false);

  onCloseRef.current = onClose;

  const detectarAgente = useCallback(async () => {
    setCargandoAgente(true);
    try {
      const activo = await printAgentService.verificarEstado();
      setAgenteConectado(activo);
      if (activo) {
        const lista = await printAgentService.listarImpresoras().catch(() => []);
        setImpresorasWindows(lista);
      } else {
        setImpresorasWindows([]);
      }
    } finally {
      setCargandoAgente(false);
    }
  }, []);

  useEffect(() => {
    setImprimiendo(false);
    setImpreso(false);
    setErrorImpresion(null);
    if (ticket) {
      setConfigImpresoras(leerConfigImpresoras());
      void detectarAgente();
    } else {
      ultimoIntentoRef.current = null;
    }
  }, [ticket, detectarAgente]);

  const actualizarConfigImpresoras = (next: ConfigImpresorasLocal) => {
    setConfigImpresoras(next);
    guardarConfigImpresoras(next);
  };

  const mostrarComandaCocina = Boolean(ticket?.comanda && includeComanda);
  const mostrarEntrega = Boolean(ticket?.entrega && includeEntrega);
  // Comanda de mostrador acompaña tanto a la venta con factura como a pedidos a domicilio/entrega
  const mostrarComandaMostrador = Boolean(
    ticket?.comanda && includeComanda && includeComandaMostrador && (includeFactura || mostrarEntrega),
  );
  const soloComandaCocina = mostrarComandaCocina && !includeFactura && !mostrarEntrega;
  const esReimpresionComanda = reimpresionComanda ?? soloComandaCocina;

  const hojasOrdenadas: TicketHoja[] = [];
  if (ticket) {
    if (includeFactura) {
      hojasOrdenadas.push({
        key: 'factura-cliente',
        etiqueta: '1 · Factura',
        contenido: renderFacturaContenido(ticket),
      });
    } else if (mostrarEntrega) {
      hojasOrdenadas.push({
        key: 'ticket-entrega',
        etiqueta: '1 · Ticket de entrega',
        contenido: renderEntregaContenido(ticket),
      });
    }
    if (mostrarComandaMostrador) {
      hojasOrdenadas.push({
        key: 'comanda-mostrador',
        etiqueta: `${hojasOrdenadas.length + 1} · Comanda Mostrador`,
        contenido: renderComandaContenido(ticket, 'COMANDA MOSTRADOR', false),
      });
    }
    if (includeFactura && mostrarEntrega) {
      hojasOrdenadas.push({
        key: 'ticket-entrega',
        etiqueta: `${hojasOrdenadas.length + 1} · Ticket de entrega`,
        contenido: renderEntregaContenido(ticket),
      });
    }
    if (mostrarComandaCocina) {
      hojasOrdenadas.push({
        key: 'comanda-cocina',
        etiqueta: `${hojasOrdenadas.length + 1} · Comanda Cocina`,
        contenido: renderComandaContenido(ticket, 'COMANDA COCINA', esReimpresionComanda),
      });
    }
  }

  const imprimirTodoUnClic = useCallback(async () => {
    if (!ticket || hojasOrdenadas.length === 0) return;
    ultimoIntentoRef.current = ticket;
    setErrorImpresion(null);

    const targetCaja = agenteConectado ? configImpresoras.caja : null;
    const targetCocina = agenteConectado ? configImpresoras.cocina : null;
    const usarAgente = Boolean(agenteConectado && (targetCaja || targetCocina));

    if (usarAgente) {
      setImprimiendo(true);
      try {
        const debeAbrirGaveta =
          includeFactura &&
          !ticket.venta.pendienteCobro &&
          (!configImpresoras.abrirGavetaSoloEfectivo || ticket.venta.metodoPago === 'EFECTIVO');

        const hayHojasPreviasACocina =
          includeFactura || mostrarComandaMostrador || mostrarEntrega;

        if (mostrarComandaCocina && hayHojasPreviasACocina) {
          // Siempre enviamos primero Factura -> Comanda Mostrador (y Entrega si aplica)
          // y de último Comanda Cocina en un envío separado: así se garantiza el orden exacto
          // tanto con 2 impresoras como con 1 sola impresora (incluso con print-agent previo).
          const destinoCaja = targetCaja || targetCocina!;
          const destinoCocina =
            targetCaja && targetCocina && !sonDestinosIguales(targetCaja, targetCocina)
              ? targetCocina
              : destinoCaja;

          await printAgentService.imprimirTicket({
            destino: 'PAQUETE',
            target: destinoCaja,
            ticket,
            opciones: {
              incluirFactura: includeFactura,
              incluirComandaCocina: false,
              incluirComandaMostrador: mostrarComandaMostrador,
              incluirEntrega: mostrarEntrega,
              abrirGaveta: debeAbrirGaveta,
            },
          });
          await printAgentService.imprimirTicket({
            destino: 'COCINA',
            target: destinoCocina,
            ticket,
            opciones: {
              esReimpresion: esReimpresionComanda,
              abrirGaveta: false,
            },
          });
        } else {
          // Ticket único (solo factura, solo entrega o solo comanda de cocina)
          const targetUnico =
            (soloComandaCocina && targetCocina) ||
            targetCaja ||
            targetCocina!;
          await printAgentService.imprimirTicket({
            destino: 'PAQUETE',
            target: targetUnico,
            ticket,
            opciones: {
              incluirFactura: includeFactura,
              incluirComandaCocina: mostrarComandaCocina,
              incluirComandaMostrador: mostrarComandaMostrador,
              incluirEntrega: mostrarEntrega,
              abrirGaveta: debeAbrirGaveta,
              esReimpresion: esReimpresionComanda,
            },
          });
        }
        setImpreso(true);
      } catch (err) {
        setErrorImpresion(
          err instanceof Error
            ? `${err.message} Verifica la conexión o abre "Impresoras" para ajustar.`
            : 'No se pudo enviar a la impresora asignada.',
        );
      } finally {
        setImprimiendo(false);
      }
      return;
    }

    // Impresión estándar del navegador: 1 solo clic imprime las 3 hojas en orden con corte entre páginas
    window.print();
    setImpreso(true);
  }, [
    ticket,
    hojasOrdenadas.length,
    agenteConectado,
    configImpresoras,
    includeFactura,
    esReimpresionComanda,
    soloComandaCocina,
    mostrarComandaCocina,
    mostrarComandaMostrador,
    mostrarEntrega,
  ]);

  // Auto-impresión solo si está activada en env y el agente local no está pendiente de detección
  useEffect(() => {
    if (ticket && autoPrint && env.AUTO_PRINT_ENABLED && !cargandoAgente) {
      const timer = setTimeout(() => {
        if (ultimoIntentoRef.current !== ticket) void imprimirTodoUnClic();
      }, 350);
      return () => clearTimeout(timer);
    }
  }, [ticket, autoPrint, cargandoAgente, imprimirTodoUnClic]);

  useEffect(() => {
    if (!ticket) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const focusTimer = window.requestAnimationFrame(() => {
      printBtnRef.current?.focus();
    });

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCloseRef.current();
        return;
      }
      if (e.key === 'Tab' && dialogRef.current) {
        const focusable = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>('button:not([disabled]), [tabindex]:not([tabindex="-1"])'),
        );
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.cancelAnimationFrame(focusTimer);
      window.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = prevOverflow;
      const prev = previousFocusRef.current;
      if (prev && prev.isConnected) prev.focus();
      previousFocusRef.current = null;
    };
  }, [ticket]);

  if (!ticket) return null;

  const gridColsClass =
    hojasOrdenadas.length >= 3
      ? 'md:grid-cols-3'
      : hojasOrdenadas.length === 2
        ? 'md:grid-cols-2'
        : 'grid-cols-1';
  const modalWidthClass = hojasOrdenadas.length >= 3 ? 'max-w-5xl' : 'max-w-3xl';

  const textoBotonPrincipal = imprimiendo
    ? 'Imprimiendo...'
    : hojasOrdenadas.length > 1
      ? impreso
        ? `Volver a imprimir (${hojasOrdenadas.length} tickets)`
        : `Imprimir todo (${hojasOrdenadas.length} tickets)`
      : impreso
        ? 'Volver a imprimir'
        : 'Imprimir ahora';

  return (
    <>
      <div
        className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 p-4 backdrop-blur-sm"
        onMouseDown={(e) => {
          mouseDownOnBackdropRef.current = e.target === e.currentTarget;
        }}
        onClick={(e) => {
          if (mouseDownOnBackdropRef.current && e.target === e.currentTarget) {
            onClose();
          }
          mouseDownOnBackdropRef.current = false;
        }}
      >
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          className={`flex max-h-[92vh] w-full ${modalWidthClass} flex-col overflow-hidden rounded-2xl bg-white shadow-2xl`}
        >
          {/* Barra superior con 1 solo botón de impresión + configuración de impresoras */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 id={titleId} className="text-lg font-bold text-slate-900">
                  {includeFactura
                    ? mostrarComandaCocina
                      ? 'Factura y comanda de cocina'
                      : `${autoPrint ? 'Factura' : 'Reimpresión de factura'} ${ticket.factura.numeroCompleto}`
                    : mostrarEntrega
                      ? `${mostrarComandaCocina ? 'Tickets de pedido' : 'Ticket de entrega'} ${ticket.entrega?.numeroPedido ?? ''}`
                      : `${esReimpresionComanda ? 'Reimpresión de comanda' : 'Comanda de cocina'} ${ticket.comanda?.numeroComanda ?? ''}`}
                </h3>
                {impreso && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-800">
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    Impreso
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-600">
                {hojasOrdenadas.length > 1
                  ? `1 clic imprime con corte: ${hojasOrdenadas.map((h) => h.etiqueta).join(' → ')}`
                  : 'Formato centrado para impresora térmica de 80 mm'}
              </p>
              {agenteConectado && (configImpresoras.caja || configImpresoras.cocina) && (
                <p className="mt-0.5 text-[11px] font-bold text-emerald-700">
                  Directo · Caja: {describirDestinoImpresora(configImpresoras.caja)}
                  {configImpresoras.cocina
                    ? ` · Cocina: ${describirDestinoImpresora(configImpresoras.cocina)}`
                    : ''}
                </p>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                ref={printBtnRef}
                type="button"
                disabled={imprimiendo}
                onClick={() => void imprimirTodoUnClic()}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-brand-700 px-4 py-2 text-sm font-extrabold text-white shadow-sm transition hover:bg-brand-800 disabled:opacity-60"
              >
                <Printer className="h-4 w-4" aria-hidden="true" />
                {textoBotonPrincipal}
              </button>
              <button
                type="button"
                onClick={() => setMostrarConfigImpresoras((v) => !v)}
                aria-expanded={mostrarConfigImpresoras}
                className={`inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition ${
                  mostrarConfigImpresoras
                    ? 'border-brand-300 bg-brand-50 text-brand-800'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-full ${agenteConectado ? 'bg-emerald-500' : 'bg-slate-300'}`}
                  aria-hidden="true"
                />
                <Settings2 className="h-4 w-4" aria-hidden="true" />
                Impresoras
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Cerrar vista previa de impresión"
                className="rounded-xl p-2 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
          </div>

          {mostrarConfigImpresoras && (
            <ConfigImpresorasPanel
              agenteConectado={agenteConectado}
              cargandoAgente={cargandoAgente}
              impresorasWindows={impresorasWindows}
              config={configImpresoras}
              onChangeConfig={actualizarConfigImpresoras}
              onRecargarAgente={() => void detectarAgente()}
            />
          )}

          {/* Vista previa de las 3 hojas en orden */}
          <div className="overflow-y-auto bg-slate-100 p-5">
            {errorImpresion && (
              <div className="mb-4">
                <Alert type="error" message={errorImpresion} />
              </div>
            )}

            <div className={`mx-auto grid grid-cols-1 gap-5 ${gridColsClass}`}>
              {hojasOrdenadas.map((hoja) => (
                <div key={hoja.key} className="flex flex-col items-center gap-2">
                  <span className="rounded-full bg-slate-200 px-3 py-0.5 text-[11px] font-bold text-slate-700">
                    {hoja.etiqueta}
                  </span>
                  <div className="mx-auto w-full max-w-[300px] rounded-xl border border-slate-300 bg-white p-4 font-mono text-xs text-slate-900 shadow-sm">
                    {hoja.contenido}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Portal limpio directo en body: imprime todas las hojas en orden exacto con corte entre cada una */}
      {typeof document !== 'undefined' &&
        createPortal(
          <div className="print-only-root" aria-hidden="true">
            {hojasOrdenadas.map((hoja) => (
              <section key={hoja.key} className="print-ticket-page" data-ticket-tipo={hoja.key}>
                {hoja.contenido}
              </section>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
};
