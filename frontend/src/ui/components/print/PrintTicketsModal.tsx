import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Printer, Settings2, X } from 'lucide-react';
import { env } from '../../../config/env';
import { TicketImprimibleModel } from '../../../models';
import {
  ConfigImpresorasLocal,
  describirDestinoImpresora,
  DestinoImpresoraConfig,
  EstadoConexionAgente,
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
  copiasFactura?: 1 | 2;
  includeComanda?: boolean;
  includeEntrega?: boolean;
  autoPrint?: boolean;
  reimpresionComanda?: boolean;
  onClose: () => void;
}

interface TicketHoja {
  key: 'factura-cliente' | 'factura-copia' | 'comanda-cocina' | 'ticket-entrega';
  etiqueta: string;
  contenido: React.ReactNode;
}

function sonDestinosIguales(
  a: DestinoImprimibleTarget | null,
  b: DestinoImprimibleTarget | null,
): boolean {
  if (!a || !b || a.tipo !== b.tipo) return false;
  if (a.tipo === 'windows' && b.tipo === 'windows') return a.nombre === b.nombre;
  if (a.tipo === 'tcp' && b.tipo === 'tcp') return a.host === b.host && a.port === b.port;
  return false;
}

type DestinoImprimibleTarget = DestinoImpresoraConfig;

