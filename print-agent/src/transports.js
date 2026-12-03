const { execFile } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const RAW_PRINT_SCRIPT = path.resolve(__dirname, '..', 'scripts', 'raw-print.ps1');

/**
 * Valida que la IP destino sea únicamente una IPv4 privada RFC1918 útil para impresoras locales.
 * Excluye explícitamente nombres DNS, IPv6, loopback (127.0.0.0/8), sin especificar (0.0.0.0/8),
 * link-local (169.254.0.0/16), multicast (224.0.0.0/4), reservadas/broadcast (240.0.0.0/4)
 * y direcciones obvias de red/broadcast dentro de las subredes privadas.
 */
function esIpPrivadaValida(host) {
  if (typeof host !== 'string') return false;
  const trimmed = host.trim();
  if (net.isIP(trimmed) !== 4) return false;
  const parts = trimmed.split('.').map(Number);
  if (parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;

  const [a, b, c, d] = parts;
  // Rechazar explícitamente sin especificar, loopback, link-local, multicast y reservadas/broadcast
  if (a === 0 || a === 127 || a >= 224) return false;
  if (a === 169 && b === 254) return false;

  // 10.0.0.0/8 (excluye 10.0.0.0 y 10.255.255.255)
  if (a === 10) {
    if ((b === 0 && c === 0 && d === 0) || (b === 255 && c === 255 && d === 255)) return false;
    return true;
  }
  // 172.16.0.0/12 (excluye 172.16.0.0 y 172.31.255.255)
  if (a === 172 && b >= 16 && b <= 31) {
    if ((b === 16 && c === 0 && d === 0) || (b === 31 && c === 255 && d === 255)) return false;
    return true;
  }
  // 192.168.0.0/16 (excluye .0 y .255 de red/broadcast)
  if (a === 192 && b === 168) {
    if (d === 0 || d === 255) return false;
    return true;
  }
  return false;
}

function validarPuertoTcp(port) {
  const num = Number(port ?? 9100);
  if (!Number.isInteger(num) || num < 1 || num > 65535) {
    throw new Error('El puerto TCP de la impresora debe ser un entero entre 1 y 65535.');
  }
  return num;
}

/**
 * Valida un destino TCP de red según la política del agente:
 * - Solo direcciones IPv4 privadas (rechaza DNS, IPv6, loopback, link-local, multicast, broadcast).
 * - Por defecto solo puerto 9100; otros puertos o destinos específicos únicamente si figuran
 *   explícitamente en `puertosRedPermitidos` o `destinosRedPermitidos`.
 */
function validarDestinoRed(host, port, politica = {}) {
  const ip = String(host || '').trim();
  if (!esIpPrivadaValida(ip)) {
    throw new Error(
      'Solo se permiten direcciones IPv4 privadas de red local (ej. 192.168.1.50).',
    );
  }
  const puerto = validarPuertoTcp(port);

  const puertosPermitidos = Array.isArray(politica.puertosRedPermitidos) && politica.puertosRedPermitidos.length > 0
    ? politica.puertosRedPermitidos
    : [9100];
  const destinosPermitidos = Array.isArray(politica.destinosRedPermitidos)
    ? politica.destinosRedPermitidos.map((d) => String(d || '').trim())
    : [];

  const claveExacta = `${ip}:${puerto}`;
  const permitidoPorPuerto = puertosPermitidos.includes(puerto);
  const permitidoPorDestino = destinosPermitidos.includes(claveExacta);

  if (!permitidoPorPuerto && !permitidoPorDestino) {
    throw new Error(
      `El puerto TCP ${puerto} no está permitido para impresoras de red. Usa el puerto 9100 o agrégalo en la configuración del agente.`,
    );
  }

  return { ip, puerto };
}

function ejecutarPowerShell(args, timeoutMs = 10_000) {
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', ...args],
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          const detalle = (stderr || err.message || 'Error ejecutando PowerShell').trim();
          return reject(new Error(detalle));
        }
        return resolve(stdout);
      },
    );
  });
}

/**
 * Lista las impresoras instaladas en Windows (USB, puerto local o red agregada en Windows).
 */
