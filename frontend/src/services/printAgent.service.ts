import type { TicketImprimibleModel } from '../models';

export interface ImpresoraWindowsInfo {
  nombre: string;
  puerto: string;
  predeterminada: boolean;
  enRed: boolean;
}
export type DestinoImpresoraConfig =
  | { tipo: 'windows'; nombre: string }
  | { tipo: 'tcp'; host: string; port: number };
export interface ConfigImpresorasLocal {
  caja: DestinoImpresoraConfig | null;
  cocina: DestinoImpresoraConfig | null;
  /** true = abre caja registradora solo en EFECTIVO; false = abre en toda venta */
  abrirGavetaSoloEfectivo: boolean;
  /** Token de emparejamiento (256 bits) obtenido con `npm run token` en print-agent */
  token: string;
}
export type EstadoConexionAgente =
  | 'apagado'
  | 'origen_no_permitido'
  | 'token_invalido'
  | 'conectado';

export interface DiagnosticoAgente {
  estado: EstadoConexionAgente;
  mensaje: string;
  tokenRequerido: boolean;
  soportaPaquete?: boolean;
}

const STORAGE_KEY = 'pos_gt_impresoras_v1';
const DEFAULT_AGENT_URL = 'http://127.0.0.1:9180';

const DEFAULT_CONFIG: ConfigImpresorasLocal = {
  caja: null,
  cocina: null,
  abrirGavetaSoloEfectivo: true,
  token: '',
};

/**
 * Valida que una URL apunte estrictamente a loopback local (127.0.0.1, localhost o [::1]).
 */
export function esUrlLoopbackAgente(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
  } catch {
    return false;
  }
}

export function resolverUrlAgente(rawOverride?: string): string {
  const candidata = (
    rawOverride ??
    import.meta.env.VITE_PRINT_AGENT_URL?.trim() ??
    DEFAULT_AGENT_URL
  ).replace(/\/+$/, '');

  if (!candidata) return DEFAULT_AGENT_URL;
  if (!esUrlLoopbackAgente(candidata)) {
    console.warn(
      '[POS] VITE_PRINT_AGENT_URL no apunta a una dirección loopback local (127.0.0.1/localhost). Por seguridad no se enviará X-Agent-Token a hosts externos.',
    );
  }
  return candidata;
}

const AGENT_BASE_URL = resolverUrlAgente();

/**
 * Construye cabeceras HTTP adjuntando `X-Agent-Token` EXCLUSIVAMENTE cuando la URL destino
 * pertenece al agente configurado y es una dirección loopback válida.
 */
export function construirHeadersAgente(
  urlDestino: string,
  token: string,
  extra: Record<string, string> = {},
  baseUrl: string = AGENT_BASE_URL,
): Record<string, string> {
  const headers: Record<string, string> = { ...extra };
  const tokenLimpio = token.trim();
  if (!tokenLimpio) return headers;

  try {
    const destino = new URL(urlDestino);
    const agente = new URL(baseUrl);
    const mismoOrigen = destino.origin === agente.origin;
    if (mismoOrigen && esUrlLoopbackAgente(destino.origin)) {
      headers['X-Agent-Token'] = tokenLimpio;
    }
  } catch {
    // URL inválida: nunca adjuntar el token
  }
  return headers;
}

function normalizarDestino(raw: unknown): DestinoImpresoraConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (obj.tipo === 'windows' && typeof obj.nombre === 'string' && obj.nombre.trim()) {
    return { tipo: 'windows', nombre: obj.nombre.trim() };
  }
  if (obj.tipo === 'tcp' && typeof obj.host === 'string' && obj.host.trim()) {
    const portNum = Number(obj.port ?? 9100);
    return {
      tipo: 'tcp',
      host: obj.host.trim(),
      port: Number.isInteger(portNum) && portNum >= 1 && portNum <= 65535 ? portNum : 9100,
    };
  }
  return null;
}

export function leerConfigImpresoras(): ConfigImpresorasLocal {
  if (typeof window === 'undefined' || !window.localStorage) return { ...DEFAULT_CONFIG };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CONFIG };
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return {
      caja: normalizarDestino(parsed.caja),
      cocina: normalizarDestino(parsed.cocina),
      abrirGavetaSoloEfectivo:
        typeof parsed.abrirGavetaSoloEfectivo === 'boolean'
          ? parsed.abrirGavetaSoloEfectivo
          : true,
      token: typeof parsed.token === 'string' ? parsed.token.trim() : '',
    };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

export function guardarConfigImpresoras(config: ConfigImpresorasLocal): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        ...config,
        token: config.token.trim(),
      }),
    );
  } catch {
    // Ignorar error de cuota de almacenamiento local
  }
}

export function describirDestinoImpresora(target: DestinoImpresoraConfig | null): string {
  if (!target) return 'Sin asignar (usa ventana del navegador)';
  if (target.tipo === 'windows') return target.nombre;
  return `Red ${target.host}:${target.port}`;
}

