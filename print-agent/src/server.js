const http = require('node:http');
const {
  LIMITES_DEFAULT,
  ORIGENES_DEV,
  ORIGEN_PRODUCCION_DEFAULT,
  cargarConfiguracion,
  compararTokensSeguro,
  normalizarOrigen,
} = require('./config');
const {
  generarEscPosComandaCocina,
  generarEscPosComandaMostrador,
  generarEscPosEntrega,
  generarEscPosFacturaDoble,
  generarEscPosPaquete,
  generarEscPosPrueba,
} = require('./escpos');
const { HttpError, crearColaPorDestino, crearRateLimiter } = require('./queue');
const defaultTransports = require('./transports');

const SERVICE_NAME = 'pos-restaurante-print-agent';
const SERVICE_VERSION = '1.0.0';
const DESTINOS_VALIDOS = Object.freeze([
  'CAJA',
  'COCINA',
  'COMANDA_MOSTRADOR',
  'PAQUETE',
  'ENTREGA',
  'PRUEBA',
]);

/**
 * Comprueba coincidencia EXACTA contra la lista de orígenes permitidos.
 * - Sin expresiones regulares ni comodines de subdominios o puertos.
 * - Orígenes de desarrollo solo cuando `permitirOrigenesDev === true`.
 */
function esOrigenPermitido(origin, config = null) {
  if (typeof origin !== 'string' || !origin.trim()) return false;
  const origenLimpio = origin.trim();

  if (config && Array.isArray(config.origenesPermitidos)) {
    return config.origenesPermitidos.includes(origenLimpio);
  }

  // Fallback determinista cuando se invoca directamente en pruebas unitarias sin pasar config
  const extra = String(process.env.PRINT_AGENT_ALLOWED_ORIGINS || '')
    .split(',')
    .map(normalizarOrigen)
    .filter(Boolean);
  const base = extra.length > 0 ? extra : [ORIGEN_PRODUCCION_DEFAULT];
  const permitidos = new Set(base);
  if (String(process.env.PRINT_AGENT_ALLOW_DEV_ORIGINS || '').toLowerCase() === 'true') {
    for (const dev of ORIGENES_DEV) permitidos.add(dev);
  }
  return permitidos.has(origenLimpio);
}

/**
 * Protección anti DNS-rebinding: exige que la cabecera Host sea exactamente
 * `127.0.0.1:<puerto>` o `localhost:<puerto>`.
 */
function esHostValido(hostHeader, puertoReal) {
  if (typeof hostHeader !== 'string' || !hostHeader.trim()) return false;
  const host = hostHeader.trim().toLowerCase();
  return host === `127.0.0.1:${puertoReal}` || host === `localhost:${puertoReal}`;
}

function aplicarCabecerasCors(origin, res) {
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Agent-Token');
  // Requerido por Chrome/Brave para peticiones desde HTTPS (Vercel) hacia 127.0.0.1
  res.setHeader('Access-Control-Allow-Private-Network', 'true');
}

function responderJson(res, statusCode, payload, extraHeaders = null) {
  const body = JSON.stringify(payload);
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    ...(extraHeaders || {}),
  };
  res.writeHead(statusCode, headers);
  res.end(body);
}

function leerBodyJson(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let excedido = false;

    req.on('data', (chunk) => {
      if (excedido) return;
      total += chunk.length;
      if (total > maxBytes) {
        excedido = true;
        reject(new HttpError(413, 'El cuerpo de la solicitud excede el límite permitido.'));
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (excedido) return;
      try {
        const raw = Buffer.concat(chunks).toString('utf8').trim();
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new HttpError(400, 'JSON inválido en la solicitud de impresión.'));
      }
    });
    req.on('error', () => {
      if (!excedido) reject(new HttpError(400, 'Error leyendo la solicitud de impresión.'));
    });
  });
}

function validarEnteroEnRango(valor, { nombre, min, max, defecto }) {
  if (valor === undefined || valor === null || valor === '') return defecto;
  if (typeof valor === 'boolean' || (typeof valor !== 'number' && typeof valor !== 'string')) {
    throw new HttpError(400, `El parámetro ${nombre} debe ser un entero entre ${min} y ${max}.`);
  }
  const num = Number(valor);
  if (!Number.isInteger(num) || num < min || num > max) {
    throw new HttpError(400, `El parámetro ${nombre} debe ser un entero entre ${min} y ${max}.`);
  }
  return num;
}

