import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TicketImprimibleModel } from '../models';
import {
  construirHeadersAgente,
  esUrlLoopbackAgente,
  guardarConfigImpresoras,
  leerConfigImpresoras,
  printAgentService,
  resolverUrlAgente,
  type ConfigImpresorasLocal,
  type EstadoConexionAgente,
} from '../services/printAgent.service';
import { ConfigImpresorasPanel } from '../ui/components/print/ConfigImpresorasPanel';
import { PrintTicketsModal } from '../ui/components/print/PrintTicketsModal';

const TOKEN_DEMO = 'f'.repeat(64);

const TICKET_FALLBACK: TicketImprimibleModel = {
  sucursal: {
    nombre: 'La Parrilla Chapina',
    nit: '10482931-4',
    direccion: 'Zona 10, Guatemala',
    telefono: '+502 2367-8900',
  },
  factura: {
    id: 50,
    numeroCompleto: 'A-000050',
    serie: 'A',
    clienteNombre: 'Consumidor Final',
    clienteNit: 'CF',
    clienteDireccion: 'Ciudad',
    subtotalSinIva: 44.64,
    ivaMonto: 5.36,
    total: 50,
    estado: 'EMITIDA',
    reimpresionesCount: 0,
    felEstado: 'INTERNO',
    felUuid: null,
    createdAt: '2026-12-01T15:00:00.000Z',
  },
  venta: {
    id: 50,
    tipoServicio: 'MOSTRADOR',
    metodoPago: 'EFECTIVO',
    montoRecibido: 50,
    cambio: 0,
    cajeroNombre: 'Caja 1',
    detalles: [
      {
        id: 1,
        nombrePlatillo: 'Hamburguesa',
        cantidad: 1,
        cantidadCortesia: 0,
        precioUnitario: 50,
        subtotal: 50,
        notas: '',
      },
    ],
  },
  comanda: {
    numeroComanda: 'CMD-00050',
    tipoServicio: 'MOSTRADOR',
    mesaNumero: null,
    nombreTurno: null,
    createdAt: '2026-12-01T15:00:00.000Z',
  },
};

