#!/usr/bin/env node
/**
 * Guardarraíl de tamaño de archivos fuente (ratchet).
 * - Sin dependencias externas (Node >= 18).
 * - Alcance:
 *   * backend/src/**\/*.js (excluye backend/src/database/migrations/** y backend/src/database/seed*)
 *   * frontend/src/**\/*.{ts,tsx} (excluye frontend/src/test/**)
 *   * print-agent/src/**\/*.js
 * - Reglas:
 *   (a) Todo archivo en scripts/tamano-baseline.json NO puede superar su valor guardado.
 *   (b) Todo archivo NUEVO (fuera de la línea base) falla si supera 400 líneas.
 *   (c) `--bajar` actualiza la línea base SOLO hacia abajo (y limpia archivos eliminados);
 *       se niega a subir ningún valor.
 */

const fs = require('node:fs');
const path = require('node:path');

const LIMITE_NUEVO_ARCHIVO = 400;
const ROOT_DEFAULT = path.resolve(__dirname, '..');
const BASELINE_DEFAULT = path.resolve(__dirname, 'tamano-baseline.json');

function normalizarRutaRelativa(rootDir, fullPath) {
  return path.relative(rootDir, fullPath).replace(/\\/g, '/');
}

function esArchivoFuenteIncluido(relPath) {
  if (relPath.startsWith('backend/src/') && relPath.endsWith('.js')) {
    if (relPath.startsWith('backend/src/database/migrations/')) return false;
    if (/^backend\/src\/database\/seed/.test(relPath)) return false;
    return true;
  }
  if (relPath.startsWith('frontend/src/') && (relPath.endsWith('.ts') || relPath.endsWith('.tsx'))) {
    if (relPath.startsWith('frontend/src/test/')) return false;
    return true;
  }
  if (relPath.startsWith('print-agent/src/') && relPath.endsWith('.js')) {
    return true;
  }
  return false;
}

function recorrerDirectorio(dirPath, acumulado = []) {
  if (!fs.existsSync(dirPath)) return acumulado;
  const entradas = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entrada of entradas) {
    if (entrada.name === 'node_modules' || entrada.name === 'dist' || entrada.name === '.git') {
      continue;
    }
    const rutaCompleta = path.join(dirPath, entrada.name);
    if (entrada.isDirectory()) {
      recorrerDirectorio(rutaCompleta, acumulado);
    } else if (entrada.isFile()) {
      acumulado.push(rutaCompleta);
    }
  }
  return acumulado;
}

function contarLineasArchivo(filePath) {
  const contenido = fs.readFileSync(filePath, 'utf8');
  if (contenido.length === 0) return 0;
  return contenido.split(/\r?\n/).length;
}

function recolectarArchivosFuente(rootDir = ROOT_DEFAULT) {
  const carpetas = [
    path.join(rootDir, 'backend', 'src'),
    path.join(rootDir, 'frontend', 'src'),
    path.join(rootDir, 'print-agent', 'src'),
  ];
  const mapa = {};
  for (const carpeta of carpetas) {
    const archivos = recorrerDirectorio(carpeta);
    for (const fullPath of archivos) {
      const rel = normalizarRutaRelativa(rootDir, fullPath);
      if (!esArchivoFuenteIncluido(rel)) continue;
      mapa[rel] = contarLineasArchivo(fullPath);
    }
  }
  const ordenado = {};
  for (const clave of Object.keys(mapa).sort()) {
    ordenado[clave] = mapa[clave];
  }
  return ordenado;
}

function leerBaseline(baselinePath) {
  if (!fs.existsSync(baselinePath)) {
    throw new Error(`No existe el archivo de línea base: ${baselinePath}`);
  }
  const raw = fs.readFileSync(baselinePath, 'utf8').trim();
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Formato inválido en tamano-baseline.json (se esperaba un objeto ruta -> líneas).');
  }
  return parsed;
}

function guardarBaseline(baselinePath, data) {
  const ordenado = {};
  for (const clave of Object.keys(data).sort()) {
    ordenado[clave] = data[clave];
  }
  fs.mkdirSync(path.dirname(baselinePath), { recursive: true });
  fs.writeFileSync(baselinePath, `${JSON.stringify(ordenado, null, 2)}\n`, 'utf8');
}

function evaluarTamano({
  rootDir = ROOT_DEFAULT,
  baselinePath = BASELINE_DEFAULT,
  limiteNuevo = LIMITE_NUEVO_ARCHIVO,
} = {}) {
  const actuales = recolectarArchivosFuente(rootDir);
  const baseline = leerBaseline(baselinePath);

  const infracciones = [];
  const mejoras = [];
  const eliminados = [];

  for (const [ruta, lineasActuales] of Object.entries(actuales)) {
    if (Object.prototype.hasOwnProperty.call(baseline, ruta)) {
      const limiteBase = Number(baseline[ruta]);
      if (lineasActuales > limiteBase) {
        infracciones.push({
          ruta,
          actual: lineasActuales,
          limite: limiteBase,
          crecimiento: lineasActuales - limiteBase,
          tipo: 'CRECIO_BASE',
        });
      } else if (lineasActuales < limiteBase) {
        mejoras.push({
          ruta,
          antes: limiteBase,
          despues: lineasActuales,
          reduccion: limiteBase - lineasActuales,
        });
      }
    } else if (lineasActuales > limiteNuevo) {
      infracciones.push({
        ruta,
        actual: lineasActuales,
        limite: limiteNuevo,
        crecimiento: lineasActuales - limiteNuevo,
        tipo: 'NUEVO_EXCEDE_LIMITE',
      });
    }
  }

  for (const rutaBase of Object.keys(baseline)) {
    if (!Object.prototype.hasOwnProperty.call(actuales, rutaBase)) {
      eliminados.push(rutaBase);
    }
  }

  return {
    ok: infracciones.length === 0,
    totalArchivos: Object.keys(actuales).length,
    actuales,
    baseline,
    infracciones,
    mejoras,
    eliminados,
  };
}