function construirBufferEscPos(destino, ticket, opciones, limites) {
  if (!DESTINOS_VALIDOS.includes(destino)) {
    throw new HttpError(
      400,
      'Destino inválido. Usa CAJA, COCINA, COMANDA_MOSTRADOR, PAQUETE, ENTREGA o PRUEBA.',
    );
  }

  const columnas = validarEnteroEnRango(opciones.columnas, {
    nombre: 'columnas',
    min: limites.columnasMin,
    max: limites.columnasMax,
    defecto: limites.columnasDefault,
  });

  if (destino === 'PRUEBA') {
    return generarEscPosPrueba({
      destino: opciones.etiqueta || 'PRUEBA',
      abrirGaveta: Boolean(opciones.abrirGaveta),
      columnas,
    });
  }

  if (!ticket || typeof ticket !== 'object') {
    throw new HttpError(400, `Falta el objeto ticket para imprimir ${destino}.`);
  }

  if (destino === 'CAJA') {
    const copias = validarEnteroEnRango(opciones.copias, {
      nombre: 'copias',
      min: limites.copiasMin,
      max: limites.copiasMax,
      defecto: limites.copiasDefault,
    });
    return generarEscPosFacturaDoble(ticket, {
      copias,
      abrirGaveta: Boolean(opciones.abrirGaveta),
      columnas,
    });
  }
  if (destino === 'COCINA') {
    return generarEscPosComandaCocina(ticket, {
      esReimpresion: Boolean(opciones.esReimpresion),
      columnas,
    });
  }
  if (destino === 'COMANDA_MOSTRADOR') {
    return generarEscPosComandaMostrador(ticket, {
      esReimpresion: Boolean(opciones.esReimpresion),
      columnas,
    });
  }
  if (destino === 'PAQUETE') {
    const copiasFactura = validarEnteroEnRango(opciones.copiasFactura ?? opciones.copias, {
      nombre: 'copias',
      min: limites.copiasMin,
      max: limites.copiasMax,
      defecto: limites.copiasDefault,
    });
    return generarEscPosPaquete(ticket, {
      incluirFactura: opciones.incluirFactura !== false,
      copiasFactura,
      incluirComandaCocina: opciones.incluirComandaCocina !== false,
      incluirComandaMostrador: Boolean(opciones.incluirComandaMostrador),
      incluirEntrega: Boolean(opciones.incluirEntrega),
      abrirGaveta: Boolean(opciones.abrirGaveta),
      esReimpresion: Boolean(opciones.esReimpresion),
      columnas,
    });
  }
  return generarEscPosEntrega(ticket, { columnas });
}

function normalizarConfiguracion(configInput) {
  if (!configInput) return cargarConfiguracion();
  const limites = { ...LIMITES_DEFAULT, ...(configInput.limites || {}) };
  return {
    host: configInput.host || '127.0.0.1',
    port: configInput.port ?? 9180,
    token: String(configInput.token || ''),
    tokenRequerido: configInput.tokenRequerido !== false,
    origenesPermitidos: Array.isArray(configInput.origenesPermitidos)
      ? configInput.origenesPermitidos.map(normalizarOrigen).filter(Boolean)
      : [ORIGEN_PRODUCCION_DEFAULT],
    permitirOrigenesDev: Boolean(configInput.permitirOrigenesDev),
    destinosRedPermitidos: Array.isArray(configInput.destinosRedPermitidos)
      ? configInput.destinosRedPermitidos
      : [],
    puertosRedPermitidos:
      Array.isArray(configInput.puertosRedPermitidos) && configInput.puertosRedPermitidos.length > 0
        ? configInput.puertosRedPermitidos
        : [9100],
    limites,
  };
}