export function mapearErrorRespuestaAgente(
  status: number,
  mensajeServidor?: string,
  tokenActual?: string,
): string {
  if (status === 401) return 'Token del agente incorrecto o no configurado';
  if (status === 403) return 'Origen no permitido por el agente';
  if (status === 503) return 'Cola de impresión llena';
  if (status === 429) {
    return 'Demasiadas solicitudes al agente. Espera unos segundos e intenta de nuevo.';
  }
  const limpio = typeof mensajeServidor === 'string' ? mensajeServidor.trim() : '';
  if (limpio && (!tokenActual || !limpio.includes(tokenActual))) {
    return limpio;
  }
  return 'La ticketera devolvió un error al imprimir.';
}

async function fetchConTimeout(
  url: string,
  options: RequestInit = {},
  timeoutMs = 1500,
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
  }
}

function obtenerTokenEfectivo(tokenOverride?: string): string {
  if (typeof tokenOverride === 'string') return tokenOverride.trim();
  return leerConfigImpresoras().token;
}

async function enviarPeticionAgente<T>(
  ruta: string,
  options: { method: 'GET' | 'POST'; body?: unknown; timeoutMs: number; token?: string },
): Promise<T> {
  const url = `${AGENT_BASE_URL}${ruta}`;
  const token = obtenerTokenEfectivo(options.token);
  const extraHeaders: Record<string, string> =
    options.body !== undefined ? { 'Content-Type': 'application/json' } : {};
  const headers = construirHeadersAgente(url, token, extraHeaders);

  let res: Response;
  try {
    res = await fetchConTimeout(
      url,
      {
        method: options.method,
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      },
      options.timeoutMs,
    );
  } catch {
    throw new Error('El agente no responde');
  }

  const data = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string } & T;
  if (!res.ok || data.ok === false) {
    throw new Error(mapearErrorRespuestaAgente(res.status, data.message, token));
  }
  return data;
}

export const printAgentService = {
  async diagnosticarConexion(tokenOverride?: string): Promise<DiagnosticoAgente> {
    const url = `${AGENT_BASE_URL}/health`;
    const token = obtenerTokenEfectivo(tokenOverride);
    const headers = construirHeadersAgente(url, token);

    let res: Response;
    try {
      res = await fetchConTimeout(url, { method: 'GET', headers }, 1500);
    } catch {
      return {
        estado: 'apagado',
        mensaje: 'El agente no responde',
        tokenRequerido: true,
      };
    }

    if (res.status === 403) {
      return {
        estado: 'origen_no_permitido',
        mensaje: 'Origen no permitido por el agente',
        tokenRequerido: true,
      };
    }

    if (res.status === 401) {
      return {
        estado: 'token_invalido',
        mensaje: 'Token del agente incorrecto o no configurado',
        tokenRequerido: true,
      };
    }

    if (!res.ok) {
      return {
        estado: 'apagado',
        mensaje: 'El agente no responde',
        tokenRequerido: true,
      };
    }

    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      tokenRequerido?: boolean;
      autenticado?: boolean;
      soportaPaquete?: boolean;
    };
    if (!data.ok) {
      return {
        estado: 'apagado',
        mensaje: 'El agente no responde',
        tokenRequerido: true,
      };
    }

    const tokenRequerido = data.tokenRequerido !== false;
    if (tokenRequerido && data.autenticado === false) {
      return {
        estado: 'token_invalido',
        mensaje: 'Token del agente incorrecto o no configurado',
        tokenRequerido,
      };
    }

    return {
      estado: 'conectado',
      mensaje: 'Agente local conectado y autenticado',
      tokenRequerido,
      soportaPaquete: data.soportaPaquete === true,
    };
  },

  async verificarEstado(tokenOverride?: string): Promise<boolean> {
    const diag = await this.diagnosticarConexion(tokenOverride);
    return diag.estado === 'conectado';
  },

  async listarImpresoras(tokenOverride?: string): Promise<ImpresoraWindowsInfo[]> {
    const data = await enviarPeticionAgente<{ printers?: ImpresoraWindowsInfo[] }>('/printers', {
      method: 'GET',
      timeoutMs: 5000,
      token: tokenOverride,
    });
    return Array.isArray(data.printers) ? data.printers : [];
  },

  async imprimirTicket(params: {
    destino: 'CAJA' | 'COCINA' | 'COMANDA_MOSTRADOR' | 'PAQUETE' | 'ENTREGA';
    target: DestinoImpresoraConfig;
    ticket: TicketImprimibleModel;
    opciones?: {
      copias?: number;
      copiasFactura?: number;
      columnas?: number;
      abrirGaveta?: boolean;
      esReimpresion?: boolean;
      incluirFactura?: boolean;
      incluirComandaCocina?: boolean;
      incluirComandaMostrador?: boolean;
      incluirEntrega?: boolean;
    };
  }): Promise<void> {
    await enviarPeticionAgente('/print', {
      method: 'POST',
      body: params,
      timeoutMs: 12_000,
    });
  },

  async probarImpresora(params: {
    etiqueta: 'CAJA' | 'COCINA';
    target: DestinoImpresoraConfig;
    abrirGaveta: boolean;
  }): Promise<void> {
    await enviarPeticionAgente('/print', {
      method: 'POST',
      body: {
        destino: 'PRUEBA',
        target: params.target,
        opciones: {
          etiqueta: params.etiqueta,
          abrirGaveta: params.abrirGaveta,
        },
      },
      timeoutMs: 12_000,
    });
  },
};
