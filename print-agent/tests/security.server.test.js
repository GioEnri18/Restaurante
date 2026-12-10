const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { afterEach, describe, it } = require('node:test');

const { cargarConfiguracion, rotarToken } = require('../src/config');
const { crearServidor } = require('../src/server');
const { validarDestinoRed } = require('../src/transports');

const ORIGEN_PROD = 'https://pos-restaurante-gt.vercel.app';
const TOKEN_PRUEBA = 'a'.repeat(64);

const TICKET_MINIMO = {
  sucursal: {
    nombre: 'La Parrilla Chapina',
    nit: '10482931-4',
    direccion: 'Zona 10, Guatemala',
    telefono: '+502 2367-8900',
  },
  factura: {
    numeroCompleto: 'A-000100',
    clienteNombre: 'Consumidor Final',
    clienteNit: 'CF',
    subtotalSinIva: 89.29,
    ivaMonto: 10.71,
    total: 100,
    estado: 'EMITIDA',
    reimpresionesCount: 0,
    createdAt: '2026-12-01T15:00:00.000Z',
  },
  venta: {
    tipoServicio: 'MOSTRADOR',
    metodoPago: 'EFECTIVO',
    montoRecibido: 100,
    cambio: 0,
    cajeroNombre: 'Caja 1',
    detalles: [
      { id: 1, nombrePlatillo: 'Hamburguesa clásica', cantidad: 1, subtotal: 100, notas: '' },
    ],
  },
  comanda: {
    numeroComanda: 'CMD-00100',
    tipoServicio: 'MOSTRADOR',
    createdAt: '2026-12-01T15:00:00.000Z',
  },
};

function crearTransportsSimulados(overrides = {}) {
  const envios = [];
  return {
    envios,
    listarImpresorasWindows: async () => [
      { nombre: 'POS-80 Caja', puerto: 'USB001', predeterminada: true, enRed: false },
    ],
    validarDestinoRed,
    despacharBuffer: async (target, buffer) => {
      envios.push({ target, bytes: buffer.length });
    },
    ...overrides,
  };
}

async function iniciarServidorPrueba({ configOverrides = {}, transportsOverrides = {} } = {}) {
  const transports = crearTransportsSimulados(transportsOverrides);
  const config = {
    host: '127.0.0.1',
    port: 0,
    token: TOKEN_PRUEBA,
    tokenRequerido: true,
    origenesPermitidos: [ORIGEN_PROD],
    permitirOrigenesDev: false,
    destinosRedPermitidos: [],
    puertosRedPermitidos: [9100],
    ...configOverrides,
  };
  const server = crearServidor({ transports, config });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return { server, port, transports, config };
}

function peticionHttp({ port, method = 'GET', pathName = '/health', headers = {}, body = null }) {
  return new Promise((resolve, reject) => {
    const rawBody =
      body === null
        ? null
        : typeof body === 'string' || Buffer.isBuffer(body)
          ? body
          : JSON.stringify(body);

    const finalHeaders = {
      Host: `127.0.0.1:${port}`,
      ...headers,
    };
    if (rawBody !== null && !finalHeaders['Content-Length']) {
      finalHeaders['Content-Length'] = Buffer.byteLength(rawBody);
    }
    if (rawBody !== null && !finalHeaders['Content-Type']) {
      finalHeaders['Content-Type'] = 'application/json';
    }

    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: pathName,
        method,
        headers: finalHeaders,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = text ? JSON.parse(text) : null;
          } catch {
            json = null;
          }
          resolve({ status: res.statusCode, headers: res.headers, text, json });
        });
      },
    );
    req.on('error', reject);
    if (rawBody !== null) req.write(rawBody);
    req.end();
  });
}

