#!/usr/bin/env node
/**
 * Verificador de integridad de migraciones SQL (sin dependencias externas).
 * - Valida formato estricto `YYYYMMDDHHMMSS_nombre.sql` (`^\d{14}_[a-z0-9_]+\.sql$`).
 * - Prohíbe prefijos de 14 dígitos duplicados nuevos, permitiendo únicamente la lista cerrada
 *   histórica en `migraciones-duplicadas-permitidas.json`.
 * - Exige que ninguna migración de `migraciones-base.json` haya sido eliminada o renombrada,
 *   y que toda migración NUEVA tenga una marca de tiempo estrictamente mayor a la máxima base.
 * - En Pull Requests (o con `--base-ref`), ejecuta `git diff --name-status` para rechazar
 *   cualquier modificación, renombrado o eliminación de migraciones existentes.
 */

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const PATRON_NOMBRE_MIGRACION = /^\d{14}_[a-z0-9_]+\.sql$/;
const REPO_ROOT_DEFAULT = path.resolve(__dirname, '..', '..');
const MIGRATIONS_DIR_DEFAULT = path.resolve(__dirname, '..', 'src', 'database', 'migrations');
const BASE_LIST_DEFAULT = path.resolve(__dirname, 'migraciones-base.json');
const DUPLICADAS_DEFAULT = path.resolve(__dirname, 'migraciones-duplicadas-permitidas.json');

function leerJson(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`No existe el archivo requerido: ${filePath}`);
  }
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function obtenerPrefijo(nombre) {
  return nombre.slice(0, 14);
}

function arreglosIguales(a, b) {
  if (a.length !== b.length) return false;
  const sa = [...a].sort();
  const sb = [...b].sort();
  return sa.every((v, idx) => v === sb[idx]);
}

function ejecutarGitDiffNameStatus({ repoRoot, baseRef, migrationsRelPath }) {
  const candidatas = baseRef.startsWith('origin/')
    ? [baseRef]
    : [`origin/${baseRef}`, baseRef];

  let refValida = null;
  for (const cand of candidatas) {
    try {
      execFileSync('git', ['rev-parse', '--verify', cand], {
        cwd: repoRoot,
        stdio: 'ignore',
      });
      refValida = cand;
      break;
    } catch {
      // Probar siguiente referencia candidata
    }
  }

  if (!refValida) {
    throw new Error(
      `No se encontró la referencia base de git "${baseRef}" (asegura checkout con fetch-depth: 0).`,
    );
  }

  return execFileSync(
    'git',
    ['diff', '--name-status', `${refValida}...HEAD`, '--', migrationsRelPath],
    { cwd: repoRoot, encoding: 'utf8' },
  );
}

