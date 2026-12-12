/**
 * Prueba de carga escalonada y segura para producción / demo técnica (Vercel + Render Free).
 *
 * Características de protección (circuit breaker):
 * - 100% SOLO LECTURA por defecto (no crea ventas, no ensucia correlativos ni auditoria_logs).
 * - Despierta primero el contenedor (cold start) antes de medir.
 * - Escala suavemente: 3 -> 6 -> 12 -> 20 usuarios concurrentes con pausas de recuperación.
 * - Se detiene automáticamente si:
 *     * Tasa de errores 5xx/red supera MAX_ERROR_RATE (default 5%)
 *     * Latencia p95 supera MAX_P95_MS (default 3500 ms)
 *     * Aparece un 429 del borde/API (STOP_ON_429=true)
 *
 * Uso (solo rutas públicas + health + proxy Vercel -> Render -> PostgreSQL):
 *   node carga-produccion.js
 *
 * Uso con sesión autenticada (1 solo login para incluir /ventas/menu, /reportes/resumen, /inventario/en-negativo):
 *   PROD_USER=admin PROD_PASSWORD=... node carga-produccion.js
 *
 * Variables opcionales:
 *   PROD_BASE_URL   (obligatoria: URL del entorno a probar; sin valor por defecto para no golpear producción por accidente)
 *   MAX_ERROR_RATE  (default: 0.05 -> 5%)
 *   MAX_P95_MS      (default: 3500)
 *   REQUEST_TIMEOUT_MS (default: 12000)
 */

const fs = require('node:fs');
const path = require('node:path');
const { performance } = require('node:perf_hooks');

if (!process.env.PROD_BASE_URL?.trim()) {
  console.error('Define PROD_BASE_URL con la URL del entorno a probar (no hay valor por defecto).');
  process.exit(1);
}
const BASE_URL = process.env.PROD_BASE_URL.trim().replace(/\/+$/, '');
const MAX_ERROR_RATE = Number(process.env.MAX_ERROR_RATE || 0.05);
const MAX_P95_MS = Number(process.env.MAX_P95_MS || 3500);
const REQUEST_TIMEOUT_MS = Number(process.env.REQUEST_TIMEOUT_MS || 12_000);
const STOP_ON_429 = process.env.STOP_ON_429 !== 'false';
const PAUSA_ENTRE_ETAPAS_MS = Number(process.env.STAGE_COOLDOWN_MS || 3000);

// Rampas diseñadas específicamente para Render Free (0.1 CPU / 512 MB RAM) + Vercel Edge
const ETAPAS = [
  { nombre: 'Etapa 1 · Calentamiento', concurrentes: 3, duracionMs: 10_000, thinkMs: 400 },
  { nombre: 'Etapa 2 · Operación normal', concurrentes: 6, duracionMs: 12_000, thinkMs: 300 },
  { nombre: 'Etapa 3 · Hora pico', concurrentes: 12, duracionMs: 12_000, thinkMs: 250 },
  { nombre: 'Etapa 4 · Techo seguro Free', concurrentes: 20, duracionMs: 12_000, thinkMs: 200 },
];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function percentil(valores, p) {
  if (!valores.length) return 0;
  const ordenados = [...valores].sort((a, b) => a - b);
  const idx = Math.min(ordenados.length - 1, Math.ceil((p / 100) * ordenados.length) - 1);
  return Math.round(ordenados[idx]);
}