describe('print-agent seguridad, autenticación, destinos y colas', () => {
  const servidoresAbiertos = [];

  afterEach(async () => {
    while (servidoresAbiertos.length > 0) {
      const s = servidoresAbiertos.pop();
      await new Promise((resolve) => s.close(resolve));
    }
  });

  async function levantar(opts) {
    const ctx = await iniciarServidorPrueba(opts);
    servidoresAbiertos.push(ctx.server);
    return ctx;
  }

  it('genera, persiste y rota el token en archivo temporal de configuración', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-agent-cfg-'));
    const cfgPath = path.join(tmpDir, 'config.json');
    try {
      const advertencias = [];
      const logger = { warn: (m) => advertencias.push(m) };

      const cfg1 = cargarConfiguracion({
        envObj: { PRINT_AGENT_CONFIG_PATH: cfgPath },
        logger,
      });
      assert.match(cfg1.token, /^[0-9a-f]{64}$/);
      assert.equal(cfg1.tokenRequerido, true);
      assert.deepEqual(cfg1.origenesPermitidos, [ORIGEN_PROD]);
      assert.equal(advertencias.length, 0);

      // Segunda carga lee el mismo token persistido
      const cfg2 = cargarConfiguracion({
        envObj: { PRINT_AGENT_CONFIG_PATH: cfgPath },
        logger,
      });
      assert.equal(cfg2.token, cfg1.token);

      // Rotación genera un token distinto e invalida el anterior
      const rotado = rotarToken({ envObj: { PRINT_AGENT_CONFIG_PATH: cfgPath } });
      assert.match(rotado.token, /^[0-9a-f]{64}$/);
      assert.notEqual(rotado.token, cfg1.token);

      const cfg3 = cargarConfiguracion({
        envObj: { PRINT_AGENT_CONFIG_PATH: cfgPath },
        logger,
      });
      assert.equal(cfg3.token, rotado.token);

      // Modo dev orígenes emite advertencia y agrega localhost:5173
      const cfgDev = cargarConfiguracion({
        envObj: {
          PRINT_AGENT_CONFIG_PATH: cfgPath,
          PRINT_AGENT_ALLOW_DEV_ORIGINS: 'true',
        },
        logger,
      });
      assert.equal(cfgDev.origenesPermitidos.includes('http://localhost:5173'), true);
      assert.equal(cfgDev.origenesPermitidos.includes('http://127.0.0.1:5173'), true);
      assert.equal(advertencias.length, 1);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('permite origen exacto, preflight PNA y rechaza subdominios maliciosos o localhost en producción', async () => {
    const { port } = await levantar();

    const preflight = await peticionHttp({
      port,
      method: 'OPTIONS',
      pathName: '/print',
      headers: { Origin: ORIGEN_PROD },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers['access-control-allow-origin'], ORIGEN_PROD);
    assert.equal(preflight.headers['access-control-allow-private-network'], 'true');
    assert.equal(preflight.headers.vary, 'Origin');
    assert.match(preflight.headers['access-control-allow-headers'], /X-Agent-Token/);

    const maliciosos = [
      'https://pos-restaurante-gt-evil.vercel.app',
      'https://pos-restaurante-gt.vercel.app.evil.com',
      'http://localhost:3000',
      'http://localhost:5173',
    ];
    for (const origin of maliciosos) {
      const res = await peticionHttp({
        port,
        method: 'GET',
        pathName: '/health',
        headers: { Origin: origin, 'X-Agent-Token': TOKEN_PRUEBA },
      });
      assert.equal(res.status, 403, `Debe rechazar origen ${origin}`);
      assert.equal(res.headers['access-control-allow-origin'], undefined);
      assert.equal(res.text.includes(TOKEN_PRUEBA), false);
    }
  });

  it('permite orígenes dev únicamente cuando se habilitan explícitamente', async () => {
    const { port } = await levantar({
      configOverrides: {
        origenesPermitidos: [ORIGEN_PROD, 'http://localhost:5173', 'http://127.0.0.1:5173'],
        permitirOrigenesDev: true,
      },
    });

    const okDev = await peticionHttp({
      port,
      method: 'GET',
      pathName: '/health',
      headers: { Origin: 'http://localhost:5173', 'X-Agent-Token': TOKEN_PRUEBA },
    });
    assert.equal(okDev.status, 200);
    assert.equal(okDev.json.autenticado, true);

    const otroPuerto = await peticionHttp({
      port,
      method: 'GET',
      pathName: '/health',
      headers: { Origin: 'http://localhost:3000', 'X-Agent-Token': TOKEN_PRUEBA },
    });
    assert.equal(otroPuerto.status, 403);
  });

  it('valida token con respuesta uniforme 401 y expone /health sin platform', async () => {
    const { port } = await levantar();

    // /health con origen válido y sin token: 200 indicando autenticado=false y sin platform
    const healthSinToken = await peticionHttp({
      port,
      pathName: '/health',
      headers: { Origin: ORIGEN_PROD },
    });
    assert.equal(healthSinToken.status, 200);
    assert.deepEqual(healthSinToken.json, {
      ok: true,
      service: 'pos-restaurante-print-agent',
      version: '1.0.0',
      soportaPaquete: true,
      tokenRequerido: true,
      autenticado: false,
    });
    assert.equal('platform' in healthSinToken.json, false);

    // /health con token válido
    const healthConToken = await peticionHttp({
      port,
      pathName: '/health',
      headers: { Origin: ORIGEN_PROD, 'X-Agent-Token': TOKEN_PRUEBA },
    });
    assert.equal(healthConToken.status, 200);
    assert.equal(healthConToken.json.autenticado, true);

    // /printers y /print sin token y con token incorrecto -> misma respuesta 401
    const sinToken = await peticionHttp({
      port,
      pathName: '/printers',
      headers: { Origin: ORIGEN_PROD },
    });
    const tokenMalo = await peticionHttp({
      port,
      pathName: '/printers',
      headers: { Origin: ORIGEN_PROD, 'X-Agent-Token': 'incorrecto' },
    });
    assert.equal(sinToken.status, 401);
    assert.equal(tokenMalo.status, 401);
    assert.deepEqual(sinToken.json, tokenMalo.json);

    // Petición SIN Origin: rechaza sin token (401) y permite con token válido (200)
    const sinOriginSinToken = await peticionHttp({ port, pathName: '/health' });
    assert.equal(sinOriginSinToken.status, 401);

    const sinOriginConToken = await peticionHttp({
      port,
      pathName: '/printers',
      headers: { 'X-Agent-Token': TOKEN_PRUEBA },
    });
    assert.equal(sinOriginConToken.status, 200);
    assert.equal(sinOriginConToken.json.printers.length, 1);
  });

  it('bloquea ataques DNS-rebinding rechazando cabeceras Host inválidas con 403', async () => {
    const { port } = await levantar();

    const hostMalo = await peticionHttp({
      port,
      pathName: '/health',
      headers: {
        Host: `evil.example:${port}`,
        Origin: ORIGEN_PROD,
        'X-Agent-Token': TOKEN_PRUEBA,
      },
    });
    assert.equal(hostMalo.status, 403);

    const hostLocalhost = await peticionHttp({
      port,
      pathName: '/health',
      headers: {
        Host: `localhost:${port}`,
        Origin: ORIGEN_PROD,
        'X-Agent-Token': TOKEN_PRUEBA,
      },
    });
    assert.equal(hostLocalhost.status, 200);
  });

  it('rechaza cuerpos > 256 KB, parámetros fuera de rango y enumera todos los destinos válidos', async () => {
    const { port } = await levantar();
    const headersAuth = { Origin: ORIGEN_PROD, 'X-Agent-Token': TOKEN_PRUEBA };

    // Cuerpo > 256 KB
    const grande = JSON.stringify({
      destino: 'PRUEBA',
      target: { tipo: 'windows', nombre: 'POS-80 Caja' },
      relleno: 'x'.repeat(270 * 1024),
    });
    const resGrande = await peticionHttp({
      port,
      method: 'POST',
      pathName: '/print',
      headers: headersAuth,
      body: grande,
    });
    assert.equal(resGrande.status, 413);

    // copias fuera de rango
    for (const copias of [0, 6, 2.5, -1]) {
      const resCopias = await peticionHttp({
        port,
        method: 'POST',
        pathName: '/print',
        headers: headersAuth,
        body: {
          destino: 'CAJA',
          target: { tipo: 'windows', nombre: 'POS-80 Caja' },
          ticket: TICKET_MINIMO,
          opciones: { copias },
        },
      });
      assert.equal(resCopias.status, 400, `copias=${copias} debe rechazarse`);
    }

    // columnas fuera de rango
    const resCols = await peticionHttp({
      port,
      method: 'POST',
      pathName: '/print',
      headers: headersAuth,
      body: {
        destino: 'PRUEBA',
        target: { tipo: 'windows', nombre: 'POS-80 Caja' },
        opciones: { columnas: 120 },
      },
    });
    assert.equal(resCols.status, 400);

    // destino inválido lista todos los destinos
    const resDest = await peticionHttp({
      port,
      method: 'POST',
      pathName: '/print',
      headers: headersAuth,
      body: {
        destino: 'DESCONOCIDO',
        target: { tipo: 'windows', nombre: 'POS-80 Caja' },
        ticket: TICKET_MINIMO,
      },
    });
    assert.equal(resDest.status, 400);
    for (const d of ['CAJA', 'COCINA', 'COMANDA_MOSTRADOR', 'PAQUETE', 'ENTREGA', 'PRUEBA']) {
      assert.equal(resDest.json.message.includes(d), true, `Falta destino ${d} en mensaje de error`);
    }
  });

  it('valida impresoras Windows instaladas y política estricta de red (IP privada + puerto 9100 o lista explícita)', async () => {
    const { port, transports } = await levantar({
      configOverrides: {
        destinosRedPermitidos: ['192.168.1.90:9101'],
      },
    });
    const headersAuth = { Origin: ORIGEN_PROD, 'X-Agent-Token': TOKEN_PRUEBA };

    // Impresora Windows NO instalada -> 400
    const winInvalida = await peticionHttp({
      port,
      method: 'POST',
      pathName: '/print',
      headers: headersAuth,
      body: {
        destino: 'PRUEBA',
        target: { tipo: 'windows', nombre: 'Impresora Falsa' },
      },
    });
    assert.equal(winInvalida.status, 400);

    // Impresora Windows instalada -> 200
    const winOk = await peticionHttp({
      port,
      method: 'POST',
      pathName: '/print',
      headers: headersAuth,
      body: {
        destino: 'PRUEBA',
        target: { tipo: 'windows', nombre: 'POS-80 Caja' },
      },
    });
    assert.equal(winOk.status, 200);

    // Destinos TCP rechazados: IP pública, loopback, link-local, DNS, puerto no permitido
    const tcpRechazados = [
      { tipo: 'tcp', host: '8.8.8.8', port: 9100 },
      { tipo: 'tcp', host: '127.0.0.1', port: 9100 },
      { tipo: 'tcp', host: '169.254.169.254', port: 9100 },
      { tipo: 'tcp', host: 'impresora.local', port: 9100 },
      { tipo: 'tcp', host: '192.168.1.50', port: 9101 },
    ];
    for (const target of tcpRechazados) {
      const res = await peticionHttp({
        port,
        method: 'POST',
        pathName: '/print',
        headers: headersAuth,
        body: { destino: 'PRUEBA', target },
      });
      assert.equal(res.status, 400, `Destino ${target.host}:${target.port} debe rechazarse`);
    }

    // TCP IP privada puerto 9100 -> 200
    const tcpDefaultOk = await peticionHttp({
      port,
      method: 'POST',
      pathName: '/print',
      headers: headersAuth,
      body: { destino: 'PRUEBA', target: { tipo: 'tcp', host: '192.168.1.50', port: 9100 } },
    });
    assert.equal(tcpDefaultOk.status, 200);

    // TCP en lista explícita (puerto 9101) -> 200
    const tcpExplicitoOk = await peticionHttp({
      port,
      method: 'POST',
      pathName: '/print',
      headers: headersAuth,
      body: { destino: 'PRUEBA', target: { tipo: 'tcp', host: '192.168.1.90', port: 9101 } },
    });
    assert.equal(tcpExplicitoOk.status, 200);
    assert.equal(transports.envios.length, 3);
  });

  it('serializa trabajos al mismo destino sin solapamiento y responde 503 si la cola se llena', async () => {
    let enCurso = 0;
    let maxConcurrentes = 0;
    const paquetes = [];
    let soltarPrimero;
    const primeroBloqueado = new Promise((resolve) => {
      soltarPrimero = resolve;
    });

    const { port } = await levantar({
      configOverrides: {
        limites: { maxColaPorDestino: 2 },
      },
      transportsOverrides: {
        despacharBuffer: async (_destino, buffer) => {
          enCurso += 1;
          maxConcurrentes = Math.max(maxConcurrentes, enCurso);
          paquetes.push(buffer.toString('latin1'));
          await primeroBloqueado;
          enCurso -= 1;
        },
      },
    });

    const headersAuth = { Origin: ORIGEN_PROD, 'X-Agent-Token': TOKEN_PRUEBA };
    const payload = {
      destino: 'PAQUETE',
      target: { tipo: 'windows', nombre: 'POS-80 Caja' },
      ticket: TICKET_MINIMO,
    };
    const segundo = { ...payload, ticket: {
      ...TICKET_MINIMO,
      factura: { ...TICKET_MINIMO.factura, numeroCompleto: 'A-000101' },
      comanda: { ...TICKET_MINIMO.comanda, numeroComanda: 'CMD-00101' },
    } };

    const p1 = peticionHttp({ port, method: 'POST', pathName: '/print', headers: headersAuth, body: payload });
    const p2 = peticionHttp({ port, method: 'POST', pathName: '/print', headers: headersAuth, body: segundo });
    // Esperar brevemente a que p1 y p2 ocupen la cola de tamaño 2
    await new Promise((r) => setTimeout(r, 30));
    const p3 = await peticionHttp({ port, method: 'POST', pathName: '/print', headers: headersAuth, body: payload });

    assert.equal(p3.status, 503);
    soltarPrimero();

    const [r1, r2] = await Promise.all([p1, p2]);
    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    assert.equal(maxConcurrentes, 1);
    assert.equal(paquetes.length, 2);
    for (const [indice, numero] of ['100', '101'].entries()) {
      const bytes = paquetes.find((paquete) => paquete.includes(`FACTURA A-000${numero}`));
      assert.ok(bytes);
      assert.equal((bytes.match(new RegExp(`FACTURA A-000${numero}`, 'g')) ?? []).length, 2);
      assert.ok(bytes.indexOf(`CMD-00${numero}`) > bytes.lastIndexOf(`FACTURA A-000${numero}`));
      assert.doesNotMatch(bytes, new RegExp(indice === 0 ? 'A-000101|CMD-00101' : 'A-000100|CMD-00100'));
    }
  });

  it('aplica límite de tasa (429) y nunca expone trazas ni el token en errores internos', async () => {
    const { port } = await levantar({
      configOverrides: {
        limites: { rateLimitMaxPorMinuto: 3, rateLimitVentanaMs: 60_000 },
      },
      transportsOverrides: {
        despacharBuffer: async () => {
          throw new Error(`Falla interna con secreto ${TOKEN_PRUEBA}`);
        },
      },
    });
    const headersAuth = { Origin: ORIGEN_PROD, 'X-Agent-Token': TOKEN_PRUEBA };

    // 1a petición: error interno -> 500 genérico sin stack ni token
    const rErr = await peticionHttp({
      port,
      method: 'POST',
      pathName: '/print',
      headers: headersAuth,
      body: { destino: 'PRUEBA', target: { tipo: 'windows', nombre: 'POS-80 Caja' } },
    });
    assert.equal(rErr.status, 500);
    assert.equal(rErr.text.includes(TOKEN_PRUEBA), false);
    assert.equal(rErr.text.includes('at '), false);
    assert.equal(rErr.json.message, 'Error interno al procesar la impresión.');

    // 2a y 3a pasan; 4a excede el límite de 3 -> 429
    const r2 = await peticionHttp({ port, pathName: '/health', headers: headersAuth });
    const r3 = await peticionHttp({ port, pathName: '/health', headers: headersAuth });
    const r4 = await peticionHttp({ port, pathName: '/health', headers: headersAuth });
    assert.equal(r2.status, 200);
    assert.equal(r3.status, 200);
    assert.equal(r4.status, 429);
    assert.ok(r4.headers['retry-after']);
  });
});
