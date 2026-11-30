const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const {
  REGLAS_PERSONALIZACION,
  TIPOS_PAPAS,
  calcularPrecioBebidaCombo,
  clasificarBebidaCombo,
  platilloTienePapas,
  resolverPrecioYNotasItem,
  validarCupoBebidasCombo,
} = require('../src/shared/utils/personalizacionPlatillo');

const ALITAS = {
  id: 10,
  nombre: 'Alitas a la barbacoa con papas',
  categoria: { id: 1, nombre: 'BX · Empanizados y alitas' },
  receta: [{ ingrediente: { nombre: 'Papas para freír' } }],
};

const HORCHATA = {
  id: 24,
  nombre: 'Horchata',
  categoria: { id: 5, nombre: 'BX · Bebidas naturales' },
  receta: [],
};

const COCA_LATA = {
  id: 29,
  nombre: 'Coca-Cola lata',
  categoria: { id: 6, nombre: 'BX · Gaseosas y agua' },
  receta: [],
};

const AGUA_PET = {
  id: 31,
  nombre: 'Agua pura PET 500 ml',
  categoria: { id: 6, nombre: 'BX · Gaseosas y agua' },
  receta: [],
};

describe('Personalización de platillos (Papas + Combos con bebida)', () => {
  it('detecta platillos con papas y clasifica bebidas naturales vs gaseosas', () => {
    assert.equal(platilloTienePapas(ALITAS), true);
    assert.equal(platilloTienePapas(HORCHATA), false);
    assert.equal(clasificarBebidaCombo(HORCHATA), 'NATURAL');
    assert.equal(clasificarBebidaCombo(COCA_LATA), 'GASEOSA');
    assert.equal(clasificarBebidaCombo(ALITAS), null);
  });

  it('aplica A la francesa sin recargo y Papotas con +Q6.00 y notas estructuradas', () => {
    const francesa = resolverPrecioYNotasItem({
      item: { platilloId: 10, cantidad: 1, tipoPapas: TIPOS_PAPAS.FRANCESA, notas: 'Bien doradas' },
      platillo: ALITAS,
      precioBase: 90,
    });
    assert.equal(francesa.precioUnitario, 90);
    assert.equal(francesa.notas, 'Papas: A la francesa | Bien doradas');

    const papotas = resolverPrecioYNotasItem({
      item: { platilloId: 10, cantidad: 1, tipoPapas: TIPOS_PAPAS.PAPOTAS },
      platillo: ALITAS,
      precioBase: 90,
    });
    assert.equal(papotas.precioUnitario, 90 + REGLAS_PERSONALIZACION.EXTRA_PAPOTAS_Q);
    assert.equal(papotas.notas, 'Papas: Papotas (+Q 6.00)');
  });

  it('calcula precios de combo siempre menores al precio individual (Natural Q10 vs Q15, Gaseosa Q8 vs Q12, Agua Q6 vs Q8)', () => {
    assert.equal(calcularPrecioBebidaCombo(15, 'NATURAL'), 10);
    assert.equal(calcularPrecioBebidaCombo(12, 'GASEOSA'), 8);
    assert.equal(calcularPrecioBebidaCombo(10, 'GASEOSA'), 8);
    assert.equal(calcularPrecioBebidaCombo(8, 'GASEOSA'), 6);

    const comboNatural = resolverPrecioYNotasItem({
      item: { platilloId: 24, cantidad: 1, esBebidaCombo: true },
      platillo: HORCHATA,
      precioBase: 15,
    });
    assert.equal(comboNatural.precioUnitario, 10);
    assert.equal(comboNatural.notas, '[COMBO] Bebida natural en combo (ahorro Q 5.00)');

    const comboGaseosa = resolverPrecioYNotasItem({
      item: { platilloId: 29, cantidad: 1, esBebidaCombo: true },
      platillo: COCA_LATA,
      precioBase: 12,
    });
    assert.equal(comboGaseosa.precioUnitario, 8);
    assert.equal(comboGaseosa.notas, '[COMBO] Gaseosa en combo (ahorro Q 4.00)');
  });

  it('impide fraude de bebidas a precio combo sin platillo principal suficiente', () => {
    const mapa = new Map([
      [10, ALITAS],
      [24, HORCHATA],
      [31, AGUA_PET],
    ]);

    assert.doesNotThrow(() =>
      validarCupoBebidasCombo(
        [
          { platilloId: 10, cantidad: 1 },
          { platilloId: 24, cantidad: 1, esBebidaCombo: true },
        ],
        mapa,
      ),
    );

    assert.throws(
      () =>
        validarCupoBebidasCombo(
          [
            { platilloId: 10, cantidad: 1 },
            { platilloId: 24, cantidad: 2, esBebidaCombo: true },
          ],
          mapa,
        ),
      /al menos un platillo principal/,
    );

    assert.throws(
      () => validarCupoBebidasCombo([{ platilloId: 24, cantidad: 1, esBebidaCombo: true }], mapa),
      /al menos un platillo principal/,
    );
  });
});
