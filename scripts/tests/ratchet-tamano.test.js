const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { describe, it } = require('node:test');

const {
  bajarBaseline,
  evaluarTamano,
  guardarBaseline,
  recolectarArchivosFuente,
} = require('../ratchet-tamano');

const SCRIPT_PATH = path.resolve(__dirname, '..', 'ratchet-tamano.js');

function crearLineas(cantidad) {
  return Array.from({ length: cantidad }, (_, i) => `const linea${i + 1} = ${i + 1};`).join('\n');
}

function escribirArchivo(rootDir, relPath, lineas) {
  const full = path.join(rootDir, ...relPath.split('/'));
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, crearLineas(lineas), 'utf8');
}

function crearEntornoTemporal() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-ratchet-'));
  escribirArchivo(dir, 'backend/src/services/grande.service.js', 520);
  escribirArchivo(dir, 'frontend/src/ui/pages/Vista.tsx', 450);
  escribirArchivo(dir, 'print-agent/src/server.js', 180);
  // Archivos excluidos que pueden superar 400 líneas sin afectar el ratchet
  escribirArchivo(dir, 'backend/src/database/migrations/20261119000000_init.js', 700);
  escribirArchivo(dir, 'backend/src/database/seed.js', 600);
  escribirArchivo(dir, 'frontend/src/test/Vista.test.tsx', 650);

  const baselinePath = path.join(dir, 'tamano-baseline.json');
  const actuales = recolectarArchivosFuente(dir);
  guardarBaseline(baselinePath, actuales);
  return { dir, baselinePath };
}

describe('scripts/ratchet-tamano.js', () => {
  it('excluye migraciones, seeds y frontend/src/test y acepta el estado base inicial', () => {
    const { dir, baselinePath } = crearEntornoTemporal();
    try {
      const res = evaluarTamano({ rootDir: dir, baselinePath });
      assert.equal(res.ok, true);
      assert.deepEqual(Object.keys(res.actuales).sort(), [
        'backend/src/services/grande.service.js',
        'frontend/src/ui/pages/Vista.tsx',
        'print-agent/src/server.js',
      ]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rechaza cualquier crecimiento de un archivo en la línea base e informa cuánto creció', () => {
    const { dir, baselinePath } = crearEntornoTemporal();
    try {
      escribirArchivo(dir, 'backend/src/services/grande.service.js', 525);
      const res = evaluarTamano({ rootDir: dir, baselinePath });
      assert.equal(res.ok, false);
      assert.equal(res.infracciones.length, 1);
      assert.deepEqual(res.infracciones[0], {
        ruta: 'backend/src/services/grande.service.js',
        actual: 525,
        limite: 520,
        crecimiento: 5,
        tipo: 'CRECIO_BASE',
      });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('acepta archivos nuevos <= 400 líneas y rechaza archivos nuevos > 400 líneas', () => {
    const { dir, baselinePath } = crearEntornoTemporal();
    try {
      escribirArchivo(dir, 'backend/src/services/nuevo-ok.js', 400);
      assert.equal(evaluarTamano({ rootDir: dir, baselinePath }).ok, true);

      escribirArchivo(dir, 'frontend/src/ui/pages/NuevoGrande.tsx', 401);
      const res = evaluarTamano({ rootDir: dir, baselinePath });
      assert.equal(res.ok, false);
      assert.equal(res.infracciones[0].tipo, 'NUEVO_EXCEDE_LIMITE');
      assert.equal(res.infracciones[0].crecimiento, 1);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('--bajar reduce la línea base cuando un archivo se achica y se niega a subir ningún límite', () => {
    const { dir, baselinePath } = crearEntornoTemporal();
    try {
      // 1. Si un archivo creció, --bajar debe fallar y dejar el archivo baseline intacto
      escribirArchivo(dir, 'print-agent/src/server.js', 210);
      const fallo = bajarBaseline({ rootDir: dir, baselinePath });
      assert.equal(fallo.ok, false);
      assert.equal(fallo.actualizado, false);
      assert.equal(JSON.parse(fs.readFileSync(baselinePath, 'utf8'))['print-agent/src/server.js'], 180);

      // 2. Si se reduce un archivo y se elimina otro, --bajar actualiza solo hacia abajo
      escribirArchivo(dir, 'print-agent/src/server.js', 150);
      fs.unlinkSync(path.join(dir, 'frontend', 'src', 'ui', 'pages', 'Vista.tsx'));
      const ok = bajarBaseline({ rootDir: dir, baselinePath });
      assert.equal(ok.ok, true);
      assert.equal(ok.actualizado, true);

      const guardada = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
      assert.equal(guardada['print-agent/src/server.js'], 150);
      assert.equal(guardada['backend/src/services/grande.service.js'], 520);
      assert.equal('frontend/src/ui/pages/Vista.tsx' in guardada, false);

      // 3. Ejecución por CLI con código 0 cuando está al día
      const salida = execFileSync(
        process.execPath,
        [SCRIPT_PATH, '--root', dir, '--baseline', baselinePath],
        { encoding: 'utf8' },
      );
      assert.match(salida, /Guardarraíl de tamaño OK/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