async function listarImpresorasWindows() {
  if (process.platform !== 'win32') {
    return [];
  }

  const comando =
    'Get-CimInstance Win32_Printer | Select-Object Name, PortName, Default, Network | ConvertTo-Json -Compress';
  const stdout = await ejecutarPowerShell(['-Command', comando], 10_000);
  const texto = String(stdout || '').trim();
  if (!texto) return [];

  const parsed = JSON.parse(texto);
  const items = Array.isArray(parsed) ? parsed : [parsed];
  return items
    .filter((p) => p && typeof p.Name === 'string' && p.Name.trim().length > 0)
    .map((p) => ({
      nombre: p.Name.trim(),
      puerto: typeof p.PortName === 'string' ? p.PortName.trim() : '',
      predeterminada: Boolean(p.Default),
      enRed: Boolean(p.Network) || /^(IP_|TCP|WSD|\\\\)/i.test(String(p.PortName || '')),
    }))
    .sort((a, b) => Number(b.predeterminada) - Number(a.predeterminada) || a.nombre.localeCompare(b.nombre));
}

/**
 * Envía un buffer ESC/POS RAW directo al spooler de Windows por nombre de impresora (winspool.Drv).
 */
async function enviarAImpresoraWindows(nombreImpresora, buffer) {
  if (process.platform !== 'win32') {
    throw new Error('La impresión directa por nombre de Windows solo está disponible en Windows.');
  }
  const nombre = String(nombreImpresora || '').trim();
  if (!nombre || nombre.length > 200) {
    throw new Error('Nombre de impresora de Windows inválido.');
  }

  const tempFile = path.join(os.tmpdir(), `pos-gt-ticket-${crypto.randomUUID()}.bin`);
  await fs.writeFile(tempFile, buffer);
  try {
    await ejecutarPowerShell(
      ['-File', RAW_PRINT_SCRIPT, '-PrinterName', nombre, '-FilePath', tempFile],
      15_000,
    );
  } finally {
    await fs.unlink(tempFile).catch(() => {});
  }
}

/**
 * Envía un buffer ESC/POS directo por TCP/IP a una impresora térmica en red local (puerto 9100).
 */
function enviarAImpresoraRed(host, port, buffer, timeoutMs = 5_000, politicaRed = {}) {
  let destino;
  try {
    destino = validarDestinoRed(host, port, politicaRed);
  } catch (err) {
    return Promise.reject(err);
  }
  const { ip, puerto } = destino;

  return new Promise((resolve, reject) => {
    let terminado = false;
    const finalizar = (err) => {
      if (terminado) return;
      terminado = true;
      socket.destroy();
      if (err) reject(err);
      else resolve();
    };

    const socket = net.createConnection({ host: ip, port: puerto });
    socket.setTimeout(timeoutMs);

    socket.on('connect', () => {
      socket.write(buffer, (writeErr) => {
        if (writeErr) return finalizar(writeErr);
        socket.end();
      });
    });

    socket.on('close', (hadError) => {
      if (!hadError) finalizar();
    });
    socket.on('timeout', () => {
      finalizar(new Error(`Tiempo agotado conectando a la impresora de red ${ip}:${puerto}.`));
    });
    socket.on('error', (err) => {
      finalizar(new Error(`No se pudo conectar a ${ip}:${puerto}: ${err.message}`));
    });
  });
}

async function despacharBuffer(target, buffer, politicaRed = {}) {
  if (!target || typeof target !== 'object') {
    throw new Error('Debes indicar la impresora de destino.');
  }
  if (target.tipo === 'windows') {
    await enviarAImpresoraWindows(target.nombre, buffer);
    return;
  }
  if (target.tipo === 'tcp') {
    await enviarAImpresoraRed(target.host, target.port ?? 9100, buffer, 5_000, politicaRed);
    return;
  }
  throw new Error('Tipo de impresora no soportado (usa "windows" o "tcp").');
}

module.exports = {
  esIpPrivadaValida,
  validarPuertoTcp,
  validarDestinoRed,
  listarImpresorasWindows,
  enviarAImpresoraWindows,
  enviarAImpresoraRed,
  despacharBuffer,
};
