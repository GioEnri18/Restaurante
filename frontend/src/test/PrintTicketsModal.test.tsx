import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TicketImprimibleModel } from '../models';
import {
  guardarConfigImpresoras,
  printAgentService,
} from '../services/printAgent.service';
import { PrintTicketsModal } from '../ui/components/print/PrintTicketsModal';

const TICKET_MOCK: TicketImprimibleModel = {
  sucursal: {
    nombre: 'La Parrilla Chapina - Zona 10',
    nit: '10482931-4',
    direccion: '4a Avenida 12-45 Zona 10, Ciudad de Guatemala',
    telefono: '+502 2367-8900',
  },
  factura: {
    id: 18,
    numeroCompleto: 'A-000018',
    serie: 'A',
    clienteNombre: 'Consumidor Final',
    clienteNit: 'CF',
    clienteDireccion: 'Ciudad',
    subtotalSinIva: 196.43,
    ivaMonto: 23.57,
    total: 220,
    estado: 'EMITIDA',
    reimpresionesCount: 0,
    felEstado: 'INTERNO',
    felUuid: null,
    createdAt: '2026-11-26T09:14:00.000Z',
  },
  venta: {
    id: 18,
    tipoServicio: 'MOSTRADOR',
    metodoPago: 'EFECTIVO',
    montoRecibido: 220,
    cambio: 0,
    cajeroNombre: 'Giovanni',
    detalles: [
      {
        id: 1,
        nombrePlatillo: 'Alitas a la barbacoa con papas',
        cantidad: 1,
        cantidadCortesia: 0,
        precioUnitario: 90,
        subtotal: 90,
        notas: 'Bien doradas',
      },
    ],
  },
  comanda: {
    numeroComanda: 'CMD-00018',
    tipoServicio: 'MOSTRADOR',
    mesaNumero: null,
    nombreTurno: null,
    createdAt: '2026-11-26T09:14:00.000Z',
  },
};

