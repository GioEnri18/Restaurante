const test = require('node:test');
const assert = require('node:assert/strict');
const {
  generarEscPosFactura,
  generarEscPosComandaCocina,
  generarEscPosEntrega,
} = require('../src/escpos');

const TICKET_PERSONALIZADO = {
  sucursal: {
    nombre: 'Burguer Xtreme',
    nit: '10482931-4',
    direccion: 'Zona 10, Guatemala',
    telefono: '2367-8900',
  },
  factura: {
    numeroCompleto: 'A-000105',
    clienteNombre: 'Consumidor Final',
    clienteNit: 'CF',
    subtotalSinIva: 94.64,
    ivaMonto: 11.36,
    total: 106,
    estado: 'EMITIDA',
    reimpresionesCount: 0,
    createdAt: '2026-11-30T01:30:00.000Z',
  },
  comanda: {
    numeroComanda: 'CMD-00105',
    tipoServicio: 'MOSTRADOR',
    createdAt: '2026-11-30T01:30:00.000Z',
  },
  entrega: {
    numeroPedido: 'DOM-00015',
    modalidadPago: 'CONTRA_ENTREGA',
    clienteNombre: 'Ana Pérez',
    clienteTelefono: '5512-3456',
    zonaNombre: 'Zona 10',
    direccion: '5a Ave 10-20',
    costoEnvio: 15,
    total: 121,
  },
  venta: {
    tipoServicio: 'MOSTRADOR',
    metodoPago: 'EFECTIVO',
    montoRecibido: 110,
    cambio: 4,
    cajeroNombre: 'Caja 1',
    detalles: [
      {
        id: 1,
        nombrePlatillo: 'Alitas a la barbacoa con papas',
        cantidad: 1,
        precioUnitario: 96,
        subtotal: 96,
        notas: 'Papas: Papotas (+Q 6.00) | Sin cebolla',
      },
      {
        id: 2,
        nombrePlatillo: 'Horchata',
        cantidad: 1,
        precioUnitario: 10,
        subtotal: 10,
        notas: '[COMBO] Bebida natural en combo (ahorro Q 5.00)',
      },
    ],
  },
};

test('ESC/POS imprime cambios de papas y bebidas en combo tabulados en Factura, Comanda y Entrega', () => {
  const facturaTexto = generarEscPosFactura(TICKET_PERSONALIZADO).toString('latin1');
  assert.match(facturaTexto, /1x Alitas a la barbacoa con papas/);
  assert.match(facturaTexto, /  \xaf Papas: Papotas \(\+Q 6\.00\)/);
  assert.match(facturaTexto, /  \xaf NOTA: Sin cebolla/);
  assert.match(facturaTexto, /  \xaf \[Combo\] 1x Horchata/);
  assert.match(facturaTexto, /    \xaf Bebida natural en combo \(ahorro Q 5\.00\)/);

  const comandaTexto = generarEscPosComandaCocina(TICKET_PERSONALIZADO).toString('latin1');
  assert.match(comandaTexto, /\[1\] Alitas a la barbacoa con papas/);
  assert.match(comandaTexto, /   > Papas: Papotas \(\+Q 6\.00\)/);
  assert.match(comandaTexto, /   > \[COMBO\] \[1\] Horchata/);

  const entregaTexto = generarEscPosEntrega(TICKET_PERSONALIZADO).toString('latin1');
  assert.match(entregaTexto, /   > Papas: Papotas \(\+Q 6\.00\)/);
  assert.match(entregaTexto, /   > \[Combo\] 1x Horchata/);
});