/**
 * Baja la línea base únicamente hacia abajo (y remueve archivos eliminados).
 * Se niega a escribir si existe cualquier archivo que haya crecido o un archivo nuevo > 400 líneas.
 */
function bajarBaseline({
  rootDir = ROOT_DEFAULT,
  baselinePath = BASELINE_DEFAULT,
  limiteNuevo = LIMITE_NUEVO_ARCHIVO,
} = {}) {
  const res = evaluarTamano({ rootDir, baselinePath, limiteNuevo });
  if (!res.ok) {
    return { ...res, actualizado: false };
  }

  const nuevaBaseline = {};
  for (const [ruta, lineasActuales] of Object.entries(res.actuales)) {
    if (Object.prototype.hasOwnProperty.call(res.baseline, ruta)) {
      // Garantía estricta: nunca subir un valor existente
      nuevaBaseline[ruta] = Math.min(Number(res.baseline[ruta]), lineasActuales);
    } else {
      nuevaBaseline[ruta] = lineasActuales;
    }
  }

  guardarBaseline(baselinePath, nuevaBaseline);
  return { ...res, baselineNueva: nuevaBaseline, actualizado: true };
}

function parsearArgs(argv) {
  const opts = {
    bajar: false,
    inicializar: false,
    rootDir: ROOT_DEFAULT,
    baselinePath: BASELINE_DEFAULT,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--bajar') opts.bajar = true;
    else if (arg === '--inicializar') opts.inicializar = true;
    else if (arg === '--root' && argv[i + 1]) opts.rootDir = path.resolve(argv[++i]);
    else if (arg === '--baseline' && argv[i + 1]) opts.baselinePath = path.resolve(argv[++i]);
  }
  return opts;
}

function imprimirInfracciones(infracciones) {
  console.error('❌ Guardarraíl de tamaño: se detectaron archivos que superan su límite:\n');
  for (const inf of infracciones) {
    const detalle =
      inf.tipo === 'NUEVO_EXCEDE_LIMITE'
        ? `archivo nuevo > ${inf.limite} líneas`
        : `línea base ${inf.limite} líneas`;
    console.error(`  - ${inf.ruta}: ${inf.actual} líneas (${detalle}, +${inf.crecimiento})`);
  }
  console.error(
    '\nDivide la lógica en módulos más pequeños en lugar de hacer crecer archivos existentes.',
  );
}

function main(argv = process.argv.slice(2)) {
  const opts = parsearArgs(argv);

  if (opts.inicializar) {
    const actuales = recolectarArchivosFuente(opts.rootDir);
    guardarBaseline(opts.baselinePath, actuales);
    console.log(
      `✅ Línea base generada (${Object.keys(actuales).length} archivos) en ${opts.baselinePath}`,
    );
    return 0;
  }

  if (opts.bajar) {
    const res = bajarBaseline({ rootDir: opts.rootDir, baselinePath: opts.baselinePath });
    if (!res.ok) {
      imprimirInfracciones(res.infracciones);
      console.error('\nNo se modificó la línea base porque --bajar nunca permite subir límites.');
      return 1;
    }
    console.log(
      `✅ Línea base actualizada hacia abajo (${res.mejoras.length} archivo(s) reducidos, ${res.eliminados.length} eliminado(s)).`,
    );
    for (const m of res.mejoras) {
      console.log(`  ↓ ${m.ruta}: ${m.antes} -> ${m.despues} (-${m.reduccion})`);
    }
    return 0;
  }

  const res = evaluarTamano({ rootDir: opts.rootDir, baselinePath: opts.baselinePath });
  if (!res.ok) {
    imprimirInfracciones(res.infracciones);
    return 1;
  }

  console.log(`✅ Guardarraíl de tamaño OK (${res.totalArchivos} archivos fuente verificados).`);
  if (res.mejoras.length > 0) {
    console.log(
      `💡 ${res.mejoras.length} archivo(s) redujeron tamaño. Ejecuta "node scripts/ratchet-tamano.js --bajar" para fijar la mejora.`,
    );
  }
  return 0;
}

if (require.main === module) {
  try {
    process.exit(main());
  } catch (err) {
    console.error(`❌ Error ejecutando guardarraíl de tamaño: ${err.message}`);
    process.exit(1);
  }
}

module.exports = {
  LIMITE_NUEVO_ARCHIVO,
  bajarBaseline,
  contarLineasArchivo,
  esArchivoFuenteIncluido,
  evaluarTamano,
  guardarBaseline,
  main,
  recolectarArchivosFuente,
};
