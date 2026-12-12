const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');

const { connectDatabase, disconnectDatabase, sequelize } = require('../src/config/database');
const { env } = require('../src/config/env');
const {
  Categoria,
  EstadoPedidoDomicilio,
  Ingrediente,
  MetodoPago,
  ModalidadPagoDomicilio,
  Platillo,
  RecetaIngrediente,
  Rol,
  Sucursal,
  TipoServicio,
  Usuario,
} = require('../src/models');
const { CajaService } = require('../src/services/caja.service');
const { CheckoutService } = require('../src/services/checkout.service');
const { DomiciliosService } = require('../src/services/domicilios.service');
const { obtenerPermisosEfectivos } = require('../src/services/permisos.service');
const { ZonasEntregaService } = require('../src/services/zonas-entrega.service');

/**
 * Regresión del deadlock venta de mostrador + pedido a cocina (revisión QA 2026-12).
 * Antes: 2 ventas + 1 NUEVO→EN_PREPARACION simultáneos sobre el mismo ingrediente
 * provocaban 40P01 en 5 de 5 intentos (caja FOR UPDATE vs FOR KEY SHARE de las FK).
 * Ahora la caja se bloquea con FOR NO KEY UPDATE y las tres operaciones deben completar.
 */
const CLIENT_META = { ipAddress: '127.0.0.1', userAgent: 'qa-concurrencia-suite/1.0' };
const RUN_TAG = `${Date.now().toString(36).slice(-5)}${crypto.randomBytes(2).toString('hex')}`.toUpperCase();
const RONDAS = 5;

describe('Concurrencia: venta de mostrador + pedido a cocina sin deadlocks', () => {
  const originalEnableDelivery = env.ENABLE_DELIVERY;
  let sucursal;
  let platillo;
  let zona;
  let admin;
  let cajero;
  let chef;
  const usuariosCreados = [];

  async function crearUsuario(sufijo, rol) {
    const u = await Usuario.create({
      sucursalId: sucursal.id,
      rolId: rol.id,
      nombreCompleto: `QA Conc ${sufijo} ${RUN_TAG}`,
      username: `qa_conc_${sufijo}_${RUN_TAG}`.toLowerCase(),
      email: `qa_conc_${sufijo}_${RUN_TAG}@pos.local`.toLowerCase(),
      passwordHash: await bcrypt.hash('QaConcurrencia2026!', 8),
      activo: true,
    });
    usuariosCreados.push(u.id);
    const permisos = await obtenerPermisosEfectivos(u.id, rol.id);
    return {
      id: u.id,
      username: u.username,
      nombreCompleto: u.nombreCompleto,
      sucursalId: sucursal.id,
      rolId: rol.id,
      rolCodigo: rol.codigo,
      permisos,
    };
  }

  async function deadlocksActuales() {
    const [[fila]] = await sequelize.query(
      'SELECT deadlocks::int AS n FROM pg_stat_database WHERE datname = current_database()',
    );
    return fila.n;
  }

  before(async () => {
    await connectDatabase();
    env.ENABLE_DELIVERY = true;
    sucursal = await Sucursal.create({
      codigo: `QA-CC-${RUN_TAG}`.slice(0, 20),
      nombre: `Sucursal QA Concurrencia ${RUN_TAG}`,
      nit: '10482931-4',
      direccion: 'Zona 10, Ciudad de Guatemala',
      serieFactura: `CC${RUN_TAG.slice(-3)}`,
      activa: true,
    });
    const [rolAdmin, rolCajero, rolChef] = await Promise.all([
      Rol.findOne({ where: { codigo: env.ADMIN_ROLE_CODE, activo: true } }),
      Rol.findOne({ where: { codigo: 'CAJERO', activo: true } }),
      Rol.findOne({ where: { codigo: 'CHEF', activo: true } }),
    ]);
    admin = await crearUsuario('adm', rolAdmin);
    cajero = await crearUsuario('caj', rolCajero);
    chef = await crearUsuario('chf', rolChef);

    const categoria = await Categoria.create({ sucursalId: sucursal.id, nombre: `Cat Conc ${RUN_TAG}`, orden: 1 });
    const ingrediente = await Ingrediente.create({
      sucursalId: sucursal.id,
      codigo: `ING-CC-${RUN_TAG}`.slice(0, 30),
      nombre: `Insumo compartido ${RUN_TAG}`,
      stockActualOz: 10000,
      stockMinimoOz: 10,
      costoPromedioOz: 1,
      activo: true,
    });
    platillo = await Platillo.create({
      sucursalId: sucursal.id,
      categoriaId: categoria.id,
      sku: `SKU-CC-${RUN_TAG}`.slice(0, 30),
      nombre: `Platillo Conc ${RUN_TAG}`,
      precioVenta: 60,
      disponible: true,
      activo: true,
    });
    await RecetaIngrediente.create({ platilloId: platillo.id, ingredienteId: ingrediente.id, cantidadOz: 2 });
    zona = await ZonasEntregaService.crear(
      admin,
      { nombre: `Zona CC ${RUN_TAG}`, costoEnvio: 10, tiempoEstimadoMin: 25, pedidoMinimo: 0 },
      CLIENT_META,
    );
    await CajaService.abrirCaja(admin, { montoInicial: 500, observaciones: 'Turno QA concurrencia' }, CLIENT_META);
  });

  after(async () => {
    env.ENABLE_DELIVERY = originalEnableDelivery;
    if (usuariosCreados.length > 0) {
      await Usuario.update({ activo: false }, { where: { id: usuariosCreados } }).catch(() => { });
    }
    if (sucursal) await Sucursal.update({ activa: false }, { where: { id: sucursal.id } }).catch(() => { });
    await disconnectDatabase();
  });

  it(`completa 2 ventas + 1 paso a EN_PREPARACION simultáneos en ${RONDAS} rondas sin 409 ni deadlocks`, async () => {
    const deadlocksAntes = await deadlocksActuales();
    for (let ronda = 0; ronda < RONDAS; ronda++) {
      const { pedido } = await DomiciliosService.crearPedido(
        cajero,
        {
          idempotencyKey: crypto.randomUUID(),
          zonaEntregaId: zona.id,
          modalidadPago: ModalidadPagoDomicilio.CONTRA_ENTREGA,
          metodoPago: MetodoPago.EFECTIVO,
          cliente: { nombre: 'Cliente Concurrencia', telefono: '5500-1234' },
          direccionNueva: { direccion: '6a Av 1-10 Zona 10' },
          items: [{ platilloId: platillo.id, cantidad: 1 }],
        },
        CLIENT_META,
      );
      const venta = () => CheckoutService.confirmarVenta(
        cajero,
        {
          idempotencyKey: crypto.randomUUID(),
          tipoServicio: TipoServicio.MOSTRADOR,
          metodoPago: MetodoPago.EFECTIVO,
          montoRecibido: 60,
          items: [{ platilloId: platillo.id, cantidad: 1 }],
        },
        CLIENT_META,
      );
      const resultados = await Promise.allSettled([
        venta(),
        venta(),
        DomiciliosService.actualizarEstado(
          chef,
          pedido.id,
          { estadoNuevo: EstadoPedidoDomicilio.EN_PREPARACION },
          CLIENT_META,
        ),
      ]);
      const fallidas = resultados.filter((r) => r.status === 'rejected').map((r) => r.reason?.message);
      assert.deepEqual(fallidas, [], `Ronda ${ronda + 1}: operaciones rechazadas`);
    }
    assert.equal(await deadlocksActuales(), deadlocksAntes, 'PostgreSQL registró deadlocks nuevos');
  });
});
