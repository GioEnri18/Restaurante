const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ORIGEN_PRODUCCION_DEFAULT = 'https://pos-restaurante-gt.vercel.app';
const ORIGENES_DEV = Object.freeze([
  'http://localhost:5173',
  'http://127.0.0.1:5173',
]);

const LIMITES_DEFAULT = Object.freeze({
  maxBodyBytes: 256 * 1024,
  copiasMin: 1,
  copiasMax: 5,
  copiasDefault: 2,
  columnasMin: 32,
  columnasMax: 64,
  columnasDefault: 48,
  maxColaPorDestino: 20,
  rateLimitMaxPorMinuto: 60,
  rateLimitVentanaMs: 60_000,
  cacheImpresorasMs: 30_000,
});

function resolverRutaConfig(envObj = process.env) {
  const custom = String(envObj.PRINT_AGENT_CONFIG_PATH || '').trim();
  if (custom) return path.resolve(custom);

  if (process.platform === 'win32') {
    const appData = envObj.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appData, 'POS-Print-Agent', 'config.json');
  }
  const xdg = envObj.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(xdg, 'pos-print-agent', 'config.json');
}

function normalizarOrigen(valor) {
  return String(valor || '').trim().replace(/\/+$/, '');
}

function parsearListaTexto(valor) {
  if (Array.isArray(valor)) {
    return valor.map((v) => String(v || '').trim()).filter(Boolean);
  }
  if (typeof valor !== 'string') return [];
  return valor
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
}

function parsearPuertos(valor, fallback = [9100]) {
  const raw = Array.isArray(valor) ? valor : parsearListaTexto(valor);
  const puertos = raw
    .map((p) => Number(p))
    .filter((n) => Number.isInteger(n) && n >= 1 && n <= 65535);
  return puertos.length > 0 ? Array.from(new Set(puertos)) : [...fallback];
}

function generarTokenAleatorio() {
  return crypto.randomBytes(32).toString('hex');
}

