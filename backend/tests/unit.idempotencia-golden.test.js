const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { calcularHuellaPedido } = require('../src/services/checkout.service');
const {
  calcularHuellaCreacion,
  calcularHuellaLiquidacion,
} = require('../src/services/domicilios.service');
const { calcularHuellaPublica } = require('../src/services/public-pedidos.service');

/**
 * Pruebas GOLDEN de las 4 huellas de idempotencia del sistema.
 * Garantizan que ninguna refactorización ni campo opcional nuevo (p. ej. totalEsperado)
 * altere las entradas ni el hash SHA-256 calculado para peticiones existentes.
 */
describe('Pruebas golden de huellas de idempotencia (SHA-256 inmutable)', () => {
  it('calcularHuellaPedido (Checkout) mantiene hashes exactos e ignora campos opcionales externos', () => {
    const baseEfectivo = {
      tipoServicio: 'MOSTRADOR',
      metodoPago: 'EFECTIVO',
      montoRecibido: 100,
      items: [
        { platilloId: 2, cantidad: 1 },
        { platilloId: 1, cantidad: 2 },
      ],
    };
    const hashEfectivo = calcularHuellaPedido(baseEfectivo);
    assert.equal(
      hashEfectivo,
      '431e01631f7320b3020d9362213d8b8e8d68d1d64568aa95a6c9226773c7845d',
    );
    assert.equal(
      calcularHuellaPedido({ ...baseEfectivo, totalEsperado: 999.99 }),
      hashEfectivo,
    );

    const baseCortesiaPapas = {
      tipoServicio: 'MESA',
      mesaId: 3,
      metodoPago: 'TARJETA',
      referenciaPago: 'AUTH-99',
      cortesia: { motivo: 'Cliente frecuente' },
      items: [
        { platilloId: 10, cantidad: 2, cantidadCortesia: 1, tipoPapas: 'PAPOTAS' },
        { platilloId: 24, cantidad: 1, esBebidaCombo: true },
      ],
    };
    assert.equal(
      calcularHuellaPedido(baseCortesiaPapas),
      '2b9ddebafce783ab054c858babd2fce8630feee6957868d1e4255f33b7d2b176',
    );
  });

  it('calcularHuellaCreacion (Domicilios POS) mantiene hash exacto e ignora totalEsperado', () => {
    const entrada = {
      zonaEntregaId: 2,
      modalidadPago: 'CONTRA_ENTREGA',
      metodoPago: 'EFECTIVO',
      cliente: { telefono: '5511-2233' },
      direccionNueva: { direccion: '5a Av 10-20 Zona 10' },
      items: [
        { platilloId: 10, cantidad: 1, notas: ' Sin cebolla ', tipoPapas: 'PAPOTAS' },
        { platilloId: 24, cantidad: 1, esBebidaCombo: true },
      ],
    };
    const hash = calcularHuellaCreacion(7, entrada);
    assert.equal(
      hash,
      '65a319e1ff430a9cd3d06dba77220255ab1774d2901efbeb0c937ca9df4aebbb',
    );
    assert.equal(
      calcularHuellaCreacion(7, { ...entrada, totalEsperado: 120.5 }),
      hash,
    );
  });

  it('calcularHuellaPublica (Portal Público) mantiene hash exacto e ignora totalEsperado', () => {
    const entrada = {
      tipoEntrega: 'DELIVERY',
      zonaEntregaId: 2,
      cliente: { telefono: '+502 5511-2233' },
      direccion: ' 5a Av 10-20 Zona 10 ',
      metodoPagoEsperado: 'EFECTIVO',
      items: [{ platilloId: 10, cantidad: 2, notas: ' Bien cocido ' }],
    };
    const hash = calcularHuellaPublica(1, entrada);
    assert.equal(
      hash,
      'e0e24d6bc600ed40a22b6689850384067d4cc913c576949cbbd68f40a60da27e',
    );
    assert.equal(
      calcularHuellaPublica(1, { ...entrada, totalEsperado: 215 }),
      hash,
    );
    const conReferencia = { ...entrada, cliente: { ...entrada.cliente, telefonoReferencia: '55987654' } };
    const hashConReferencia = calcularHuellaPublica(1, conReferencia);
    assert.notEqual(hashConReferencia, hash);
    assert.equal(calcularHuellaPublica(1, { ...conReferencia, totalEsperado: 215 }), hashConReferencia);
    assert.notEqual(calcularHuellaPublica(1, {
      ...entrada,
      cliente: { ...entrada.cliente, telefonoReferencia: '55987655' },
    }), hashConReferencia);
  });

  it('calcularHuellaLiquidacion (Liquidación domicilio) mantiene hashes exactos', () => {
    const hashEfectivo = calcularHuellaLiquidacion(42, {
      metodoPago: 'EFECTIVO',
      montoRecibidoRepartidor: 95.5,
      referenciaPago: '',
    });
    assert.equal(
      hashEfectivo,
      '1ce99e82541b946c2dc429e8cbd7a4ad6151ddeec5230e676d048d0341579a77',
    );

    const hashTarjeta = calcularHuellaLiquidacion(42, {
      metodoPago: 'TARJETA',
      montoRecibidoRepartidor: 95.5,
      referenciaPago: ' VOUCHER-123 ',
    });
    assert.equal(
      hashTarjeta,
      '4ae3dac2fbbdd4173ddfe13202a16cae63fe94229fa31c4f7e08ef5a05371908',
    );
  });
});
