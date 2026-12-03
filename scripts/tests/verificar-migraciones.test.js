const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { describe, it } = require('node:test');

const { verificarMigraciones } = require('../../backend/scripts/verificar-migraciones');

const SCRIPT_PATH = path.resolve(__dirname, '..', '..', 'backend', 'scripts', 'verificar-migraciones.js');

const BASE_INICIAL = [
  '20261119000000_init.sql',
  '20261201000001_compras_por_piezas_y_caja.sql',
  '20261201000001_ventas_caja_sesion_nullable.sql',
  '20261201000002_confirmacion_seguimiento.sql',
  '20261201000002_ventas_fecha_usuario_cobro.sql',
  '20261202000001_telefono_referencia_pedido.sql',
];

const DUPLICADAS_HISTORICAS = {
  '20261201000001': [
    '20261201000001_compras_por_piezas_y_caja.sql',
    '20261201000001_ventas_caja_sesion_nullable.sql',
  ],
  '20261201000002': [
    '20261201000002_confirmacion_seguimiento.sql',
    '20261201000002_ventas_fecha_usuario_cobro.sql',
  ],
};

function crearEntornoTemporal() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-mig-check-'));
  const migrationsDir = path.join(dir, 'migrations');
  fs.mkdirSync(migrationsDir, { recursive: true });
  for (const archivo of BASE_INICIAL) {
    fs.writeFileSync(path.join(migrationsDir, archivo), '-- SQL de prueba\n', 'utf8');
  }
  const baseListPath = path.join(dir, 'migraciones-base.json');
  const duplicadasPath = path.join(dir, 'migraciones-duplicadas-permitidas.json');
  fs.writeFileSync(baseListPath, JSON.stringify(BASE_INICIAL, null, 2), 'utf8');
  fs.writeFileSync(duplicadasPath, JSON.stringify(DUPLICADAS_HISTORICAS, null, 2), 'utf8');
  return { dir, migrationsDir, baseListPath, duplicadasPath };
}

describe('backend/scripts/verificar-migraciones.js', () => {
  it('permite los duplicados históricos cerrados y acepta migraciones nuevas con marca de tiempo mayor', () => {
    const { dir, migrationsDir, baseListPath, duplicadasPath } = crearEntornoTemporal();
    try {
      fs.writeFileSync(
        path.join(migrationsDir, '20261203000001_nueva_tabla_ejemplo.sql'),
        'SELECT 1;\n',
        'utf8',
      );
      const res = verificarMigraciones({ migrationsDir, baseListPath, duplicadasPath });
      assert.equal(res.ok, true);
      assert.deepEqual(res.nuevas, ['20261203000001_nueva_tabla_ejemplo.sql']);

      // Ejecución por CLI devuelve código 0
      const salida = execFileSync(
        process.execPath,
        [SCRIPT_PATH, '--dir', migrationsDir, '--base-list', baseListPath, '--duplicadas', duplicadasPath],
        { encoding: 'utf8' },
      );
      assert.match(salida, /Migraciones SQL válidas/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rechaza prefijos duplicados nuevos y rechaza agregar un tercer archivo sobre un prefijo histórico', () => {
    const { dir, migrationsDir, baseListPath, duplicadasPath } = crearEntornoTemporal();
    try {
      // Dos nuevas con el mismo prefijo
      fs.writeFileSync(path.join(migrationsDir, '20261205000001_primera.sql'), 'SELECT 1;\n', 'utf8');
      fs.writeFileSync(path.join(migrationsDir, '20261205000001_segunda.sql'), 'SELECT 1;\n', 'utf8');
      // Tercer archivo sobre prefijo histórico permitido
      fs.writeFileSync(path.join(migrationsDir, '20261201000001_extra_no_permitida.sql'), 'SELECT 1;\n', 'utf8');

      const res = verificarMigraciones({ migrationsDir, baseListPath, duplicadasPath });
      assert.equal(res.ok, false);
      assert.ok(res.errores.some((e) => e.includes('20261205000001')));
      assert.ok(res.errores.some((e) => e.includes('20261201000001')));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rechaza migraciones nuevas con marca de tiempo menor o igual a la máxima de la línea base', () => {
    const { dir, migrationsDir, baseListPath, duplicadasPath } = crearEntornoTemporal();
    try {
      fs.writeFileSync(path.join(migrationsDir, '20261128000001_retroactiva.sql'), 'SELECT 1;\n', 'utf8');
      fs.writeFileSync(path.join(migrationsDir, '20261202000001_igual_a_base.sql'), 'SELECT 1;\n', 'utf8');

      const res = verificarMigraciones({ migrationsDir, baseListPath, duplicadasPath });
      assert.equal(res.ok, false);
      assert.ok(res.errores.some((e) => e.includes('20261128000001_retroactiva.sql')));
      assert.ok(res.errores.some((e) => e.includes('20261202000001_igual_a_base.sql')));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rechaza nombres inválidos y migraciones históricas faltantes o renombradas', () => {
    const { dir, migrationsDir, baseListPath, duplicadasPath } = crearEntornoTemporal();
    try {
      fs.unlinkSync(path.join(migrationsDir, '20261119000000_init.sql'));
      fs.writeFileSync(path.join(migrationsDir, '20261205_corta.sql'), 'SELECT 1;\n', 'utf8');
      fs.writeFileSync(path.join(migrationsDir, '20261205000001_Mayusculas.sql'), 'SELECT 1;\n', 'utf8');
      fs.writeFileSync(path.join(migrationsDir, '20261205000002_con-guion.sql'), 'SELECT 1;\n', 'utf8');

      const res = verificarMigraciones({ migrationsDir, baseListPath, duplicadasPath });
      assert.equal(res.ok, false);
      assert.ok(res.errores.some((e) => e.includes('20261119000000_init.sql')));
      assert.ok(res.errores.some((e) => e.includes('20261205_corta.sql')));
      assert.ok(res.errores.some((e) => e.includes('20261205000001_Mayusculas.sql')));
      assert.ok(res.errores.some((e) => e.includes('20261205000002_con-guion.sql')));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('detecta archivos modificados, eliminados o renombrados en git diff --name-status y permite agregados (A)', () => {
    const { dir, migrationsDir, baseListPath, duplicadasPath } = crearEntornoTemporal();
    try {
      // Solo archivo agregado (A) -> permitido
      const ok = verificarMigraciones({
        migrationsDir,
        baseListPath,
        duplicadasPath,
        baseRef: 'main',
        repoRoot: dir,
        gitDiffRunner: () => 'A\tmigrations/20261205000001_nueva.sql\n',
      });
      assert.equal(ok.ok, true);

      // Archivo modificado (M), eliminado (D) o renombrado (R100) -> rechazado
      const fallo = verificarMigraciones({
        migrationsDir,
        baseListPath,
        duplicadasPath,
        baseRef: 'main',
        repoRoot: dir,
        gitDiffRunner: () =>
          [
            'M\tmigrations/20261119000000_init.sql',
            'D\tmigrations/20261202000001_telefono_referencia_pedido.sql',
            'R100\tmigrations/a.sql\tmigrations/b.sql',
          ].join('\n'),
      });
      assert.equal(fallo.ok, false);
      assert.equal(fallo.errores.length, 3);
      assert.ok(fallo.errores.some((e) => e.includes('(M)')));
      assert.ok(fallo.errores.some((e) => e.includes('(D)')));
      assert.ok(fallo.errores.some((e) => e.includes('(R100)')));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