function verificarGitDiffMigraciones({
  repoRoot = REPO_ROOT_DEFAULT,
  baseRef,
  migrationsRelPath = 'backend/src/database/migrations',
  gitDiffRunner = ejecutarGitDiffNameStatus,
}) {
  const errores = [];
  if (!baseRef) return errores;

  const salida = gitDiffRunner({ repoRoot, baseRef, migrationsRelPath });
  const lineas = String(salida || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  for (const linea of lineas) {
    const partes = linea.split(/\t+/);
    const estado = partes[0] || '';
    const archivo = partes.slice(1).join(' -> ');
    if (estado !== 'A') {
      errores.push(
        `Migración existente alterada en git diff (${estado}): ${archivo}. Solo se permite agregar migraciones nuevas (A).`,
      );
    }
  }
  return errores;
}

function verificarMigraciones({
  migrationsDir = MIGRATIONS_DIR_DEFAULT,
  baseListPath = BASE_LIST_DEFAULT,
  duplicadasPath = DUPLICADAS_DEFAULT,
  baseRef = null,
  repoRoot = REPO_ROOT_DEFAULT,
  gitDiffRunner = ejecutarGitDiffNameStatus,
} = {}) {
  const errores = [];

  if (!fs.existsSync(migrationsDir)) {
    return { ok: false, errores: [`No existe la carpeta de migraciones: ${migrationsDir}`], total: 0 };
  }

  const baseList = leerJson(baseListPath);
  const duplicadasPermitidas = leerJson(duplicadasPath);

  if (!Array.isArray(baseList)) {
    throw new Error('migraciones-base.json debe ser un arreglo de nombres de archivo.');
  }

  const archivos = fs
    .readdirSync(migrationsDir, { withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => e.name)
    .sort();

  // (a) Validar patrón estricto en cada archivo
  const validos = [];
  for (const nombre of archivos) {
    if (!PATRON_NOMBRE_MIGRACION.test(nombre)) {
      errores.push(
        `Nombre de migración inválido: "${nombre}". Debe cumplir ^\\d{14}_[a-z0-9_]+\\.sql$.`,
      );
    } else {
      validos.push(nombre);
    }
  }

  // (b) Validar prefijos de 14 dígitos sin duplicados nuevos
  const porPrefijo = new Map();
  for (const nombre of validos) {
    const prefijo = obtenerPrefijo(nombre);
    const lista = porPrefijo.get(prefijo) || [];
    lista.push(nombre);
    porPrefijo.set(prefijo, lista);
  }

  for (const [prefijo, lista] of porPrefijo.entries()) {
    if (lista.length <= 1) continue;
    const permitidos = duplicadasPermitidas[prefijo];
    if (!Array.isArray(permitidos) || !arreglosIguales(lista, permitidos)) {
      errores.push(
        `Prefijo de migración duplicado no permitido (${prefijo}): ${lista.join(', ')}. Usa una marca de tiempo única de 14 dígitos.`,
      );
    }
  }

  // (c) Verificar integridad de la lista base y orden creciente de nuevas migraciones
  const baseSet = new Set(baseList);
  const actualesSet = new Set(archivos);

  for (const existente of baseList) {
    if (!actualesSet.has(existente)) {
      errores.push(
        `Migración histórica faltante o renombrada: "${existente}". Nunca renombres ni borres migraciones existentes.`,
      );
    }
  }

  const maxTimestampBase = baseList
    .filter((n) => PATRON_NOMBRE_MIGRACION.test(n))
    .map(obtenerPrefijo)
    .sort()
    .at(-1) || '00000000000000';

  const nuevas = [];
  for (const nombre of validos) {
    if (baseSet.has(nombre)) continue;
    nuevas.push(nombre);
    const prefijo = obtenerPrefijo(nombre);
    if (prefijo <= maxTimestampBase) {
      errores.push(
        `Migración nueva fuera de orden: "${nombre}" (${prefijo}) debe tener marca de tiempo estrictamente mayor a ${maxTimestampBase}.`,
      );
    }
  }

  // (d) En PRs o cuando se indica baseRef, validar git diff --name-status
  if (baseRef) {
    const relDir = path.relative(repoRoot, migrationsDir).replace(/\\/g, '/');
    try {
      errores.push(
        ...verificarGitDiffMigraciones({
          repoRoot,
          baseRef,
          migrationsRelPath: relDir,
          gitDiffRunner,
        }),
      );
    } catch (err) {
      errores.push(err instanceof Error ? err.message : String(err));
    }
  }

  return {
    ok: errores.length === 0,
    total: archivos.length,
    nuevas,
    maxTimestampBase,
    errores,
  };
}

function parsearArgs(argv) {
  const opts = {
    migrationsDir: MIGRATIONS_DIR_DEFAULT,
    baseListPath: BASE_LIST_DEFAULT,
    duplicadasPath: DUPLICADAS_DEFAULT,
    baseRef: String(process.env.GITHUB_BASE_REF || '').trim() || null,
    repoRoot: REPO_ROOT_DEFAULT,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dir' && argv[i + 1]) opts.migrationsDir = path.resolve(argv[++i]);
    else if (arg === '--base-list' && argv[i + 1]) opts.baseListPath = path.resolve(argv[++i]);
    else if (arg === '--duplicadas' && argv[i + 1]) opts.duplicadasPath = path.resolve(argv[++i]);
    else if (arg === '--base-ref' && argv[i + 1]) opts.baseRef = argv[++i];
    else if (arg === '--repo-root' && argv[i + 1]) opts.repoRoot = path.resolve(argv[++i]);
  }
  return opts;
}

function main(argv = process.argv.slice(2)) {
  const opts = parsearArgs(argv);
  const res = verificarMigraciones(opts);
  if (!res.ok) {
    console.error('❌ Verificación de migraciones SQL falló:\n');
    for (const err of res.errores) {
      console.error(`  - ${err}`);
    }
    return 1;
  }
  console.log(
    `✅ Migraciones SQL válidas (${res.total} archivo(s), ${res.nuevas.length} nueva(s), tope base ${res.maxTimestampBase}${opts.baseRef ? `, git diff vs ${opts.baseRef} OK` : ''}).`,
  );
  return 0;
}

if (require.main === module) {
  try {
    process.exit(main());
  } catch (err) {
    console.error(`❌ Error ejecutando verificador de migraciones: ${err.message}`);
    process.exit(1);
  }
}

module.exports = {
  PATRON_NOMBRE_MIGRACION,
  main,
  verificarGitDiffMigraciones,
  verificarMigraciones,
};