function leerArchivoConfig(configPath) {
  try {
    if (!fs.existsSync(configPath)) return {};
    const raw = fs.readFileSync(configPath, 'utf8').trim();
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch (err) {
    throw new Error(`No se pudo leer la configuración del agente en ${configPath}: ${err.message}`);
  }
}

function guardarArchivoConfig(configPath, data) {
  const dir = path.dirname(configPath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const contenido = `${JSON.stringify(data, null, 2)}\n`;
  fs.writeFileSync(configPath, contenido, { encoding: 'utf8', mode: 0o600 });
  // Reforzar permisos restrictivos en sistemas POSIX cuando el archivo ya existía
  if (process.platform !== 'win32') {
    try {
      fs.chmodSync(dir, 0o700);
      fs.chmodSync(configPath, 0o600);
    } catch {
      // Ignorar si el sistema de archivos no soporta chmod
    }
  }
}

function resolverOrigenes(envObj, fileCfg, permitirOrigenesDev) {
  const envOrigins = parsearListaTexto(envObj.PRINT_AGENT_ALLOWED_ORIGINS).map(normalizarOrigen);
  const fileOrigins = parsearListaTexto(fileCfg.origenesPermitidos).map(normalizarOrigen);
  const base =
    envOrigins.length > 0
      ? envOrigins
      : fileOrigins.length > 0
        ? fileOrigins
        : [ORIGEN_PRODUCCION_DEFAULT];

  const conjunto = new Set(base.filter(Boolean));
  if (permitirOrigenesDev) {
    for (const devOrigin of ORIGENES_DEV) conjunto.add(devOrigin);
  }
  return Array.from(conjunto);
}

/**
 * Carga la configuración del agente con prioridad:
 * variables de entorno > archivo config.json del usuario > valores por defecto seguros.
 * Genera y persiste un token aleatorio de 256 bits si no existe ninguno.
 */
function cargarConfiguracion({ envObj = process.env, persistirToken = true, logger = console } = {}) {
  const configPath = resolverRutaConfig(envObj);
  const fileCfg = leerArchivoConfig(configPath);

  const portNum = Number(envObj.PRINT_AGENT_PORT ?? fileCfg.port ?? 9180);
  const port = Number.isInteger(portNum) && portNum >= 0 && portNum <= 65535 ? portNum : 9180;

  const permitirOrigenesDev =
    String(envObj.PRINT_AGENT_ALLOW_DEV_ORIGINS || '').toLowerCase() === 'true';
  if (permitirOrigenesDev && logger && typeof logger.warn === 'function') {
    logger.warn(
      '[print-agent] ADVERTENCIA: PRINT_AGENT_ALLOW_DEV_ORIGINS=true habilita orígenes locales de desarrollo (localhost:5173). No usar en producción.',
    );
  }

  const desactivarAuth = String(envObj.PRINT_AGENT_DISABLE_AUTH || '').toLowerCase() === 'true';
  const tokenRequerido = !desactivarAuth;
  if (!tokenRequerido && logger && typeof logger.warn === 'function') {
    logger.warn(
      '[print-agent] ADVERTENCIA CRÍTICA: PRINT_AGENT_DISABLE_AUTH=true desactiva la validación de token. No usar en producción.',
    );
  }

  let token = String(envObj.PRINT_AGENT_TOKEN || '').trim() || String(fileCfg.token || '').trim();
  if (!token) {
    token = generarTokenAleatorio();
    if (persistirToken) {
      guardarArchivoConfig(configPath, { ...fileCfg, token });
    }
  }

  const origenesPermitidos = resolverOrigenes(envObj, fileCfg, permitirOrigenesDev);

  const envTcpTargets = parsearListaTexto(envObj.PRINT_AGENT_ALLOWED_TCP_TARGETS);
  const fileTcpTargets = parsearListaTexto(fileCfg.destinosRedPermitidos);
  const destinosRedPermitidos = envTcpTargets.length > 0 ? envTcpTargets : fileTcpTargets;

  const puertosRedPermitidos = parsearPuertos(
    envObj.PRINT_AGENT_ALLOWED_TCP_PORTS ?? fileCfg.puertosRedPermitidos,
    [9100],
  );

  const limitesArchivo =
    fileCfg.limites && typeof fileCfg.limites === 'object' ? fileCfg.limites : {};

  return {
    configPath,
    host: '127.0.0.1',
    port,
    token,
    tokenRequerido,
    origenesPermitidos,
    permitirOrigenesDev,
    destinosRedPermitidos,
    puertosRedPermitidos,
    limites: {
      ...LIMITES_DEFAULT,
      ...limitesArchivo,
    },
  };
}

/**
 * Genera un token nuevo de 256 bits, lo guarda en config.json e invalida el anterior.
 */
function rotarToken({ envObj = process.env } = {}) {
  const configPath = resolverRutaConfig(envObj);
  const fileCfg = leerArchivoConfig(configPath);
  const nuevoToken = generarTokenAleatorio();
  guardarArchivoConfig(configPath, { ...fileCfg, token: nuevoToken });
  return { configPath, token: nuevoToken };
}

/**
 * Compara dos tokens en tiempo constante usando `crypto.timingSafeEqual`
 * sin filtrar diferencias de longitud.
 */
function compararTokensSeguro(esperado, recibido) {
  if (typeof esperado !== 'string' || typeof recibido !== 'string') return false;
  if (!esperado || !recibido) return false;
  const bufEsperado = Buffer.from(esperado, 'utf8');
  const bufRecibido = Buffer.from(recibido, 'utf8');
  if (bufEsperado.length !== bufRecibido.length) {
    // Operación dummy de igual longitud para mantener tiempo constante
    crypto.timingSafeEqual(bufEsperado, bufEsperado);
    return false;
  }
  return crypto.timingSafeEqual(bufEsperado, bufRecibido);
}

module.exports = {
  LIMITES_DEFAULT,
  ORIGEN_PRODUCCION_DEFAULT,
  ORIGENES_DEV,
  cargarConfiguracion,
  compararTokensSeguro,
  generarTokenAleatorio,
  guardarArchivoConfig,
  leerArchivoConfig,
  normalizarOrigen,
  resolverRutaConfig,
  rotarToken,
};