function crearServidor({ transports = defaultTransports, config = null } = {}) {
  const cfg = normalizarConfiguracion(config);
  const cola = crearColaPorDestino(cfg.limites.maxColaPorDestino);
  const rateLimiter = crearRateLimiter({
    maxPorVentana: cfg.limites.rateLimitMaxPorMinuto,
    ventanaMs: cfg.limites.rateLimitVentanaMs,
  });

  const validarDestinoRedFn = transports.validarDestinoRed || defaultTransports.validarDestinoRed;
  let cacheImpresoras = { expiraEn: 0, lista: null };

  async function obtenerImpresorasWindows(forzarRefresco = false) {
    const ahora = Date.now();
    if (!forzarRefresco && cacheImpresoras.lista && ahora < cacheImpresoras.expiraEn) {
      return cacheImpresoras.lista;
    }
    const lista = await transports.listarImpresorasWindows();
    cacheImpresoras = {
      lista: Array.isArray(lista) ? lista : [],
      expiraEn: ahora + cfg.limites.cacheImpresorasMs,
    };
    return cacheImpresoras.lista;
  }

  async function validarYResolverTarget(target) {
    if (!target || typeof target !== 'object') {
      throw new HttpError(400, 'Debes indicar la impresora de destino.');
    }

    if (target.tipo === 'windows') {
      const nombre = String(target.nombre || '').trim();
      if (!nombre || nombre.length > 200) {
        throw new HttpError(400, 'Nombre de impresora de Windows inválido.');
      }
      const instaladas = await obtenerImpresorasWindows(false);
      const existe = instaladas.some((imp) => imp && imp.nombre === nombre);
      if (!existe) {
        throw new HttpError(
          400,
          'La impresora de Windows indicada no está instalada en este equipo.',
        );
      }
      return {
        claveCola: `windows:${nombre}`,
        targetValidado: { tipo: 'windows', nombre },
      };
    }

    if (target.tipo === 'tcp') {
      try {
        const { ip, puerto } = validarDestinoRedFn(target.host, target.port ?? 9100, {
          puertosRedPermitidos: cfg.puertosRedPermitidos,
          destinosRedPermitidos: cfg.destinosRedPermitidos,
        });
        return {
          claveCola: `tcp:${ip}:${puerto}`,
          targetValidado: { tipo: 'tcp', host: ip, port: puerto },
        };
      } catch (err) {
        throw new HttpError(400, err instanceof Error ? err.message : 'Destino de red inválido.');
      }
    }

    throw new HttpError(400, 'Tipo de impresora no soportado (usa "windows" o "tcp").');
  }

  async function manejarPrint(body) {
    const destino = String(body.destino || '').toUpperCase();
    const opciones = body.opciones && typeof body.opciones === 'object' ? body.opciones : {};
    const { claveCola, targetValidado } = await validarYResolverTarget(body.target);

    let buffer;
    try {
      buffer = construirBufferEscPos(destino, body.ticket, opciones, cfg.limites);
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw new HttpError(400, err instanceof Error ? err.message : 'Datos de ticket inválidos.');
    }

    await cola.encolar(claveCola, () =>
      transports.despacharBuffer(targetValidado, buffer, {
        puertosRedPermitidos: cfg.puertosRedPermitidos,
        destinosRedPermitidos: cfg.destinosRedPermitidos,
      }),
    );

    return { ok: true, bytesEnviados: buffer.length, destino };
  }

  const server = http.createServer(async (req, res) => {
    const address = server.address();
    const puertoReal =
      address && typeof address === 'object' && Number.isInteger(address.port)
        ? address.port
        : cfg.port;

    // 1. Validación anti DNS-rebinding de la cabecera Host
    if (!esHostValido(req.headers.host, puertoReal)) {
      return responderJson(res, 403, { ok: false, message: 'Solicitud rechazada.' });
    }

    const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';

    // 2. Validación estricta de Origin cuando está presente
    if (origin) {
      if (!esOrigenPermitido(origin, cfg)) {
        return responderJson(res, 403, { ok: false, message: 'Origen no permitido.' });
      }
      aplicarCabecerasCors(origin, res);
    }

    // 3. Preflight CORS / Private Network Access (nunca exige token, pero sí Origin válido)
    if (req.method === 'OPTIONS') {
      if (!origin) {
        return responderJson(res, 403, { ok: false, message: 'Solicitud rechazada.' });
      }
      res.writeHead(204);
      res.end();
      return;
    }

    const urlPath = (req.url || '/').split('?')[0];

    try {
      // 4. Límite de tasa por origen
      rateLimiter.verificar(origin || 'sin-origen');

      // 5. Validación de token en tiempo constante
      const tokenHeader = Array.isArray(req.headers['x-agent-token'])
        ? req.headers['x-agent-token'][0]
        : req.headers['x-agent-token'];
      const autenticado =
        !cfg.tokenRequerido || compararTokensSeguro(cfg.token, String(tokenHeader || ''));

      // Peticiones SIN cabecera Origin solo pueden pasar con token válido
      if (!origin && !autenticado) {
        return responderJson(res, 401, { ok: false, message: 'No autorizado.' });
      }
      if (req.method === 'GET' && urlPath === '/health') {
        return responderJson(res, 200, {
          ok: true,
          service: SERVICE_NAME,
          version: SERVICE_VERSION,
          soportaPaquete: true,
          tokenRequerido: cfg.tokenRequerido,
          autenticado,
        });
      }

      if (!autenticado) {
        return responderJson(res, 401, { ok: false, message: 'No autorizado.' });
      }

      if (req.method === 'GET' && urlPath === '/printers') {
        const printers = await obtenerImpresorasWindows(true);
        return responderJson(res, 200, { ok: true, printers });
      }

      if (req.method === 'POST' && urlPath === '/print') {
        const body = await leerBodyJson(req, cfg.limites.maxBodyBytes);
        const result = await manejarPrint(body);
        return responderJson(res, 200, result);
      }

      return responderJson(res, 404, { ok: false, message: 'Ruta no encontrada.' });
    } catch (err) {
      if (err instanceof HttpError) {
        return responderJson(res, err.statusCode, { ok: false, message: err.message }, err.extraHeaders);
      }
      // Nunca exponer trazas, contenido de tickets ni el token en respuestas ni logs
      return responderJson(res, 500, {
        ok: false,
        message: 'Error interno al procesar la impresión.',
      });
    }
  });

  return server;
}

if (require.main === module) {
  const cfg = cargarConfiguracion();
  const server = crearServidor({ config: cfg });
  server.listen(cfg.port, cfg.host, () => {
    console.log(`[print-agent] Escuchando en http://${cfg.host}:${cfg.port}`);
    console.log(`[print-agent] Orígenes permitidos: ${cfg.origenesPermitidos.join(', ')}`);
    console.log('[print-agent] Usa "npm run token" para consultar el token de emparejamiento.');
  });
}

module.exports = { crearServidor, esOrigenPermitido };