function crearRespuestaJson(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('printAgent.service y ConfigImpresorasPanel (seguridad y token)', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('envía X-Agent-Token únicamente hacia la URL loopback del agente y advierte ante URLs externas', () => {
    expect(esUrlLoopbackAgente('http://127.0.0.1:9180')).toBe(true);
    expect(esUrlLoopbackAgente('http://localhost:9180')).toBe(true);
    expect(esUrlLoopbackAgente('https://atacante.example:9180')).toBe(false);

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    resolverUrlAgente('https://atacante.example:9180');
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).not.toContain(TOKEN_DEMO);

    // URL del agente loopback -> adjunta cabecera
    const headersAgente = construirHeadersAgente(
      'http://127.0.0.1:9180/print',
      TOKEN_DEMO,
      { 'Content-Type': 'application/json' },
      'http://127.0.0.1:9180',
    );
    expect(headersAgente['X-Agent-Token']).toBe(TOKEN_DEMO);

    // URL externa o distinto origen -> NUNCA adjunta X-Agent-Token
    const headersExterno = construirHeadersAgente(
      'https://pos-restaurante-api.onrender.com/api/v1/ventas',
      TOKEN_DEMO,
      { 'Content-Type': 'application/json' },
      'http://127.0.0.1:9180',
    );
    expect(headersExterno['X-Agent-Token']).toBeUndefined();

    // Incluso si baseUrl fuera externo, jamás envía el token fuera de loopback
    const headersBaseExterna = construirHeadersAgente(
      'https://atacante.example:9180/print',
      TOKEN_DEMO,
      {},
      'https://atacante.example:9180',
    );
    expect(headersBaseExterna['X-Agent-Token']).toBeUndefined();
  });

  it('persiste el token junto con la configuración y mapea errores 401/403/503/429 y red sin filtrar el token', async () => {
    guardarConfigImpresoras({
      caja: { tipo: 'windows', nombre: 'POS-80 Caja' },
      cocina: null,
      abrirGavetaSoloEfectivo: true,
      token: TOKEN_DEMO,
    });
    expect(leerConfigImpresoras().token).toBe(TOKEN_DEMO);

    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    // 401 -> token inválido
    fetchSpy.mockResolvedValueOnce(
      crearRespuestaJson(401, { ok: false, message: `No autorizado ${TOKEN_DEMO}` }),
    );
    await expect(printAgentService.listarImpresoras()).rejects.toThrow(
      'Token del agente incorrecto o no configurado',
    );
    const llamada = fetchSpy.mock.calls[0];
    expect(llamada[0]).toBe('http://127.0.0.1:9180/printers');
    expect((llamada[1]?.headers as Record<string, string>)['X-Agent-Token']).toBe(TOKEN_DEMO);

    // 403 -> origen no permitido
    fetchSpy.mockResolvedValueOnce(crearRespuestaJson(403, { ok: false, message: 'Forbidden' }));
    await expect(printAgentService.listarImpresoras()).rejects.toThrow(
      'Origen no permitido por el agente',
    );

    // 503 -> cola llena
    fetchSpy.mockResolvedValueOnce(crearRespuestaJson(503, { ok: false, message: 'Busy' }));
    await expect(
      printAgentService.probarImpresora({
        etiqueta: 'CAJA',
        target: { tipo: 'windows', nombre: 'POS-80 Caja' },
        abrirGaveta: false,
      }),
    ).rejects.toThrow('Cola de impresión llena');

    // 429 -> límite de tasa
    fetchSpy.mockResolvedValueOnce(crearRespuestaJson(429, { ok: false, message: 'Rate limit' }));
    await expect(printAgentService.listarImpresoras()).rejects.toThrow(/Demasiadas solicitudes/);

    // Error de red -> el agente no responde
    fetchSpy.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(printAgentService.listarImpresoras()).rejects.toThrow('El agente no responde');

    // diagnosticarConexion distingue los 4 estados
    fetchSpy.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    expect((await printAgentService.diagnosticarConexion()).estado).toBe('apagado');

    fetchSpy.mockResolvedValueOnce(crearRespuestaJson(403, { ok: false }));
    expect((await printAgentService.diagnosticarConexion()).estado).toBe('origen_no_permitido');

    fetchSpy.mockResolvedValueOnce(
      crearRespuestaJson(200, { ok: true, tokenRequerido: true, autenticado: false }),
    );
    expect((await printAgentService.diagnosticarConexion()).estado).toBe('token_invalido');

    fetchSpy.mockResolvedValueOnce(
      crearRespuestaJson(200, { ok: true, tokenRequerido: true, autenticado: true }),
    );
    expect((await printAgentService.diagnosticarConexion()).estado).toBe('conectado');
  });

  it('ConfigImpresorasPanel enmascara el token, permite mostrarlo/borrarlo y muestra los 4 estados', async () => {
    const user = userEvent.setup();
    const onProbar = vi.fn();
    let configActual: ConfigImpresorasLocal = {
      caja: null,
      cocina: null,
      abrirGavetaSoloEfectivo: true,
      token: '',
    };

    const renderPanel = (estadoConexion: EstadoConexionAgente, cfg: ConfigImpresorasLocal) =>
      render(
        <ConfigImpresorasPanel
          agenteConectado={estadoConexion === 'conectado'}
          estadoConexion={estadoConexion}
          cargandoAgente={false}
          impresorasWindows={[]}
          config={cfg}
          onChangeConfig={(next) => {
            configActual = next;
          }}
          onRecargarAgente={onProbar}
        />,
      );

    // 1. Estado apagado y sin token -> instrucciones de npm run token
    const view = renderPanel('apagado', configActual);
    const input = screen.getByLabelText('Token del agente') as HTMLInputElement;
    expect(input.type).toBe('password');
    expect(screen.getByText(/npm run token/i)).toBeInTheDocument();
    expect(screen.getByText(/Agente apagado/i)).toBeInTheDocument();

    // Mostrar y ocultar token
    configActual = { ...configActual, token: TOKEN_DEMO };
    view.rerender(
      <ConfigImpresorasPanel
        agenteConectado={false}
        estadoConexion="token_invalido"
        cargandoAgente={false}
        impresorasWindows={[]}
        config={configActual}
        onChangeConfig={(next) => {
          configActual = next;
        }}
        onRecargarAgente={onProbar}
      />,
    );
    expect(screen.getByText(/Token inválido o faltante/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Mostrar token del agente' }));
    expect((screen.getByLabelText('Token del agente') as HTMLInputElement).type).toBe('text');

    // Borrar token
    await user.click(screen.getByRole('button', { name: 'Borrar token del agente' }));
    expect(configActual.token).toBe('');

    // Estado origen_no_permitido
    view.rerender(
      <ConfigImpresorasPanel
        agenteConectado={false}
        estadoConexion="origen_no_permitido"
        cargandoAgente={false}
        impresorasWindows={[]}
        config={configActual}
        onChangeConfig={(next) => {
          configActual = next;
        }}
        onRecargarAgente={onProbar}
      />,
    );
    expect(screen.getByRole('status')).toHaveTextContent(/Origen no permitido por el agente/i);

    // Estado conectado + botón Probar conexión
    view.rerender(
      <ConfigImpresorasPanel
        agenteConectado
        estadoConexion="conectado"
        cargandoAgente={false}
        impresorasWindows={[]}
        config={{ ...configActual, token: TOKEN_DEMO }}
        onChangeConfig={(next) => {
          configActual = next;
        }}
        onRecargarAgente={onProbar}
      />,
    );
    expect(screen.getByRole('status')).toHaveTextContent(/Conectado/i);
    await user.click(screen.getByRole('button', { name: 'Probar conexión' }));
    expect(onProbar).toHaveBeenCalledTimes(1);
  });

  it('mantiene la impresión por ventana del navegador cuando el agente está apagado o con token inválido', async () => {
    const user = userEvent.setup();
    vi.spyOn(printAgentService, 'diagnosticarConexion').mockResolvedValue({
      estado: 'token_invalido',
      mensaje: 'Token del agente incorrecto o no configurado',
      tokenRequerido: true,
    });
    const spyWindowPrint = vi.spyOn(window, 'print').mockImplementation(() => {});

    render(
      <PrintTicketsModal
        ticket={TICKET_FALLBACK}
        includeFactura
        includeComanda
        onClose={vi.fn()}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Imprimir todo (3 tickets)' }));
    expect(spyWindowPrint).toHaveBeenCalledTimes(1);
  });
});