describe('PrintTicketsModal (1 clic -> 2 Facturas -> Comanda Cocina de último)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.spyOn(printAgentService, 'diagnosticarConexion').mockResolvedValue({
      estado: 'apagado',
      mensaje: 'El agente no responde',
      tokenRequerido: true,
    });
    vi.spyOn(printAgentService, 'listarImpresoras').mockResolvedValue([]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('con 1 solo clic imprime en orden exacto: 1. Factura (Cliente) -> 2. Factura (Copia Caja) -> 3. Comanda Cocina', async () => {
    const user = userEvent.setup();
    const capturasEnPrint: string[][] = [];

    vi.spyOn(window, 'print').mockImplementation(() => {
      const paginas = Array.from(
        document.body.querySelectorAll<HTMLElement>('.print-only-root .print-ticket-page'),
      );
      capturasEnPrint.push(paginas.map((el) => el.dataset.ticketTipo ?? ''));
    });

    render(
      <PrintTicketsModal
        ticket={TICKET_MOCK}
        includeFactura
        includeComanda
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByRole('heading', { name: 'Factura y comanda de cocina' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Imprimir todo (3 tickets)' }));

    expect(capturasEnPrint).toHaveLength(1);
    expect(capturasEnPrint[0]).toEqual([
      'factura-cliente',
      'factura-copia',
      'comanda-cocina',
    ]);

    const paginas = Array.from(
      document.body.querySelectorAll<HTMLElement>('.print-only-root .print-ticket-page'),
    );
    expect(paginas[0].textContent).toContain('FACTURA A-000018');
    expect(paginas[0].textContent).not.toContain('COPIA CAJA');
    expect(paginas[1].textContent).toContain('FACTURA A-000018');
    expect(paginas[1].textContent).toContain('COPIA CAJA');
    expect(paginas[2].textContent).toContain('COMANDA COCINA');
    expect(document.body.querySelector('.print-only-root')?.textContent).not.toContain('COMANDA MOSTRADOR');
    expect(screen.getByText('Impreso')).toBeInTheDocument();
  });

  it('en pedido a domicilio facturado imprime 2 Facturas (con datos de entrega) y de último solo Comanda Cocina', async () => {
    const user = userEvent.setup();
    const capturasEnPrint: string[][] = [];

    vi.spyOn(window, 'print').mockImplementation(() => {
      const paginas = Array.from(
        document.body.querySelectorAll<HTMLElement>('.print-only-root .print-ticket-page'),
      );
      capturasEnPrint.push(paginas.map((el) => el.dataset.ticketTipo ?? ''));
    });

    const ticketDomicilio: TicketImprimibleModel = {
      ...TICKET_MOCK,
      venta: { ...TICKET_MOCK.venta, tipoServicio: 'DELIVERY', pendienteCobro: true },
      entrega: {
        numeroPedido: 'DOM-000004',
        modalidadPago: 'CONTRA_ENTREGA',
        metodoPagoEsperado: 'EFECTIVO',
        clienteNombre: 'Josue',
        clienteTelefono: '49789875',
        direccion: 'zona 5',
        referencia: 'en el parque central',
        zonaNombre: 'zona 5',
        costoEnvio: 0,
        subtotalPlatillos: 113,
        total: 113,
        montoConQuePaga: 150,
        observaciones: 'traer salsas',
      },
    };

    render(
      <PrintTicketsModal
        ticket={ticketDomicilio}
        includeFactura
        includeComanda
        includeEntrega={false}
        reimpresionComanda={false}
        onClose={vi.fn()}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Imprimir todo (3 tickets)' }));

    expect(capturasEnPrint[0]).toEqual([
      'factura-cliente',
      'factura-copia',
      'comanda-cocina',
    ]);
    const paginas = Array.from(
      document.body.querySelectorAll<HTMLElement>('.print-only-root .print-ticket-page'),
    );
    expect(paginas[0].textContent).toContain('CONTRA ENTREGA · COBRAR Q 113.00');
    expect(paginas[0].textContent).toContain('Tel: 49789875');
    expect(paginas[0].textContent).toContain('Llevar vuelto: Q 37.00');
    expect(paginas[1].textContent).toContain('COPIA CAJA');
    expect(paginas[2].textContent).toContain('COMANDA COCINA');
    expect(document.body.querySelector('.print-only-root')?.textContent).not.toContain('REIMPRESIÓN');
  });

  it('en pedido a domicilio sin factura imprime Ticket de entrega y de último Comanda Cocina (sin Comanda Mostrador)', async () => {
    const user = userEvent.setup();
    const capturasEnPrint: string[][] = [];

    vi.spyOn(window, 'print').mockImplementation(() => {
      const paginas = Array.from(
        document.body.querySelectorAll<HTMLElement>('.print-only-root .print-ticket-page'),
      );
      capturasEnPrint.push(paginas.map((el) => el.dataset.ticketTipo ?? ''));
    });

    const ticketDomicilio: TicketImprimibleModel = {
      ...TICKET_MOCK,
      entrega: {
        numeroPedido: 'DOM-000004',
        modalidadPago: 'CONTRA_ENTREGA',
        metodoPagoEsperado: 'EFECTIVO',
        clienteNombre: 'Josue',
        clienteTelefono: '49789875',
        direccion: 'zona 5',
        referencia: 'en el parque central',
        zonaNombre: 'zona 5',
        costoEnvio: 0,
        subtotalPlatillos: 113,
        total: 113,
        montoConQuePaga: 150,
        observaciones: 'traer salsas',
      },
    };

    render(
      <PrintTicketsModal
        ticket={ticketDomicilio}
        includeFactura={false}
        includeComanda
        includeEntrega
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByRole('heading', { name: 'Tickets de pedido DOM-000004' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Imprimir todo (2 tickets)' }));

    expect(capturasEnPrint[0]).toEqual([
      'ticket-entrega',
      'comanda-cocina',
    ]);
    expect(document.body.querySelector('.print-only-root')?.textContent).not.toContain('REIMPRESIÓN');
    expect(document.body.querySelector('.print-only-root')?.textContent).not.toContain('COMANDA MOSTRADOR');
  });

  it('al reimprimir solo factura con copiasFactura=1 imprime únicamente 1 hoja de Factura', async () => {
    const user = userEvent.setup();
    const capturasEnPrint: string[][] = [];

    vi.spyOn(window, 'print').mockImplementation(() => {
      const paginas = Array.from(
        document.body.querySelectorAll<HTMLElement>('.print-only-root .print-ticket-page'),
      );
      capturasEnPrint.push(paginas.map((el) => el.dataset.ticketTipo ?? ''));
    });

    render(
      <PrintTicketsModal
        ticket={TICKET_MOCK}
        includeFactura
        copiasFactura={1}
        includeComanda={false}
        onClose={vi.fn()}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Imprimir ahora' }));
    expect(capturasEnPrint[0]).toEqual(['factura-cliente']);
  });

  it('imprime solo la comanda cuando el número disponible pertenece a un pedido para llevar', async () => {
    const imprimir = vi.spyOn(window, 'print').mockImplementation(() => {});
    render(
      <PrintTicketsModal
        ticket={{
          ...TICKET_MOCK,
          factura: { ...TICKET_MOCK.factura, id: 0, numeroCompleto: 'LLV-000042' },
          comanda: { ...TICKET_MOCK.comanda!, tipoServicio: 'LLEVAR' },
        }}
        includeFactura
        includeComanda
        onClose={vi.fn()}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Imprimir ahora' }));
    const hojas = document.querySelectorAll('.print-only-root .print-ticket-page');
    expect(imprimir).toHaveBeenCalledOnce();
    expect(Array.from(hojas, (hoja) => hoja.getAttribute('data-ticket-tipo'))).toEqual(['comanda-cocina']);
    expect(hojas[0]).toHaveTextContent('Ref: LLV-000042');
  });

  it('envía la primera comanda automáticamente solo a Cocina y permite reintentar si falla', async () => {
    const user = userEvent.setup();
    guardarConfigImpresoras({
      caja: { tipo: 'windows', nombre: 'Caja' },
      cocina: { tipo: 'windows', nombre: 'Cocina' },
      abrirGavetaSoloEfectivo: true,
      token: 'a'.repeat(64),
    });
    vi.spyOn(printAgentService, 'diagnosticarConexion').mockResolvedValue({
      estado: 'conectado',
      mensaje: 'Agente local conectado y autenticado',
      tokenRequerido: true,
    });
    const imprimir = vi.spyOn(printAgentService, 'imprimirTicket')
      .mockRejectedValueOnce(new Error('Impresora fuera de línea'))
      .mockResolvedValue(undefined);

    render(
      <PrintTicketsModal
        ticket={TICKET_MOCK}
        includeFactura={false}
        includeComanda
        includeEntrega={false}
        reimpresionComanda={false}
        autoPrint
        onClose={vi.fn()}
      />,
    );

    await screen.findByText(/Impresora fuera de línea/);
    expect(imprimir).toHaveBeenCalledTimes(1);
    expect(imprimir).toHaveBeenCalledWith(expect.objectContaining({
      destino: 'COCINA',
      target: { tipo: 'windows', nombre: 'Cocina' },
      opciones: expect.objectContaining({
        abrirGaveta: false,
        esReimpresion: false,
      }),
    }));
    await user.click(screen.getByRole('button', { name: 'Imprimir ahora' }));
    await waitFor(() => expect(imprimir).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('Impreso')).toBeInTheDocument();
  });

  it('al reimprimir solo comanda imprime únicamente Comanda Cocina con marca REIMPRESIÓN', async () => {
    const user = userEvent.setup();
    const capturasEnPrint: string[][] = [];

    vi.spyOn(window, 'print').mockImplementation(() => {
      const paginas = Array.from(
        document.body.querySelectorAll<HTMLElement>('.print-only-root .print-ticket-page'),
      );
      capturasEnPrint.push(paginas.map((el) => el.dataset.ticketTipo ?? ''));
    });

    render(
      <PrintTicketsModal
        ticket={TICKET_MOCK}
        includeFactura={false}
        includeComanda
        onClose={vi.fn()}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Imprimir ahora' }));
    expect(capturasEnPrint[0]).toEqual(['comanda-cocina']);
    expect(document.body.querySelector('.print-only-root')?.textContent).toContain('REIMPRESIÓN');
  });

  it.each([
    { nombre: 'una impresora', cocina: null, soportaPaquete: true },
    { nombre: 'una impresora con agente anterior', cocina: null, soportaPaquete: undefined },
    { nombre: 'impresoras separadas', cocina: { tipo: 'windows' as const, nombre: 'Cocina' }, soportaPaquete: true },
  ])('envía facturas y comanda por el destino correcto con $nombre', async ({ cocina, soportaPaquete }) => {
    const user = userEvent.setup();
    const usaPaquete = soportaPaquete && !cocina;
    guardarConfigImpresoras({
      caja: { tipo: 'windows', nombre: 'POS-80 Caja USB' },
      cocina,
      abrirGavetaSoloEfectivo: true,
      token: 'a'.repeat(64),
    });

    vi.spyOn(printAgentService, 'diagnosticarConexion').mockResolvedValue({
      estado: 'conectado',
      mensaje: 'Agente local conectado y autenticado',
      tokenRequerido: true,
      soportaPaquete,
    });
    vi.spyOn(printAgentService, 'listarImpresoras').mockResolvedValue([
      { nombre: 'POS-80 Caja USB', puerto: 'USB001', predeterminada: true, enRed: false },
    ]);
    const spyImprimir = vi.spyOn(printAgentService, 'imprimirTicket').mockResolvedValue();
    const spyWindowPrint = vi.spyOn(window, 'print').mockImplementation(() => { });

    render(
      <PrintTicketsModal
        ticket={TICKET_MOCK}
        includeFactura
        includeComanda
        onClose={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/Directo · Caja: POS-80 Caja USB/i)).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: 'Imprimir todo (3 tickets)' }));

    await waitFor(() => expect(spyImprimir).toHaveBeenCalledTimes(usaPaquete ? 1 : 2));
    expect(spyImprimir).toHaveBeenNthCalledWith(1, expect.objectContaining({
      destino: usaPaquete ? 'PAQUETE' : 'CAJA',
      target: { tipo: 'windows', nombre: 'POS-80 Caja USB' },
      ticket: TICKET_MOCK,
      opciones: expect.objectContaining(usaPaquete
        ? { copias: 2, abrirGaveta: true, incluirFactura: true, incluirComandaCocina: true, incluirEntrega: false }
        : { copias: 2, abrirGaveta: true }),
    }));
    if (!usaPaquete) {
      expect(spyImprimir).toHaveBeenNthCalledWith(2, expect.objectContaining({
        destino: 'COCINA', target: cocina ?? { tipo: 'windows', nombre: 'POS-80 Caja USB' }, ticket: TICKET_MOCK,
        opciones: { esReimpresion: false, abrirGaveta: false },
      }));
    }
    expect(spyWindowPrint).not.toHaveBeenCalled();
  });

  it('muestra de forma tabulada los cambios de papas y bebidas en combo en las 2 facturas y comanda cocina', () => {
    const ticketPersonalizado: TicketImprimibleModel = {
      ...TICKET_MOCK,
      venta: {
        ...TICKET_MOCK.venta,
        detalles: [
          {
            id: 101,
            nombrePlatillo: 'Alitas a la barbacoa con papas',
            cantidad: 1,
            cantidadCortesia: 0,
            precioUnitario: 96,
            subtotal: 96,
            notas: 'Papas: Papotas (+Q 6.00) | Sin cebolla',
          },
          {
            id: 102,
            nombrePlatillo: 'Horchata',
            cantidad: 1,
            cantidadCortesia: 0,
            precioUnitario: 10,
            subtotal: 10,
            notas: '[COMBO] Bebida natural en combo (ahorro Q 5.00)',
          },
        ],
      },
    };

    render(
      <PrintTicketsModal
        ticket={ticketPersonalizado}
        includeFactura
        includeComanda
        onClose={vi.fn()}
      />,
    );

    const paginas = Array.from(
      document.body.querySelectorAll<HTMLElement>('.print-only-root .print-ticket-page'),
    );
    expect(paginas).toHaveLength(3);

    // Ambas facturas incluyen los cambios tabulados y la bebida en combo
    for (const idx of [0, 1]) {
      expect(paginas[idx].textContent).toContain('» Papas: Papotas (+Q 6.00)');
      expect(paginas[idx].textContent).toContain('» Nota: Sin cebolla');
      expect(paginas[idx].textContent).toContain('» [Combo] 1x Horchata');
      expect(paginas[idx].textContent).toContain('» Bebida natural en combo (ahorro Q 5.00)');
    }

    // Comanda Cocina (hoja 3) también destaca cambios y combo tabulados
    expect(paginas[2].textContent).toContain('» Papas: Papotas (+Q 6.00)');
    expect(paginas[2].textContent).toContain('» [COMBO] [1] Horchata');
  });
});