function renderFacturaContenido(ticket: TicketImprimibleModel, etiquetaCopia?: string) {
  const entrega = ticket.entrega;
  return (
    <>
      <div className="border-b-2 border-dashed border-black pb-2 text-center">
        <p className="ticket-titulo text-[15px] font-black uppercase leading-tight text-black">
          {ticket.sucursal.nombre}
        </p>
        <p className="font-semibold text-black">NIT: {ticket.sucursal.nit}</p>
        <p className="font-semibold text-black">{ticket.sucursal.direccion}</p>
        {ticket.sucursal.telefono && (
          <p className="font-semibold text-black">Tel: {ticket.sucursal.telefono}</p>
        )}
        <p className="ticket-subtitulo mt-2 text-sm font-black text-black">
          FACTURA {etiquetaCopia ? ticket.factura.numeroCopiaCaja ?? ticket.factura.numeroCompleto : ticket.factura.numeroCompleto}
          {ticket.factura.reimpresionesCount > 0 && ` (COPIA #${ticket.factura.reimpresionesCount})`}
        </p>
        {etiquetaCopia && (
          <p className="ticket-banner mt-1 border-2 border-black px-2 py-0.5 text-xs font-black uppercase tracking-wide text-black">
            {etiquetaCopia}
          </p>
        )}
        {entrega && (
          <p className="ticket-banner mt-1 border-2 border-black px-2 py-0.5 text-xs font-black uppercase text-black">
            {entrega.modalidadPago === 'PREPAGADO'
              ? 'PREPAGADO · NO COBRAR'
              : `CONTRA ENTREGA · COBRAR ${formatCurrency(entrega.total)}`}
          </p>
        )}
        {ticket.factura.estado === 'ANULADA' && (
          <p className="ticket-banner mt-1 border-2 border-black px-2 py-0.5 font-black text-red-700">
            *** ANULADA ***
          </p>
        )}
      </div>

      <div className="space-y-0.5 border-b border-dashed border-black py-2 font-semibold text-black">
        <p>Fecha: {formatDateTime(ticket.factura.createdAt)}</p>
        <p className="font-bold">Cliente: {ticket.factura.clienteNombre}</p>
        <p>NIT: {ticket.factura.clienteNit}</p>
        {entrega?.clienteTelefono && <p className="font-bold">Tel: {entrega.clienteTelefono}</p>}
        <p>
          Servicio: <span className="font-bold">{ticket.venta.tipoServicio}</span>
          {ticket.comanda?.mesaNumero ? ` (${ticket.comanda.mesaNumero})` : ''}
        </p>
        {ticket.factura.zonaEntregaNombre && (
          <p className="font-bold">Zona entrega: {ticket.factura.zonaEntregaNombre}</p>
        )}
        {ticket.venta.tipoServicio === 'DELIVERY' && (entrega?.direccion || ticket.factura.clienteDireccion) && (
          <p className="font-bold">Dirección: {entrega?.direccion ?? ticket.factura.clienteDireccion}</p>
        )}
        {entrega?.referencia && <p>Ref: {entrega.referencia}</p>}
        {entrega?.observaciones && (
          <p className="ticket-nota-cocina mt-1 border-l-[3px] border-black pl-2 font-extrabold">
            OBS: {entrega.observaciones}
          </p>
        )}
        {ticket.comanda?.nombreTurno && <p className="font-bold">Turno/Entrega: {ticket.comanda.nombreTurno}</p>}
        <p>Atendió: {ticket.venta.cajeroNombre}</p>
      </div>

      <div className="border-b border-dashed border-black py-2 text-black">
        <div className="mb-1.5 flex justify-between gap-2 border-b border-black pb-1 text-xs font-black uppercase">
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
                  ? 'mb-1.5 ml-2.5 border-l-2 border-black pl-2'
                  : 'mb-1.5'
              }
            >
              <div className="ticket-item flex items-start justify-between gap-2 font-bold">
                <span className="min-w-0 break-words">
                  {parsed.esCombo && <span className="font-black">» [Combo] </span>}
                  {item.cantidad}x {item.nombrePlatillo}
                  {!!item.cantidadCortesia && ` · ${item.cantidadCortesia} de cortesía`}
                </span>
                <span className="shrink-0 whitespace-nowrap font-bold tabular-nums">
                  {formatCurrency(item.subtotal)}
                </span>
              </div>
              {parsed.cambios.length > 0 && (
                <div className="ticket-subnota mt-0.5 ml-2 space-y-0.5 border-l-2 border-black pl-2 text-xs font-bold text-black">
                  {parsed.cambios.map((cambio, idx) => (
                    <p key={idx} className="break-words">
                      » {cambio}
                    </p>
                  ))}
                </div>
              )}
            </div>
          );
        })}
        {(ticket.factura.costoEnvio ?? 0) > 0 && (
          <div className="mt-1.5 border-t border-dashed border-black pt-1">
            <div className="ticket-item flex items-start justify-between gap-2 font-bold">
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

      <div className="space-y-1 border-b border-dashed border-black py-2 font-semibold text-black">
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
        <div className="ticket-total flex justify-between gap-2 pt-0.5 text-[15px] font-black">
          <span>TOTAL:</span>
          <span className="shrink-0 whitespace-nowrap tabular-nums">
            {formatCurrency(ticket.factura.total)}
          </span>
        </div>
      </div>

      <div className="space-y-0.5 pt-2 font-semibold text-black">
        <p className="font-bold">
          Pago:{' '}
          {ticket.venta.pendienteCobro
            ? 'Pendiente de pago'
            : ticket.venta.metodoPago === 'SIN_COBRO'
              ? 'Cortesía · sin cobro'
              : ticket.venta.metodoPago}
        </p>
        {!ticket.venta.pendienteCobro && ticket.venta.metodoPago === 'EFECTIVO' && (
          <>
            <p>Recibido: {formatCurrency(ticket.venta.montoRecibido)}</p>
            <p className="font-bold">Cambio: {formatCurrency(ticket.venta.cambio)}</p>
          </>
        )}
        {entrega?.modalidadPago === 'CONTRA_ENTREGA' && (
          <>
            <p>Método esperado: {entrega.metodoPagoEsperado}</p>
            {entrega.montoConQuePaga !== null && entrega.montoConQuePaga > entrega.total && (
              <p className="font-extrabold">
                Paga con {formatCurrency(entrega.montoConQuePaga)} · Llevar vuelto:{' '}
                {formatCurrency(entrega.montoConQuePaga - entrega.total)}
              </p>
            )}
          </>
        )}
        {ticket.factura.felUuid && <p className="mt-1 break-all">FEL UUID: {ticket.factura.felUuid}</p>}
        <p className="mt-2.5 text-center font-extrabold">¡Gracias por su preferencia!</p>
      </div>
    </>
  );
}