async function fetchMedido(url, options = {}, timeoutMs = REQUEST_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const t0 = performance.now();
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    // Consumir cuerpo para liberar el socket correctamente
    await res.arrayBuffer();
    const ms = Math.round(performance.now() - t0);
    return { status: res.status, ms, ok: res.ok || res.status === 304, error: null, headers: res.headers };
  } catch (err) {
    const ms = Math.round(performance.now() - t0);
    const causa = err?.cause?.code || err?.cause?.message || '';
    const detalle = err?.name === 'AbortError'
      ? `TIMEOUT (${timeoutMs}ms)`
      : `${err?.message || 'NETWORK_ERROR'}${causa ? ` (${causa})` : ''}`;
    return {
      status: 0,
      ms,
      ok: false,
      error: detalle,
      headers: null,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function despertarServicio() {
  console.log(`\n[1/4] Despertando despliegue y verificando PostgreSQL en ${BASE_URL}/api/v1/health/ready ...`);
  const t0 = performance.now();
  const maxIntentos = 6;

  for (let intento = 1; intento <= maxIntentos; intento += 1) {
    const res = await fetchMedido(
      `${BASE_URL}/api/v1/health/ready`,
      { method: 'GET', headers: { Accept: 'application/json' } },
      30_000,
    );
    if (res.status === 200) {
      const totalMs = Math.round(performance.now() - t0);
      console.log(`      Servicio listo en intento ${intento} (HTTP 200 en ${res.ms} ms | total despertar: ${totalMs} ms).`);
      return totalMs;
    }
    console.log(
      `      Intento ${intento}/${maxIntentos}: aún despertando o proxy cerró (status=${res.status}, ${res.ms} ms, error=${res.error || 'ninguno'})...`,
    );
    if (intento < maxIntentos) {
      await sleep(5000);
    }
  }

  throw new Error(`El servicio no respondió 200 en /api/v1/health/ready tras ${maxIntentos} intentos.`);
}

async function obtenerSesionOpcional() {
  const user = process.env.PROD_USER?.trim();
  const password = process.env.PROD_PASSWORD;
  if (!user || !password) {
    console.log('[2/4] Sin PROD_USER/PROD_PASSWORD: se ejecutará prueba 100% solo lectura sin login.');
    return { cookie: null, fotoMuestra: null };
  }

  console.log(`[2/4] Iniciando 1 única sesión de solo lectura (${user}) para incluir rutas internas...`);
  const res = await fetch(`${BASE_URL}/api/v1/auth/login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: BASE_URL,
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify({ identifier: user, password }),
  });

  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`No se pudo iniciar sesión en ${BASE_URL}/api/v1/auth/login (HTTP ${res.status}): ${txt.slice(0, 180)}`);
  }

  const setCookies = typeof res.headers.getSetCookie === 'function'
    ? res.headers.getSetCookie()
    : [res.headers.get('set-cookie') || ''];
  const cookie = setCookies
    .map((c) => c.split(';')[0]?.trim())
    .filter(Boolean)
    .join('; ') || null;
  if (!cookie) {
    throw new Error('El login respondió 200 pero no devolvió cookie de sesión.');
  }

  // Consultar /ventas/menu una vez para detectar si hay una foto real WebP en /media/platillos
  let fotoMuestra = null;
  try {
    const menuRes = await fetch(`${BASE_URL}/api/v1/ventas/menu`, {
      headers: { Cookie: cookie, Accept: 'application/json' },
    });
    if (menuRes.ok) {
      const json = await menuRes.json();
      const platillos = json?.data?.platillos || [];
      const conFoto = platillos.find((p) => typeof p.imagenUrl === 'string' && p.imagenUrl.startsWith('/media/'));
      if (conFoto) fotoMuestra = conFoto.imagenUrl;
    }
  } catch {
    // Opcional
  }

  console.log(`      Sesión lista.${fotoMuestra ? ` Foto detectada para prueba de media: ${fotoMuestra}` : ''}`);
  return { cookie, fotoMuestra };
}

function construirRutas({ cookie, fotoMuestra }) {
  const rutas = [
    { nombre: 'GET / (Vercel SPA)', path: '/', peso: 2, auth: false },
    { nombre: 'GET /api/v1/health (Render)', path: '/api/v1/health', peso: 2, auth: false },
    { nombre: 'GET /api/v1/health/ready (Render+PG)', path: '/api/v1/health/ready', peso: 4, auth: false },
  ];

  if (fotoMuestra) {
    rutas.push({ nombre: `GET ${fotoMuestra} (Media DB)`, path: fotoMuestra, peso: 2, auth: false });
  }

  if (cookie) {
    rutas.push(
      { nombre: 'GET /api/v1/auth/me', path: '/api/v1/auth/me', peso: 2, auth: true },
      { nombre: 'GET /api/v1/ventas/menu (Joins PG)', path: '/api/v1/ventas/menu', peso: 4, auth: true },
      { nombre: 'GET /api/v1/reportes/resumen', path: '/api/v1/reportes/resumen', peso: 2, auth: true },
      { nombre: 'GET /api/v1/inventario/en-negativo', path: '/api/v1/inventario/en-negativo', peso: 2, auth: true },
    );
  }

  // Expandir lista ponderada para selección rápida
  const ponderadas = [];
  for (const r of rutas) {
    for (let i = 0; i < r.peso; i += 1) ponderadas.push(r);
  }
  return ponderadas;
}

async function ejecutarEtapa(etapa, rutasPonderadas, cookie) {
  const registros = [];
  const fin = Date.now() + etapa.duracionMs;
  let cursor = 0;
  let abortarPor429 = false;

  const worker = async () => {
    while (Date.now() < fin && !abortarPor429) {
      const ruta = rutasPonderadas[cursor % rutasPonderadas.length];
      cursor += 1;
      const headers = { Accept: 'application/json, text/html, image/webp' };
      if (ruta.auth && cookie) headers.Cookie = cookie;

      const res = await fetchMedido(`${BASE_URL}${ruta.path}`, { method: 'GET', headers });
      registros.push({
        etapa: etapa.nombre,
        ruta: ruta.nombre,
        status: res.status,
        ms: res.ms,
        ok: res.ok,
        error: res.error,
      });

      if (STOP_ON_429 && res.status === 429) {
        abortarPor429 = true;
        break;
      }

      if (etapa.thinkMs > 0) {
        await sleep(etapa.thinkMs);
      }
    }
  };

  const tInicio = performance.now();
  await Promise.all(Array.from({ length: etapa.concurrentes }, () => worker()));
  const duracionRealSeg = (performance.now() - tInicio) / 1000;

  const latencias = registros.map((r) => r.ms);
  const okCount = registros.filter((r) => r.status >= 200 && r.status < 400).length;
  const count4xx = registros.filter((r) => r.status >= 400 && r.status < 500).length;
  const count429 = registros.filter((r) => r.status === 429).length;
  const count5xxErr = registros.filter((r) => r.status === 0 || r.status >= 500).length;
  const errorRate = registros.length > 0 ? count5xxErr / registros.length : 0;
  const p50 = percentil(latencias, 50);
  const p95 = percentil(latencias, 95);
  const p99 = percentil(latencias, 99);
  const max = latencias.length ? Math.max(...latencias) : 0;
  const rps = Number((registros.length / Math.max(duracionRealSeg, 0.1)).toFixed(1));

  let motivoFreno = null;
  if (count429 > 0 && STOP_ON_429) {
    motivoFreno = `Rate limit detectado (HTTP 429 × ${count429})`;
  } else if (errorRate > MAX_ERROR_RATE) {
    motivoFreno = `Tasa de errores 5xx/red ${(errorRate * 100).toFixed(1)}% > límite ${(MAX_ERROR_RATE * 100).toFixed(1)}%`;
  } else if (p95 > MAX_P95_MS) {
    motivoFreno = `Latencia p95 ${p95} ms > límite ${MAX_P95_MS} ms`;
  }

  return {
    resumen: {
      etapa: etapa.nombre,
      concurrentes: etapa.concurrentes,
      reqs: registros.length,
      rps,
      p50_ms: p50,
      p95_ms: p95,
      p99_ms: p99,
      max_ms: max,
      ok_2xx_3xx: okCount,
      err_4xx: count4xx,
      err_5xx_red: count5xxErr,
      estado: motivoFreno ? 'FRENO_ACTIVO' : 'SALUDABLE',
    },
    motivoFreno,
    registros,
  };
}

function resumirPorRuta(todosRegistros) {
  const porRuta = new Map();
  for (const r of todosRegistros) {
    if (!porRuta.has(r.ruta)) porRuta.set(r.ruta, []);
    porRuta.get(r.ruta).push(r);
  }
  const filas = [];
  for (const [ruta, lista] of porRuta.entries()) {
    const ms = lista.map((x) => x.ms);
    const codigos = {};
    for (const x of lista) {
      const k = x.status || 'ERR';
      codigos[k] = (codigos[k] || 0) + 1;
    }
    filas.push({
      ruta,
      n: lista.length,
      p50_ms: percentil(ms, 50),
      p95_ms: percentil(ms, 95),
      max_ms: Math.max(...ms),
      codigos: Object.entries(codigos)
        .map(([k, v]) => `${k}x${v}`)
        .join(' '),
    });
  }
  return filas;
}

(async () => {
  console.log('===================================================================');
  console.log('  PRUEBA DE CARGA SEGURA (SOLO LECTURA) — VERCEL + RENDER FREE');
  console.log(`  Objetivo: ${BASE_URL}`);
  console.log(`  Freno automático: errores > ${(MAX_ERROR_RATE * 100).toFixed(0)}% | p95 > ${MAX_P95_MS} ms | 429=${STOP_ON_429}`);
  console.log('===================================================================');

  const coldStartMs = await despertarServicio();
  const sesion = await obtenerSesionOpcional();
  const rutasPonderadas = construirRutas(sesion);

  console.log(`\n[3/4] Ejecutando hasta ${ETAPAS.length} etapas progresivas (con pausa de ${PAUSA_ENTRE_ETAPAS_MS / 1000}s entre etapas)...\n`);

  const resumenEtapas = [];
  const todosRegistros = [];
  let ultimoSaludable = null;
  let frenoActivado = null;

  for (let i = 0; i < ETAPAS.length; i += 1) {
    const etapa = ETAPAS[i];
    process.stdout.write(`  -> ${etapa.nombre} (${etapa.concurrentes} concurrentes, ${etapa.duracionMs / 1000}s)... `);
    const resultado = await ejecutarEtapa(etapa, rutasPonderadas, sesion.cookie);
    resumenEtapas.push(resultado.resumen);
    todosRegistros.push(...resultado.registros);

    console.log(
      `${resultado.resumen.reqs} reqs | ${resultado.resumen.rps} req/s | p50=${resultado.resumen.p50_ms}ms | p95=${resultado.resumen.p95_ms}ms | 5xx/err=${resultado.resumen.err_5xx_red}`,
    );

    if (resultado.motivoFreno) {
      frenoActivado = { etapa: etapa.nombre, concurrentes: etapa.concurrentes, motivo: resultado.motivoFreno };
      console.log(`  [!] CIRCUIT BREAKER ACTIVADO: ${resultado.motivoFreno}`);
      console.log('      Se detiene la rampa automáticamente para evitar saturar o caer la demo.');
      break;
    }

    ultimoSaludable = resultado.resumen;
    if (i < ETAPAS.length - 1) {
      await sleep(PAUSA_ENTRE_ETAPAS_MS);
    }
  }

  console.log('\n[4/4] Resumen por etapa:');
  console.table(resumenEtapas);

  const resumenRutas = resumirPorRuta(todosRegistros);
  console.log('Resumen por ruta:');
  console.table(resumenRutas);

  // Comprobación final de salud tras la prueba
  const saludFinal = await fetchMedido(`${BASE_URL}/api/v1/health/ready`, { method: 'GET' }, 15_000);
  console.log(`Verificación post-carga /api/v1/health/ready -> HTTP ${saludFinal.status} (${saludFinal.ms} ms)`);

  if (ultimoSaludable) {
    console.log(
      `\nCapacidad estable comprobada sin degradación: hasta ${ultimoSaludable.concurrentes} usuarios concurrentes ` +
        `(~${ultimoSaludable.rps} req/s, p95=${ultimoSaludable.p95_ms} ms).`,
    );
  }
  if (frenoActivado) {
    console.log(
      `Límite de protección alcanzado en ${frenoActivado.etapa} (${frenoActivado.concurrentes} concurrentes): ${frenoActivado.motivo}.`,
    );
  }

  const archivoSalida = path.join(__dirname, 'resultados-prod.json');
  fs.writeFileSync(
    archivoSalida,
    JSON.stringify(
      {
        fecha: new Date().toISOString(),
        baseUrl: BASE_URL,
        coldStartMs,
        autenticado: Boolean(sesion.cookie),
        saludFinal: { status: saludFinal.status, ms: saludFinal.ms },
        ultimoSaludable,
        frenoActivado,
        resumenEtapas,
        resumenRutas,
      },
      null,
      2,
    ),
  );
  console.log(`Reporte JSON guardado en: ${archivoSalida}`);
})().catch((err) => {
  console.error('\nError ejecutando prueba de carga segura:', err.message || err);
  process.exit(1);
});