function renderComandaCocinaContenido(
  ticket: TicketImprimibleModel,
  esReimpresion: boolean,
) {
  if (!ticket.comanda) return null;

  return (
    <>
      <div className="border-b-2 border-dashed border-black pb-2 text-center text-black">
        <p className="ticket-titulo text-base font-black tracking-wide">COMANDA COCINA</p>
        <p className="ticket-subtitulo mt-0.5 text-sm font-black">{ticket.comanda.numeroComanda}</p>
        {esReimpresion && <p className="text-xs font-black">*** REIMPRESIÓN ***</p>}
        <p className="ticket-subtitulo mt-1 text-sm font-extrabold uppercase">
          {ticket.comanda.tipoServicio === 'MOSTRADOR'
            ? 'EN MOSTRADOR'
            : ticket.comanda.tipoServicio}
          {ticket.comanda.mesaNumero ? ` — ${ticket.comanda.mesaNumero}` : ''}
        </p>
        {ticket.comanda.nombreTurno && (
          <p className="ticket-banner mt-1.5 border-2 border-black px-2 py-0.5 text-sm font-black text-black">
            LLAMAR A: {ticket.comanda.nombreTurno}
          </p>
        )}
      </div>

      <div className="space-y-0.5 border-b border-dashed border-black py-2 font-semibold text-black">
        <p>Hora: {formatDateTime(ticket.comanda.createdAt)}</p>
        <p className="font-bold">Ref: {ticket.entrega?.numeroPedido ?? ticket.factura.numeroCompleto}</p>
        <p>Atendió: {ticket.venta.cajeroNombre}</p>
        {ticket.comanda.zonaEntregaNombre && (
          <p className="mt-1 font-extrabold">Zona: {ticket.comanda.zonaEntregaNombre}</p>
        )}
        {ticket.comanda.direccionEntrega && <p>Dir: {ticket.comanda.direccionEntrega}</p>}
        {ticket.comanda.referenciaEntrega && <p>Ref entrega: {ticket.comanda.referenciaEntrega}</p>}
      </div>

      <div className="space-y-2.5 py-3 text-black">
        {ticket.venta.detalles.map((item) => {
          const parsed = parsearNotasPersonalizacion(item.notas);
          return (
            <div
              key={item.id}
              className={
                parsed.esCombo
                  ? 'ml-2.5 border-b border-dashed border-black border-l-[3px] border-l-black pb-2 pl-2'
                  : 'border-b border-dashed border-black pb-2'
              }
            >
              <p className="ticket-item-cocina min-w-0 break-words text-[15px] font-black leading-snug">
                {parsed.esCombo ? '» [COMBO] ' : ''}[{item.cantidad}] {item.nombrePlatillo}
                {!!item.cantidadCortesia && ` · ${item.cantidadCortesia} de cortesía`}
              </p>
              {parsed.cambios.length > 0 && (
                <div className="mt-1 ml-1 space-y-1">
                  {parsed.cambios.map((cambio, idx) => (
                    <p
                      key={idx}
                      className="ticket-nota-cocina border-l-[3px] border-black bg-amber-50 py-0.5 pl-2 text-xs font-extrabold text-black"
                    >
                      » {cambio}
                    </p>
                  ))}
                </div>
              )}
            </div>
          );
        })}
        {(ticket.comanda.costoEnvio ?? 0) > 0 && (
          <div className="flex justify-between gap-2 border-t border-dashed border-black pt-1.5 font-extrabold">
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
      <div className="border-b-2 border-dashed border-black pb-2 text-center text-black">
        <p className="ticket-titulo text-base font-black tracking-wide">TICKET DE ENTREGA</p>
        <p className="ticket-subtitulo text-sm font-black">{ticket.entrega.numeroPedido}</p>
        <p className="ticket-banner mt-1 border-2 border-black px-2 py-0.5 text-xs font-black text-black">
          {ticket.entrega.modalidadPago === 'PREPAGADO'
            ? 'PREPAGADO · NO COBRAR'
            : `CONTRA ENTREGA · COBRAR ${formatCurrency(ticket.entrega.total)}`}
        </p>
      </div>

      <div className="space-y-0.5 border-b border-dashed border-black py-2 font-semibold text-black">
        <p className="font-bold">Cliente: {ticket.entrega.clienteNombre}</p>
        <p className="font-bold">Tel: {ticket.entrega.clienteTelefono}</p>
        <p className="font-bold">Zona: {ticket.entrega.zonaNombre}</p>
        <p className="font-bold">Dir: {ticket.entrega.direccion}</p>
        {ticket.entrega.referencia && <p>Ref: {ticket.entrega.referencia}</p>}
        {ticket.entrega.observaciones && (
          <p className="ticket-nota-cocina mt-1 border-l-[3px] border-black bg-amber-50 py-0.5 pl-2 font-extrabold">
            OBS: {ticket.entrega.observaciones}
          </p>
        )}
      </div>

      <div className="space-y-1.5 border-b border-dashed border-black py-2 text-black">
        {ticket.venta.detalles.map((item) => {
          const parsed = parsearNotasPersonalizacion(item.notas);
          return (
            <div
              key={item.id}
              className={parsed.esCombo ? 'ml-2.5 border-l-2 border-black pl-2' : undefined}
            >
              <div className="ticket-item flex items-start justify-between gap-2 font-bold">
                <span className="min-w-0 break-words">
                  {parsed.esCombo && <span className="font-black">» [Combo] </span>}
                  {item.cantidad}x {item.nombrePlatillo}
                </span>
                <span className="shrink-0 whitespace-nowrap font-bold tabular-nums">
                  {formatCurrency(item.subtotal)}
                </span>
              </div>
              {parsed.cambios.length > 0 && (
                <div className="ticket-subnota mt-0.5 ml-2 space-y-0.5 border-l-2 border-black pl-2 text-xs font-bold text-black">
                  {parsed.cambios.map((cambio, idx) => (
                    <p key={idx} className="break-words">
                      » {cambio}
                    </p>
                  ))}
                </div>
              )}
            </div>
          );
        })}
        <div className="ticket-item flex items-start justify-between gap-2 border-t border-dashed border-black pt-1 font-bold">
          <span className="min-w-0 break-words">Envío ({ticket.entrega.zonaNombre})</span>
          <span className="shrink-0 whitespace-nowrap tabular-nums">
            {formatCurrency(ticket.entrega.costoEnvio)}
          </span>
        </div>
      </div>

      <div className="space-y-1 pt-2 font-semibold text-black">
        <div className="ticket-total flex justify-between gap-2 text-[15px] font-black">
          <span>TOTAL:</span>
          <span className="shrink-0 whitespace-nowrap tabular-nums">
            {formatCurrency(ticket.entrega.total)}
          </span>
        </div>
        {ticket.entrega.modalidadPago === 'CONTRA_ENTREGA' && (
          <>
            <p>Método esperado: {ticket.entrega.metodoPagoEsperado}</p>
            {ticket.entrega.montoConQuePaga !== null && ticket.entrega.montoConQuePaga > ticket.entrega.total && (
              <p className="font-extrabold">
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
 * 1. Factura (Cliente) (corte)
 * 2. Factura (Copia Caja) (corte)
 * 3. Comanda Cocina — SIEMPRE DE ÚLTIMO (corte)
 */
export const PrintTicketsModal: React.FC<PrintTicketsModalProps> = ({
  ticket,
  includeFactura = true,
  copiasFactura,
  includeComanda = true,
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

  const [configImpresoras, setConfigImpresoras] = useState<ConfigImpresorasLocal>(() =>
    leerConfigImpresoras(),
  );
  const [estadoConexion, setEstadoConexion] = useState<EstadoConexionAgente>('apagado');
  const [soportaPaquete, setSoportaPaquete] = useState(false);
  const [cargandoAgente, setCargandoAgente] = useState(false);
  const [impresorasWindows, setImpresorasWindows] = useState<ImpresoraWindowsInfo[]>([]);
  const [mostrarConfigImpresoras, setMostrarConfigImpresoras] = useState(false);
  const agenteConectado = estadoConexion === 'conectado';

  onCloseRef.current = onClose;

  const detectarAgente = useCallback(async () => {
    setCargandoAgente(true);
    try {
      const diag = await printAgentService.diagnosticarConexion();
      setEstadoConexion(diag.estado);
      setSoportaPaquete(diag.soportaPaquete === true);
      setImpresorasWindows(
        diag.estado === 'conectado' ? await printAgentService.listarImpresoras().catch(() => []) : [],
      );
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

  const mostrarFactura = includeFactura && Boolean(ticket?.factura.id && ticket.factura.numeroCompleto);
  const mostrarComandaCocina = Boolean(ticket?.comanda && includeComanda);
  const mostrarEntrega = Boolean(ticket?.entrega && includeEntrega && !mostrarFactura);
  const copiasFacturaEfectivas = mostrarFactura ? (copiasFactura ?? 2) : 1;
  const esReimpresionComanda = reimpresionComanda ?? (mostrarComandaCocina && !mostrarFactura && !mostrarEntrega);

  const hojasOrdenadas: TicketHoja[] = [];
  if (ticket) {
    if (mostrarFactura) {
      hojasOrdenadas.push({
        key: 'factura-cliente',
        etiqueta: copiasFacturaEfectivas > 1 ? '1 · Factura (Cliente)' : '1 · Factura',
        contenido: renderFacturaContenido(ticket),
      });
      if (copiasFacturaEfectivas === 2) {
        hojasOrdenadas.push({
          key: 'factura-copia',
          etiqueta: '2 · Factura (Copia Caja)',
          contenido: renderFacturaContenido(ticket, 'COPIA CAJA'),
        });
      }
    } else if (mostrarEntrega) {
      hojasOrdenadas.push({
        key: 'ticket-entrega',
        etiqueta: '1 · Ticket de entrega',
        contenido: renderEntregaContenido(ticket),
      });
    }
    if (mostrarComandaCocina) {
      hojasOrdenadas.push({
        key: 'comanda-cocina',
        etiqueta: `${hojasOrdenadas.length + 1} · Comanda Cocina`,
        contenido: renderComandaCocinaContenido(ticket, esReimpresionComanda),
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
          mostrarFactura &&
          !ticket.venta.pendienteCobro &&
          (!configImpresoras.abrirGavetaSoloEfectivo || ticket.venta.metodoPago === 'EFECTIVO');

        const destinoCaja = targetCaja || targetCocina!;
        const destinoCocina =
          targetCaja && targetCocina && !sonDestinosIguales(targetCaja, targetCocina)
            ? targetCocina
            : destinoCaja;

        const imprimirEnPaquete = soportaPaquete && mostrarComandaCocina && (mostrarFactura || mostrarEntrega)
          && sonDestinosIguales(destinoCaja, destinoCocina);
        if (imprimirEnPaquete || mostrarFactura || mostrarEntrega) {
          await printAgentService.imprimirTicket({
            destino: imprimirEnPaquete ? 'PAQUETE' : mostrarFactura ? 'CAJA' : 'ENTREGA',
            target: destinoCaja,
            ticket,
            opciones: {
              copias: copiasFacturaEfectivas,
              abrirGaveta: debeAbrirGaveta,
              ...(imprimirEnPaquete ? {
                incluirFactura: mostrarFactura,
                incluirEntrega: mostrarEntrega,
                incluirComandaCocina: true,
                esReimpresion: esReimpresionComanda,
              } : {}),
            },
          });
        }

        if (mostrarComandaCocina && !imprimirEnPaquete) {
          await printAgentService.imprimirTicket({
            destino: 'COCINA',
            target: destinoCocina,
            ticket,
            opciones: {
              esReimpresion: esReimpresionComanda,
              abrirGaveta: false,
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

    // Impresión estándar del navegador: 1 solo clic imprime las hojas en orden con corte entre páginas
    window.print();
    setImpreso(true);
  }, [
    ticket,
    hojasOrdenadas.length,
    agenteConectado,
    soportaPaquete,
    configImpresoras,
    mostrarFactura,
    copiasFacturaEfectivas,
    esReimpresionComanda,
    mostrarComandaCocina,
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
                  {mostrarFactura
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
              estadoConexion={estadoConexion}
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
                  <div className="mx-auto w-full max-w-[300px] rounded-xl border border-slate-300 bg-white p-4 font-sans text-[13px] font-medium leading-snug text-black shadow-sm">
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
