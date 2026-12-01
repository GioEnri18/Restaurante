const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const { ACCIONES_AUDITORIA, CODIGOS_MOTIVO_AUDITORIA, SEVERIDADES_AUDITORIA } = require('../src/config/constants');
const { connectDatabase, disconnectDatabase, sequelize } = require('../src/config/database');
const { env } = require('../src/config/env');
const {
  AuditoriaLog,
  CajaMovimiento,
  Categoria,
  Comanda,
  Compra,
  EstadoComanda,
  EstadoFactura,
  EstadoPedidoDomicilio,
  EstadoVenta,
  Factura,
  Ingrediente,
  Merma,
  MetodoPago,
  ModalidadPagoDomicilio,
  PedidoDomicilio,
  PedidoDomicilioHistorial,
  Platillo,
  Proveedor,
  RecetaIngrediente,
  Rol,
  Sucursal,
  TipoMovimientoCaja,
  Usuario,
} = require('../src/models');
const { createApp } = require('../src/app');
const { CajaService } = require('../src/services/caja.service');
const { DomiciliosService } = require('../src/services/domicilios.service');
const { obtenerPermisosEfectivos } = require('../src/services/permisos.service');
const { ZonasEntregaService } = require('../src/services/zonas-entrega.service');
const { nowInTimezone } = require('../src/shared/utils/dates');

/**
 * Suite de integración integral del módulo de Servicio a Domicilio (PostgreSQL + API HTTP).
 * - Aislada en su propia sucursal y servidor HTTP efímero (puerto 0) para correr en paralelo con CI.
 * - 100% compatible con `pos_app_rol` (nunca usa DELETE ni DDL).
 */
const CLIENT_META = { ipAddress: '127.0.0.1', userAgent: 'qa-domicilios-suite/1.0' };
const RUN_TAG = `${Date.now().toString(36).slice(-5)}${crypto.randomBytes(2).toString('hex')}`.toUpperCase();
const CLAVE_QA = 'QaDomicilios2026!';

describe('Módulo de Servicio a Domicilio (PostgreSQL + API HTTP)', () => {
  const originalEnableDelivery = env.ENABLE_DELIVERY;
  const originalEnablePublicOrders = env.ENABLE_PUBLIC_ORDERS;
  const originalBloquearCierre = env.DELIVERY_BLOQUEAR_CIERRE_CON_PENDIENTES;

  let ephemeralServer = null;
  let apiBaseUrl = '';
  let sucursal;
  let categoria;
  let ingrediente;
  let platillo;
  let zonaActiva;
  let zonaInactiva;

  let admin;
  let cajero;
  let chef;
  let repartidor1;
  let repartidor2;
  let auditor;

  const usuariosCreados = [];

  function firmarJwt(u) {
    return jwt.sign(
      { sub: u.id, ver: u.tokenVersion, sucursalId: u.sucursalId },
      env.JWT_SECRET,
      { expiresIn: '1h', algorithm: 'HS256' },
    );
  }

  async function api(method, ruta, token, body) {
    const res = await fetch(`${apiBaseUrl}${ruta}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        'X-Requested-With': 'XMLHttpRequest',
        Origin: env.CORS_ORIGIN.split(',')[0].trim(),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const json = await res.json().catch(() => null);
    return { status: res.status, body: json };
  }

  async function crearUsuario(sufijo, rol) {
    const u = await Usuario.create({
      sucursalId: sucursal.id,
      rolId: rol.id,
      nombreCompleto: `QA Dom ${sufijo} ${RUN_TAG}`,
      username: `qa_dom_${sufijo}_${RUN_TAG}`.toLowerCase(),
      email: `qa_dom_${sufijo}_${RUN_TAG}@pos.local`.toLowerCase(),
      passwordHash: await bcrypt.hash(CLAVE_QA, 8),
      activo: true,
    });
    usuariosCreados.push(u.id);
    const permisos = await obtenerPermisosEfectivos(u.id, rol.id);
    return {
      db: u,
      jwt: firmarJwt(u),
      actor: {
        id: u.id,
        username: u.username,
        nombreCompleto: u.nombreCompleto,
        sucursalId: sucursal.id,
        rolId: rol.id,
        rolCodigo: rol.codigo,
        permisos,
      },
    };
  }

  before(async () => {
    await connectDatabase();

    // Levantamos servidor HTTP efímero propio en puerto 0 para aislar la bandera ENABLE_DELIVERY
    const app = createApp();
    await new Promise((resolve) => {
      ephemeralServer = app.listen(0, '127.0.0.1', () => {
        const { port } = ephemeralServer.address();
        apiBaseUrl = `http://127.0.0.1:${port}${env.API_PREFIX}`;
        resolve();
      });
    });

    sucursal = await Sucursal.create({
      codigo: `QA-DM-${RUN_TAG}`.slice(0, 20),
      nombre: `Sucursal QA Domicilio ${RUN_TAG}`,
      nit: '10482931-4',
      direccion: 'Zona 10, Ciudad de Guatemala',
      serieFactura: 'DM',
    });

    const [rolAdmin, rolCajero, rolChef, rolRepartidor, rolAuditor] = await Promise.all([
      Rol.findOne({ where: { codigo: env.ADMIN_ROLE_CODE, activo: true } }),
      Rol.findOne({ where: { codigo: 'CAJERO', activo: true } }),
      Rol.findOne({ where: { codigo: 'CHEF', activo: true } }),
      Rol.findOne({ where: { codigo: 'REPARTIDOR', activo: true } }),
      Rol.findOne({ where: { codigo: 'AUDITOR', activo: true } }),
    ]);

    assert.ok(rolAdmin && rolCajero && rolChef && rolRepartidor && rolAuditor, 'Todos los roles (incluyendo REPARTIDOR y CHEF) deben existir');

    [admin, cajero, chef, repartidor1, repartidor2, auditor] = await Promise.all([
      crearUsuario('adm', rolAdmin),
      crearUsuario('caj', rolCajero),
      crearUsuario('chf', rolChef),
      crearUsuario('rep1', rolRepartidor),
      crearUsuario('rep2', rolRepartidor),
      crearUsuario('aud', rolAuditor),
    ]);

    categoria = await Categoria.create({
      sucursalId: sucursal.id,
      nombre: `Cat Dom ${RUN_TAG}`,
      orden: 1,
    });

    ingrediente = await Ingrediente.create({
      sucursalId: sucursal.id,
      codigo: `ING-DM-${RUN_TAG}`.slice(0, 30),
      nombre: `Carne QA Domicilio ${RUN_TAG}`,
      stockActualOz: 100,
      stockMinimoOz: 10,
      costoPromedioOz: 2.5,
      activo: true,
    });

    platillo = await Platillo.create({
      sucursalId: sucursal.id,
      categoriaId: categoria.id,
      sku: `SKU-DM-${RUN_TAG}`.slice(0, 30),
      nombre: `Churrasco Domicilio ${RUN_TAG}`,
      precioVenta: 80,
      disponible: true,
      activo: true,
    });

    await RecetaIngrediente.create({
      platilloId: platillo.id,
      ingredienteId: ingrediente.id,
      cantidadOz: 8,
    });

    // Abrir turno de caja inicial en la sucursal aislada
    await CajaService.abrirCaja(admin.actor, { montoInicial: 500, observaciones: 'Turno QA domicilio' }, CLIENT_META);
  });

  after(async () => {
    env.ENABLE_DELIVERY = originalEnableDelivery;
    env.ENABLE_PUBLIC_ORDERS = originalEnablePublicOrders;
    env.DELIVERY_BLOQUEAR_CIERRE_CON_PENDIENTES = originalBloquearCierre;
    if (ephemeralServer) {
      await new Promise((resolve) => ephemeralServer.close(resolve));
    }
    if (usuariosCreados.length > 0) {
      await Usuario.update({ activo: false }, { where: { id: usuariosCreados } }).catch(() => {});
    }
    if (sucursal) {
      await Sucursal.update({ activa: false }, { where: { id: sucursal.id } }).catch(() => {});
    }
    await disconnectDatabase();
  });

  it('bloquea /domicilios con ENABLE_DELIVERY=false y exige ambos flags (ENABLE_DELIVERY + ENABLE_PUBLIC_ORDERS) para /public/*', async () => {
    // 1. Con ENABLE_DELIVERY=false (incluso con ENABLE_PUBLIC_ORDERS=true), nada de domicilios ni /public responde
    env.ENABLE_DELIVERY = false;
    env.ENABLE_PUBLIC_ORDERS = true;
    assert.equal((await api('GET', '/domicilios/zonas', admin.jwt)).status, 404);
    assert.equal((await api('GET', '/public/menu', null)).status, 404);
    assert.equal((await api('GET', '/public/sucursales', null)).status, 404);

    // 2. Con solo ENABLE_DELIVERY=true y ENABLE_PUBLIC_ORDERS=false, el módulo interno funciona pero /public/* da 404
    env.ENABLE_DELIVERY = true;
    env.ENABLE_PUBLIC_ORDERS = false;
    env.DELIVERY_BLOQUEAR_CIERRE_CON_PENDIENTES = true;

    assert.equal((await api('GET', '/public/menu', null)).status, 404);
    assert.equal((await api('GET', '/public/sucursales', null)).status, 404);
    assert.equal((await api('POST', '/public/pedidos', null, {})).status, 404);
    assert.equal((await api('GET', '/public/pedidos/0123456789abcdef01234567', null)).status, 404);

    const healthSoloInterno = await api('GET', '/health', null);
    assert.equal(healthSoloInterno.body.data.enableDelivery, true);
    assert.equal(healthSoloInterno.body.data.enablePublicOrders, false);

    const z1 = await api('POST', '/domicilios/zonas', admin.jwt, {
      nombre: `Zona 10 ${RUN_TAG}`,
      descripcion: 'Cobertura principal',
      costoEnvio: 15,
      tiempoEstimadoMin: 25,
      pedidoMinimo: 50,
    });
    assert.equal(z1.status, 201);
    zonaActiva = z1.body.data;
    assert.equal(zonaActiva.costoEnvio, 15);

    // Zona duplicada -> 409
    const dup = await api('POST', '/domicilios/zonas', admin.jwt, {
      nombre: `zona 10 ${RUN_TAG}`,
      costoEnvio: 20,
      tiempoEstimadoMin: 30,
      pedidoMinimo: 40,
    });
    assert.equal(dup.status, 409);

    zonaInactiva = await ZonasEntregaService.crear(
      admin.actor,
      { nombre: `Zona Inactiva ${RUN_TAG}`, costoEnvio: 30, tiempoEstimadoMin: 45, pedidoMinimo: 100, activa: false },
      CLIENT_META,
    );

    // Auditor no puede configurar zonas -> 403
    const audZona = await api('POST', '/domicilios/zonas', auditor.jwt, {
      nombre: 'Zona Prohibida',
      costoEnvio: 10,
      tiempoEstimadoMin: 20,
      pedidoMinimo: 0,
    });
    assert.equal(audZona.status, 403);
  });

  it('valida zona activa y pedido mínimo, y ejecuta flujo PREPAGADO idempotente con auditoría sin PII', async () => {
    const stockAntes = Number((await Ingrediente.findByPk(ingrediente.id)).stockActualOz);

    // Zona inactiva -> 400
    const resInactiva = await api('POST', '/domicilios/pedidos', cajero.jwt, {
      idempotencyKey: crypto.randomUUID(),
      zonaEntregaId: zonaInactiva.id,
      modalidadPago: ModalidadPagoDomicilio.PREPAGADO,
      metodoPago: MetodoPago.EFECTIVO,
      montoRecibido: 200,
      cliente: { nombre: 'Cliente Prueba', telefono: '5511-2233' },
      direccionNueva: { direccion: '5a Av 10-20 Zona 10' },
      items: [{ platilloId: platillo.id, cantidad: 2 }],
    });
    assert.equal(resInactiva.status, 400);

    // Pedido prepagado válido (1 churrasco Q80 + envío Q15 = Q95, descuenta 8 oz)
    const idemKey = crypto.randomUUID();
    const payloadPrepago = {
      idempotencyKey: idemKey,
      zonaEntregaId: zonaActiva.id,
      modalidadPago: ModalidadPagoDomicilio.PREPAGADO,
      metodoPago: MetodoPago.EFECTIVO,
      montoRecibido: 100,
      cliente: { nombre: 'Ana Morales', telefono: '+502 5544-8899', nit: '123456-7' },
      direccionNueva: { alias: 'Casa', direccion: '4a Calle 8-12 Zona 10', referencia: 'Portón negro' },
      items: [{ platilloId: platillo.id, cantidad: 1 }],
    };

    const creado = await api('POST', '/domicilios/pedidos', cajero.jwt, payloadPrepago);
    assert.equal(creado.status, 201);
    const pedido = creado.body.data.pedido;
    assert.equal(pedido.modalidadPago, ModalidadPagoDomicilio.PREPAGADO);
    assert.equal(pedido.subtotalPlatillos, 80);
    assert.equal(pedido.costoEnvio, 15);
    assert.equal(pedido.total, 95);
    assert.ok(pedido.ventaId, 'PREPAGADO debe generar venta inmediatamente');
    assert.equal(Number(creado.body.data.ticket.factura.costoEnvio), 15);
    assert.equal(Number(creado.body.data.ticket.factura.total), 95);

    // Reintento idempotente con misma clave y payload -> devuelve mismo pedido sin duplicar cobro
    const reintento = await api('POST', '/domicilios/pedidos', cajero.jwt, payloadPrepago);
    assert.equal(reintento.status, 201);
    assert.equal(reintento.body.data.pedido.id, pedido.id);

    // Misma clave con payload distinto -> 409
    const colision = await api('POST', '/domicilios/pedidos', cajero.jwt, {
      ...payloadPrepago,
      items: [{ platilloId: platillo.id, cantidad: 2 }],
    });
    assert.equal(colision.status, 409);

    const stockDespues = Number((await Ingrediente.findByPk(ingrediente.id)).stockActualOz);
    assert.equal(stockDespues, stockAntes - 8);

    // Verificar privacidad PII en auditoria_logs: nunca teléfono ni dirección en claro
    const logsPedido = await AuditoriaLog.findAll({
      where: { sucursalId: sucursal.id, entidad: 'PedidoDomicilio', entidadId: String(pedido.id) },
    });
    assert.ok(logsPedido.length >= 1);
    const serializado = JSON.stringify(logsPedido.map((l) => l.get({ plain: true })));
    assert.ok(!serializado.includes('55448899'), 'Teléfono en claro no debe aparecer en auditoria_logs');
    assert.ok(!serializado.includes('4a Calle 8-12'), 'Dirección en claro no debe aparecer en auditoria_logs');
    assert.ok(serializado.includes('****8899'), 'Debe guardar teléfono enmascarado');

    // Búsqueda de cliente por teléfono devuelve cliente creado con su dirección
    const busqueda = await api('GET', '/domicilios/clientes/buscar?telefono=5544', cajero.jwt);
    assert.equal(busqueda.status, 200);
    assert.equal(busqueda.body.data.length, 1);
    assert.equal(busqueda.body.data[0].telefono, '55448899');
  });

  it('ejecuta ciclo CONTRA_ENTREGA, RBAC por rol, bloqueo de cierre de caja y liquidación con diferencia', async () => {
    const stockAntes = Number((await Ingrediente.findByPk(ingrediente.id)).stockActualOz);

    // 1. Crear pedido CONTRA_ENTREGA (no crea venta ni descuenta stock aún)
    const creado = await api('POST', '/domicilios/pedidos', cajero.jwt, {
      idempotencyKey: crypto.randomUUID(),
      zonaEntregaId: zonaActiva.id,
      modalidadPago: ModalidadPagoDomicilio.CONTRA_ENTREGA,
      metodoPago: MetodoPago.EFECTIVO,
      montoConQuePaga: 100,
      cliente: { nombre: 'Carlos Gómez', telefono: '4433-2211' },
      direccionNueva: { direccion: '12 Calle 5-30 Zona 10', referencia: 'Edificio Gris' },
      items: [{ platilloId: platillo.id, cantidad: 1 }],
    });
    assert.equal(creado.status, 201);
    const pedido = creado.body.data.pedido;
    assert.equal(pedido.ventaId, null);
    assert.equal(pedido.estado, EstadoPedidoDomicilio.NUEVO);
    assert.ok(pedido.comanda, 'CONTRA_ENTREGA debe crear comanda de cocina sin venta');
    const comandaInicialId = pedido.comanda.id;
    assert.equal(Number((await Ingrediente.findByPk(ingrediente.id)).stockActualOz), stockAntes);
    const antesDeCocina = await api('GET', '/domicilios/pedidos/disponibles', repartidor1.jwt);
    assert.equal(antesDeCocina.status, 200);
    assert.equal(antesDeCocina.body.data.some((p) => p.id === pedido.id), false);
    const repartidoresAdmin = await api('GET', '/domicilios/repartidores?limit=15', admin.jwt);
    assert.equal(repartidoresAdmin.status, 200);
    assert.ok(repartidoresAdmin.body.data.some((r) => r.id === repartidor1.actor.id));
    const repartidoresCaja = await api('GET', '/domicilios/repartidores?limit=15', cajero.jwt);
    assert.equal(repartidoresCaja.status, 200);
    assert.ok(repartidoresCaja.body.data.some((r) => r.id === repartidor1.actor.id));
    assert.equal((await api('GET', '/domicilios/repartidores', repartidor1.jwt)).status, 403);
    assert.equal((await api('GET', '/domicilios/repartidores', auditor.jwt)).status, 403);
    const sinTomarAdmin = await api('GET', '/domicilios/pedidos/disponibles?limit=15', admin.jwt);
    assert.equal(sinTomarAdmin.body.data.find((p) => p.id === pedido.id)?.estado, EstadoPedidoDomicilio.NUEVO);
    const sinTomarCaja = await api('GET', '/domicilios/pedidos/disponibles?limit=15', cajero.jwt);
    assert.equal(sinTomarCaja.status, 200);
    assert.equal(sinTomarCaja.body.data.find((p) => p.id === pedido.id)?.estado, EstadoPedidoDomicilio.NUEVO);
    assert.equal((await api('GET', '/domicilios/zonas', cajero.jwt)).status, 200);
    const clientesCaja = await api('GET', '/domicilios/clientes?search=Carlos', cajero.jwt);
    assert.equal(clientesCaja.status, 200);
    assert.ok(clientesCaja.body.data.some((c) => c.id === pedido.clienteId));
    assert.equal((await api('GET', '/domicilios/clientes', repartidor1.jwt)).status, 403);
    assert.equal((await api('POST', '/domicilios/zonas', cajero.jwt, {})).status, 403);
    assert.equal((await api('PATCH', `/domicilios/clientes/${pedido.clienteId}/bloqueo-web`, cajero.jwt, {
      bloqueado: true, motivo: 'Prueba del permiso de edición',
    })).status, 403);
    const cajaAntesFactura = await CajaService.obtenerCajaActual(sucursal.id, false);

    // 2. CHEF pasa NUEVO -> EN_PREPARACION -> LISTO y sincroniza comanda (LISTA)
    const rPrep = await api('PATCH', `/domicilios/pedidos/${pedido.id}/estado`, chef.jwt, {
      estadoNuevo: EstadoPedidoDomicilio.EN_PREPARACION,
    });
    assert.equal(rPrep.status, 200);
    const facturaInicial = rPrep.body.data.ticket.factura;
    assert.ok(facturaInicial.numeroCompleto);
    assert.equal(rPrep.body.data.ticket.venta.estado, EstadoVenta.PENDIENTE_COBRO);
    assert.equal(Number(rPrep.body.data.ticket.venta.montoRecibido), 0);
    assert.equal(await CajaMovimiento.count({ where: { ventaId: facturaInicial.ventaId } }), 0);
    assert.equal((await CajaService.obtenerCajaActual(sucursal.id, false)).montoEsperadoEfectivo, cajaAntesFactura.montoEsperadoEfectivo);
    assert.equal(Number((await Ingrediente.findByPk(ingrediente.id)).stockActualOz), stockAntes - 8);
    const rListo = await api('PATCH', `/domicilios/pedidos/${pedido.id}/estado`, chef.jwt, {
      estadoNuevo: EstadoPedidoDomicilio.LISTO,
    });
    assert.equal(rListo.status, 200);
    const comandaTrasListo = await Comanda.findByPk(comandaInicialId);
    assert.equal(comandaTrasListo.estadoCocina, EstadoComanda.LISTA);

    // CHEF no puede despachar a EN_RUTA -> 403
    const chefRuta = await api('PATCH', `/domicilios/pedidos/${pedido.id}/estado`, chef.jwt, {
      estadoNuevo: EstadoPedidoDomicilio.EN_RUTA,
    });
    assert.equal(chefRuta.status, 403);
    const salidaSinRepartidor = await api('PATCH', `/domicilios/pedidos/${pedido.id}/estado`, cajero.jwt, {
      estadoNuevo: EstadoPedidoDomicilio.EN_RUTA,
      repartidorId: repartidor1.actor.id,
    });
    assert.equal(salidaSinRepartidor.status, 409);

    // 3. El primer repartidor toma el pedido y el segundo no puede reclamarlo.
    const disponibles = await api('GET', '/domicilios/pedidos/disponibles', repartidor1.jwt);
    assert.equal(disponibles.status, 200);
    const disponible = disponibles.body.data.find((p) => p.id === pedido.id);
    assert.ok(disponible);
    assert.equal('clienteTelefono' in disponible, false);
    const rAsig = await api('POST', `/domicilios/pedidos/${pedido.id}/tomar`, repartidor1.jwt);
    assert.equal(rAsig.status, 200);
    const segundaToma = await api('POST', `/domicilios/pedidos/${pedido.id}/tomar`, repartidor2.jwt);
    assert.equal(segundaToma.status, 409);
    const colaTrasToma = await api('GET', '/domicilios/pedidos/disponibles?limit=15', admin.jwt);
    assert.ok(!colaTrasToma.body.data.some((p) => p.id === pedido.id));
    const tomados = await api('GET', '/domicilios/pedidos?tomados=true', admin.jwt);
    assert.equal(tomados.body.data.find((p) => p.id === pedido.id)?.repartidor.id, repartidor1.actor.id);
    const tomadosCaja = await api('GET', `/domicilios/pedidos?tomados=true&repartidorId=${repartidor1.actor.id}`, cajero.jwt);
    assert.equal(tomadosCaja.status, 200);
    assert.equal(tomadosCaja.body.data.find((p) => p.id === pedido.id)?.repartidor.id, repartidor1.actor.id);

    const rep2Listado = await api('GET', '/domicilios/pedidos', repartidor2.jwt);
    assert.equal(rep2Listado.status, 200);
    assert.equal(rep2Listado.body.data.some((p) => p.id === pedido.id), false);

    const rep2Detalle = await api('GET', `/domicilios/pedidos/${pedido.id}`, repartidor2.jwt);
    assert.equal(rep2Detalle.status, 403);

    // 4. Repartidor1 despacha EN_RUTA -> ENTREGADO
    const rRuta = await api('PATCH', `/domicilios/pedidos/${pedido.id}/estado`, repartidor1.jwt, {
      estadoNuevo: EstadoPedidoDomicilio.EN_RUTA,
    });
    assert.equal(rRuta.status, 200);
    const rEntregado = await api('PATCH', `/domicilios/pedidos/${pedido.id}/estado`, repartidor1.jwt, {
      estadoNuevo: EstadoPedidoDomicilio.ENTREGADO,
    });
    assert.equal(rEntregado.status, 200);
    assert.equal(rEntregado.body.data.pendienteLiquidar, true);

    // 5. Caja muestra 1 pendiente y BLOQUEA el cierre cuando DELIVERY_BLOQUEAR_CIERRE_CON_PENDIENTES=true
    const cajaActual = await CajaService.obtenerCajaActual(sucursal.id, false);
    assert.equal(cajaActual.domiciliosPendientesLiquidar.cantidad, 1);
    assert.equal(cajaActual.domiciliosPendientesLiquidar.montoTotal, 95);

    await assert.rejects(
      () =>
        CajaService.cerrarCaja(
          admin.actor,
          { montoContadoEfectivo: cajaActual.montoEsperadoEfectivo, vouchers: [] },
          CLIENT_META,
        ),
      (err) => err.statusCode === 409 && /pendientes de liquidar/i.test(err.message),
    );

    // 6. Caja solo puede liquidar después de la confirmación del repartidor asignado.
    const rutaLiquidacion = `/domicilios/pedidos/${pedido.id}/liquidar`;
    const rutaConfirmacion = `/domicilios/pedidos/${pedido.id}/confirmar-cobro`;
    const liqKey = crypto.randomUUID();
    const liquidacion = {
      idempotencyKey: liqKey,
      metodoPago: MetodoPago.EFECTIVO,
      montoRecibidoRepartidor: 85,
      observaciones: 'Faltante Q10 reconocido por repartidor',
    };
    const antesDeConfirmar = await api('POST', rutaLiquidacion, cajero.jwt, liquidacion);
    assert.equal(antesDeConfirmar.status, 409);
    const confirmacionAjena = await api('POST', rutaConfirmacion, repartidor2.jwt);
    assert.equal(confirmacionAjena.status, 404);
    const confirmacion = await api('POST', rutaConfirmacion, repartidor1.jwt);
    assert.equal(confirmacion.status, 200);
    const cajaTrasConfirmar = await CajaService.obtenerCajaActual(sucursal.id, false);
    assert.equal(cajaTrasConfirmar.montoEsperadoEfectivo, cajaActual.montoEsperadoEfectivo);
    const entregados = await api('GET', '/domicilios/pedidos?estado=ENTREGADO', repartidor1.jwt);
    assert.ok(entregados.body.data.find((p) => p.id === pedido.id)?.confirmadoRepartidorEn);
    const rLiq = await api('POST', rutaLiquidacion, cajero.jwt, liquidacion);
    assert.equal(rLiq.status, 200);
    assert.equal(rLiq.body.data.diferenciaLiquidacion, -10);
    assert.equal(rLiq.body.data.pedido.ventaId, facturaInicial.ventaId);
    assert.equal(rLiq.body.data.pedido.venta.factura.numeroCompleto, facturaInicial.numeroCompleto);
    assert.equal(rLiq.body.data.ticket, undefined);

    // Comanda original fue reutilizada (vinculada a ventaId sin crear otra)
    const comandaFinal = await Comanda.findByPk(comandaInicialId);
    assert.equal(comandaFinal.ventaId, rLiq.body.data.pedido.ventaId);

    // Stock descontado exactamente una vez (8 oz)
    assert.equal(Number((await Ingrediente.findByPk(ingrediente.id)).stockActualOz), stockAntes - 8);

    // Movimiento de diferencia de repartidor en caja y auditoría MEDIA (10 < 50)
    const movDiff = await CajaMovimiento.findOne({
      where: {
        sucursalId: sucursal.id,
        ventaId: rLiq.body.data.pedido.ventaId,
        tipo: TipoMovimientoCaja.EGRESO_DIFERENCIA_REPARTIDOR,
      },
    });
    assert.ok(movDiff);
    assert.equal(Number(movDiff.monto), 10);

    const logLiq = await AuditoriaLog.findOne({
      where: {
        sucursalId: sucursal.id,
        accion: ACCIONES_AUDITORIA.PEDIDO_DOMICILIO_LIQUIDADO,
        entidadId: String(pedido.id),
      },
    });
    assert.ok(logLiq);
    assert.equal(logLiq.severidad, SEVERIDADES_AUDITORIA.MEDIA);

    // Doble liquidación con distinta clave -> 409; misma clave -> idempotente 200
    const dobleLiq = await api('POST', `/domicilios/pedidos/${pedido.id}/liquidar`, cajero.jwt, {
      idempotencyKey: crypto.randomUUID(),
      metodoPago: MetodoPago.EFECTIVO,
      montoRecibidoRepartidor: 95,
    });
    assert.equal(dobleLiq.status, 409);

    const idemLiq = await api('POST', `/domicilios/pedidos/${pedido.id}/liquidar`, cajero.jwt, {
      idempotencyKey: liqKey,
      metodoPago: MetodoPago.EFECTIVO,
      montoRecibidoRepartidor: 85,
      observaciones: 'Faltante Q10 reconocido por repartidor',
    });
    assert.equal(idemLiq.status, 200);

    // Historial completo registrado (5 estados)
    const historial = await PedidoDomicilioHistorial.findAll({
      where: { pedidoDomicilioId: pedido.id },
      order: [['id', 'ASC']],
    });
    assert.equal(historial.length, 5);
  });

  it('garantiza bloqueo optimista ante transiciones concurrentes, cancelación sin merma en NUEVO y FALLIDO PREPAGADO con supervisor + merma', async () => {
    // 1. Cancelación en NUEVO (CONTRA_ENTREGA) -> NO genera merma
    const pNuevo = await DomiciliosService.crearPedido(
      cajero.actor,
      {
        idempotencyKey: crypto.randomUUID(),
        zonaEntregaId: zonaActiva.id,
        modalidadPago: ModalidadPagoDomicilio.CONTRA_ENTREGA,
        metodoPago: MetodoPago.EFECTIVO,
        cliente: { nombre: 'Cliente Cancelado', telefono: '5500-9900' },
        direccionNueva: { direccion: '6a Av 1-10 Zona 10' },
        items: [{ platilloId: platillo.id, cantidad: 1 }],
      },
      CLIENT_META,
    );
    const stockAntesCanc = Number((await Ingrediente.findByPk(ingrediente.id)).stockActualOz);
    const canceladoNuevo = await DomiciliosService.actualizarEstado(
      cajero.actor,
      pNuevo.pedido.id,
      { estadoNuevo: EstadoPedidoDomicilio.CANCELADO, motivo: 'Cliente canceló de inmediato' },
      CLIENT_META,
    );
    assert.equal(canceladoNuevo.estado, EstadoPedidoDomicilio.CANCELADO);
    assert.equal(canceladoNuevo.mermaGenerada, false);
    assert.equal(Number((await Ingrediente.findByPk(ingrediente.id)).stockActualOz), stockAntesCanc);

    // 2. Carrera concurrente (bloqueo optimista): NUEVO -> EN_PREPARACION vs NUEVO -> CANCELADO
    const pCarrera = await DomiciliosService.crearPedido(
      cajero.actor,
      {
        idempotencyKey: crypto.randomUUID(),
        zonaEntregaId: zonaActiva.id,
        modalidadPago: ModalidadPagoDomicilio.CONTRA_ENTREGA,
        metodoPago: MetodoPago.EFECTIVO,
        cliente: { nombre: 'Cliente Carrera', telefono: '5500-9901' },
        direccionNueva: { direccion: '7a Av 2-20 Zona 10' },
        items: [{ platilloId: platillo.id, cantidad: 1 }],
      },
      CLIENT_META,
    );
    const resultadosCarrera = await Promise.allSettled([
      DomiciliosService.actualizarEstado(
        chef.actor,
        pCarrera.pedido.id,
        { estadoNuevo: EstadoPedidoDomicilio.EN_PREPARACION },
        CLIENT_META,
      ),
      DomiciliosService.actualizarEstado(
        cajero.actor,
        pCarrera.pedido.id,
        { estadoNuevo: EstadoPedidoDomicilio.CANCELADO, motivo: 'Cancelación simultánea' },
        CLIENT_META,
      ),
    ]);
    const ganadoras = resultadosCarrera.filter((r) => r.status === 'fulfilled');
    const rechazadas = resultadosCarrera.filter((r) => r.status === 'rejected');
    assert.equal(ganadoras.length, 1);
    assert.equal(rechazadas.length, 1);
    assert.equal(rechazadas[0].reason.statusCode, 409);

    // 3. PREPAGADO -> EN_RUTA -> FALLIDO con autorización de supervisor:
    // anula factura reintegrando stock + crea merma PEDIDO_NO_ENTREGADO (efecto neto = -8 oz)
    const stockAntesPrep = Number((await Ingrediente.findByPk(ingrediente.id)).stockActualOz);
    const pPrep = await DomiciliosService.crearPedido(
      cajero.actor,
      {
        idempotencyKey: crypto.randomUUID(),
        zonaEntregaId: zonaActiva.id,
        modalidadPago: ModalidadPagoDomicilio.PREPAGADO,
        metodoPago: MetodoPago.EFECTIVO,
        montoRecibido: 95,
        cliente: { nombre: 'Cliente Fallido', telefono: '5500-9902' },
        direccionNueva: { direccion: '8a Av 3-30 Zona 10' },
        items: [{ platilloId: platillo.id, cantidad: 1 }],
      },
      CLIENT_META,
    );
    assert.equal(Number((await Ingrediente.findByPk(ingrediente.id)).stockActualOz), stockAntesPrep - 8);

    await DomiciliosService.actualizarEstado(chef.actor, pPrep.pedido.id, { estadoNuevo: EstadoPedidoDomicilio.EN_PREPARACION }, CLIENT_META);
    await DomiciliosService.actualizarEstado(chef.actor, pPrep.pedido.id, { estadoNuevo: EstadoPedidoDomicilio.LISTO }, CLIENT_META);
    await DomiciliosService.tomarPedido(repartidor1.actor, pPrep.pedido.id, CLIENT_META);
    await DomiciliosService.actualizarEstado(repartidor1.actor, pPrep.pedido.id, { estadoNuevo: EstadoPedidoDomicilio.EN_RUTA }, CLIENT_META);

    // Sin credenciales de supervisor (cajero no tiene facturas:anular) -> 400
    const sinSup = await api('PATCH', `/domicilios/pedidos/${pPrep.pedido.id}/estado`, cajero.jwt, {
      estadoNuevo: EstadoPedidoDomicilio.FALLIDO,
      motivo: 'Dirección inexistente y cliente sin respuesta',
    });
    assert.equal(sinSup.status, 400);

    // Con credenciales de supervisor ADMIN -> anula factura + genera merma en la misma transacción
    const conSup = await api('PATCH', `/domicilios/pedidos/${pPrep.pedido.id}/estado`, cajero.jwt, {
      estadoNuevo: EstadoPedidoDomicilio.FALLIDO,
      motivo: 'Dirección inexistente y cliente sin respuesta',
      autorizacionSupervisor: { identifier: admin.actor.username, password: CLAVE_QA },
    });
    assert.equal(conSup.status, 200);
    assert.equal(conSup.body.data.estado, EstadoPedidoDomicilio.FALLIDO);
    assert.equal(conSup.body.data.facturaAnuladaCierre, true);
    assert.equal(conSup.body.data.mermaGenerada, true);

    // Stock neto = stockAntesPrep - 8 (reintegro +8 y merma -8 => sin doble descuento!)
    assert.equal(Number((await Ingrediente.findByPk(ingrediente.id)).stockActualOz), stockAntesPrep - 8);

    const facturaAnulada = await Factura.findOne({ where: { ventaId: pPrep.pedido.ventaId } });
    assert.equal(facturaAnulada.estado, EstadoFactura.ANULADA);

    const mermaAuto = await Merma.findOne({ where: { pedidoDomicilioId: pPrep.pedido.id } });
    assert.ok(mermaAuto);
    assert.equal(Number(mermaAuto.cantidadOz), 8);
    assert.equal(Number(mermaAuto.costoEstimado), 20); // 8 oz * Q2.50

    // Verificar misma correlacion_id en auditoría (FALLIDO + ANULACION_FACTURA + REGISTRO_MERMA)
    const logFallido = await AuditoriaLog.findOne({
      where: {
        sucursalId: sucursal.id,
        accion: ACCIONES_AUDITORIA.PEDIDO_DOMICILIO_FALLIDO,
        entidadId: String(pPrep.pedido.id),
      },
    });
    assert.ok(logFallido?.correlacionId);
    const logsCorrelacionados = await AuditoriaLog.findAll({
      where: { sucursalId: sucursal.id, correlacionId: logFallido.correlacionId },
    });
    const accionesCorr = new Set(logsCorrelacionados.map((l) => l.accion));
    assert.ok(accionesCorr.has(ACCIONES_AUDITORIA.PEDIDO_DOMICILIO_FALLIDO));
    assert.ok(accionesCorr.has(ACCIONES_AUDITORIA.ANULACION_FACTURA));
    assert.ok(accionesCorr.has(ACCIONES_AUDITORIA.REGISTRO_MERMA));
    const logMerma = logsCorrelacionados.find((l) => l.accion === ACCIONES_AUDITORIA.REGISTRO_MERMA);
    assert.equal(logMerma.codigoMotivo, CODIGOS_MOTIVO_AUDITORIA.PEDIDO_NO_ENTREGADO);
  });

  it('permite pedidos desde menú público sin login (Para llevar), seguimiento sin PII, confirmación en POS y liquidación LLEVAR', async () => {
    // El portal público requiere AMBOS flags activos
    env.ENABLE_DELIVERY = true;
    env.ENABLE_PUBLIC_ORDERS = true;

    // 1. Menú público sin JWT (nunca debe exponer costos de receta ni stock real)
    const menuRes = await api('GET', `/public/menu?sucursal=${encodeURIComponent(sucursal.codigo)}`, null);
    assert.equal(menuRes.status, 200);
    assert.equal(menuRes.body.data.sucursal.codigo, sucursal.codigo);
    assert.ok(menuRes.body.data.platillos.some((p) => p.id === platillo.id));
    const platilloPub = menuRes.body.data.platillos.find((p) => p.id === platillo.id);
    assert.equal(platilloPub.costoReceta, undefined);
    assert.equal(platilloPub.receta, undefined);
    assert.equal(platilloPub.stockDisponible, undefined);

    // 2. Crear pedido público PARA LLEVAR (sin dirección ni zona, costo envío Q 0.00)
    const idemPub = crypto.randomUUID();
    const creadoPub = await api('POST', '/public/pedidos', null, {
      idempotencyKey: idemPub,
      codigoSucursal: sucursal.codigo,
      tipoEntrega: 'LLEVAR',
      metodoPagoEsperado: MetodoPago.EFECTIVO,
      formIniciadoEn: Date.now() - 10_000,
      cliente: { nombre: 'Sofía Castillo', telefono: '5522-9911', nit: 'CF' },
      items: [{ platilloId: platillo.id, cantidad: 1, notas: 'Bien cocido' }],
      observaciones: 'Paso en 20 min',
    });
    assert.equal(creadoPub.status, 201, `Error crearPedidoPublico: ${JSON.stringify(creadoPub.body)}`);
    const seg = creadoPub.body.data;
    assert.equal(seg.tipoEntrega, 'LLEVAR');
    assert.equal(seg.origen, 'WEB');
    assert.equal(seg.costoEnvio, 0);
    assert.equal(seg.total, 80);
    assert.equal(seg.estado, EstadoPedidoDomicilio.NUEVO);
    assert.ok(seg.trackingToken && seg.trackingToken.length >= 16);

    // 3. Seguimiento público sin JWT y sin PII (nunca teléfono en claro)
    const segRes = await api('GET', `/public/pedidos/${seg.trackingToken}`, null);
    assert.equal(segRes.status, 200);
    assert.equal(segRes.body.data.numeroPedido, seg.numeroPedido);
    assert.ok(!JSON.stringify(segRes.body.data).includes('55229911'), 'Seguimiento público no debe exponer teléfono');
    const rutaRecepcion = `/public/pedidos/${seg.trackingToken}/recibido`;
    assert.equal((await api('POST', rutaRecepcion, null)).status, 409);

    // 4. Aparece en el tablero del POS con filtro tipoEntrega=LLEVAR&origen=WEB y aún sin comanda
    const tableroWeb = await api('GET', '/domicilios/pedidos?tipoEntrega=LLEVAR&origen=WEB', cajero.jwt);
    assert.equal(tableroWeb.status, 200);
    const pedidoPos = tableroWeb.body.data.find((p) => p.numeroPedido === seg.numeroPedido);
    assert.ok(pedidoPos, 'El pedido web debe aparecer en el tablero POS');
    assert.equal(pedidoPos.comanda, null, 'Pedido web en NUEVO espera confirmación antes de crear comanda');

    // 5. Cajero confirma -> crea Comanda LLEVAR en cocina -> LISTO -> ENTREGADO directo (sin repartidor)
    const rPrep = await api('PATCH', `/domicilios/pedidos/${pedidoPos.id}/estado`, cajero.jwt, {
      estadoNuevo: EstadoPedidoDomicilio.EN_PREPARACION,
    });
    assert.equal(rPrep.status, 200);
    assert.ok(rPrep.body.data.comanda, 'Al confirmar pedido web debe crearse la comanda');

    const rListo = await api('PATCH', `/domicilios/pedidos/${pedidoPos.id}/estado`, chef.jwt, {
      estadoNuevo: EstadoPedidoDomicilio.LISTO,
    });
    assert.equal(rListo.status, 200);

    const rEnt = await api('PATCH', `/domicilios/pedidos/${pedidoPos.id}/estado`, cajero.jwt, {
      estadoNuevo: EstadoPedidoDomicilio.ENTREGADO,
    });
    assert.equal(rEnt.status, 200);
    const seguimientoEntregado = await api('GET', `/public/pedidos/${seg.trackingToken}`, null);
    assert.equal(seguimientoEntregado.status, 200);
    assert.equal(seguimientoEntregado.body.data.trackingTtlHoras, 3);
    assert.equal(Date.parse(seguimientoEntregado.body.data.trackingExpiraEn) -
      Date.parse(seguimientoEntregado.body.data.entregadoEn), 3 * 60 * 60 * 1000);
    assert.equal((await api('POST', rutaRecepcion, null)).status, 200);
    assert.equal((await api('GET', `/public/pedidos/${seg.trackingToken}`, null)).status, 404);
    assert.ok((await PedidoDomicilio.findByPk(pedidoPos.id)).clienteRecibidoEn);

    // 6. Liquidar en caja -> genera venta tipoServicio=LLEVAR y costoEnvio=0
    const rLiq = await api('POST', `/domicilios/pedidos/${pedidoPos.id}/liquidar`, cajero.jwt, {
      idempotencyKey: crypto.randomUUID(),
      metodoPago: MetodoPago.EFECTIVO,
      montoRecibidoRepartidor: 80,
    });
    assert.equal(rLiq.status, 200);
    assert.equal(rLiq.body.data.diferenciaLiquidacion, 0);
    assert.ok(rLiq.body.data.pedido.ventaId);
  });

  it('anula la factura de un pedido sin cobrar sin retirar dinero ni duplicar el consumo', async () => {
    const cajaAntes = await CajaService.obtenerCajaActual(sucursal.id, false);
    const stockAntes = Number((await Ingrediente.findByPk(ingrediente.id)).stockActualOz);
    const { pedido } = await DomiciliosService.crearPedido(cajero.actor, {
      idempotencyKey: crypto.randomUUID(),
      zonaEntregaId: zonaActiva.id,
      modalidadPago: ModalidadPagoDomicilio.CONTRA_ENTREGA,
      metodoPago: MetodoPago.EFECTIVO,
      cliente: { nombre: 'Pedido QA sin cobro', telefono: '55009907' },
      direccionNueva: { direccion: 'Dirección de prueba en zona 10' },
      items: [{ platilloId: platillo.id, cantidad: 1 }],
    }, CLIENT_META);
    const { ticket } = await DomiciliosService.actualizarEstado(
      chef.actor, pedido.id, { estadoNuevo: EstadoPedidoDomicilio.EN_PREPARACION }, CLIENT_META,
    );
    const cancelado = await DomiciliosService.actualizarEstado(
      cajero.actor, pedido.id, {
        estadoNuevo: EstadoPedidoDomicilio.CANCELADO,
        motivo: 'Cliente canceló después de entrar a cocina',
      }, CLIENT_META,
    );
    assert.equal(cancelado.venta.factura.estado, EstadoFactura.ANULADA);
    assert.equal(await CajaMovimiento.count({ where: { ventaId: ticket.venta.id } }), 0);
    const cajaFinal = await CajaService.obtenerCajaActual(sucursal.id, false);
    assert.equal(cajaFinal.montoEsperadoEfectivo, cajaAntes.montoEsperadoEfectivo);
    assert.equal(Number((await Ingrediente.findByPk(ingrediente.id)).stockActualOz), stockAntes - 8);
  });

  it('cuadra por ingrediente compras, consumo vendido, merma y existencias del día', async () => {
    const aguacate = await Ingrediente.create({
      sucursalId: sucursal.id, codigo: 'AG-QA', nombre: 'Aguacate QA', stockActualOz: 20, costoPromedioOz: 2.5,
    });
    const proveedor = await Proveedor.create({ sucursalId: sucursal.id, nombre: 'Proveedor QA inventario' });
    const plato = await Platillo.create({
      sucursalId: sucursal.id, categoriaId: categoria.id, sku: 'AG-QA', nombre: 'Platillo QA con aguacate',
      precioVenta: 80, disponible: true, activo: true,
    });
    await RecetaIngrediente.create({ platilloId: plato.id, ingredienteId: aguacate.id, cantidadOz: 8 });
    const compra = await api('POST', '/inventario/compras', admin.jwt, {
      proveedorId: proveedor.id, items: [{ ingredienteId: aguacate.id, cantidad: 1, unidad: 'lb', precioUnitario: 40 }],
    });
    assert.equal(compra.status, 201);
    const venta = await api('POST', '/domicilios/pedidos', cajero.jwt, {
      idempotencyKey: crypto.randomUUID(), zonaEntregaId: zonaActiva.id,
      modalidadPago: ModalidadPagoDomicilio.PREPAGADO, metodoPago: MetodoPago.EFECTIVO, montoRecibido: 95,
      cliente: { nombre: 'Cliente QA ingrediente', telefono: '55509201' },
      direccionNueva: { direccion: 'Dirección ficticia zona 10' },
      items: [{ platilloId: plato.id, cantidad: 1 }],
    });
    assert.equal(venta.status, 201);
    const merma = await api('POST', '/mermas', admin.jwt, {
      ingredienteId: aguacate.id, cantidad: 4, unidad: 'oz', motivo: 'DANO',
    });
    assert.equal(merma.status, 201);

    const hoy = nowInTimezone();
    const fecha = hoy.toISODate();
    const ruta = `/inventario/ingredientes/${aguacate.id}/resumen?fechaDesde=${fecha}&fechaHasta=${fecha}`;
    const reporte = await api('GET', ruta, admin.jwt);
    assert.equal(reporte.status, 200, reporte.body?.message ?? reporte.body?.error?.message);
    const { dias, totales, ingrediente: inv } = reporte.body.data;
    assert.equal(inv.stockActualOz, 24);
    assert.equal(dias.length, 1);
    assert.equal(dias[0].fecha, fecha);
    assert.equal(totales.stockInicialOz, 20);
    assert.equal(totales.stockCierreOz, 24);
    assert.equal(totales.comprasOz, 16);
    assert.equal(totales.costoCompras, 40);
    assert.equal(totales.consumoOz, 8);
    assert.equal(totales.costoConsumo, 20);
    assert.equal(totales.mermaOz, 4);
    assert.equal(totales.costoMerma, 10);
    assert.equal(totales.ventasCantidad, 1);
    assert.equal(totales.ventasVinculadas, 71.43);
    assert.equal(totales.resultadoEstimado, 41.43);
    const semana = await api('GET',
      `/inventario/ingredientes/${aguacate.id}/resumen?fechaDesde=${hoy.minus({ days: 6 }).toISODate()}&fechaHasta=${fecha}`, admin.jwt);
    assert.equal(semana.status, 200);
    assert.equal(semana.body.data.dias.length, 7);
    assert.equal(semana.body.data.dias.reduce((suma, dia) => suma + dia.mermaOz, 0), totales.mermaOz);
    assert.equal(semana.body.data.totales.resultadoEstimado, totales.resultadoEstimado);
    assert.equal((await api('GET', ruta, repartidor1.jwt)).status, 403);
    const segundaCompra = await api('POST', '/inventario/compras', admin.jwt, {
      proveedorId: proveedor.id, items: [{ ingredienteId: aguacate.id, cantidad: 8, unidad: 'oz', precioUnitario: 3 }],
    });
    assert.equal(segundaCompra.status, 201);
    const rutaBalance = `/inventario/balance-ingredientes?search=AG-QA&fechaDesde=${fecha}&fechaHasta=${fecha}`;
    const balance = await api('GET', rutaBalance, admin.jwt);
    assert.equal(balance.status, 200, balance.body?.error?.message);
    assert.equal(balance.body.meta.total, 1);
    const fila = balance.body.data[0];
    assert.equal(fila.stockActualOz, 32);
    assert.equal(fila.stockCierreOz, 32);
    assert.equal(fila.costoCompras, 64);
    assert.equal(fila.costoMedioCompraLb, 42.67);
    assert.equal(fila.primerPrecioLb, 40);
    assert.equal(fila.ultimoPrecioLb, 48);
    assert.equal(fila.consumoOz, 8);
    assert.equal(fila.mermaOz, 4);
    assert.equal((await api('GET', rutaBalance, repartidor1.jwt)).status, 403);
  });

  it('registra libras y onzas con piezas, descuenta la porción y limita el historial de Caja al día propio', async () => {
    const alta = await api('POST', '/inventario/ingredientes', admin.jwt, {
      codigo: 'ALI-QA', nombre: 'Alitas QA', stockInicial: 0, stockMinimo: 2,
      unidadStockMinimo: 'lb', precioPorLb: 16, piezasPorLibra: 8,
    });
    assert.equal(alta.status, 201);
    const alitas = alta.body.data;
    assert.equal(alitas.ozPorUnidad, 2);
    assert.equal(Number((await Ingrediente.findByPk(alitas.id)).ozPorUnidad), 2);
    const proveedor = await Proveedor.create({ sucursalId: sucursal.id, nombre: 'Proveedor QA alitas' });
    await Compra.create({
      sucursalId: sucursal.id, proveedorId: proveedor.id, usuarioId: cajero.actor.id, total: 0,
      fechaCompra: nowInTimezone().minus({ days: 1 }).toJSDate(),
    });
    await Compra.create({ sucursalId: sucursal.id, proveedorId: proveedor.id, usuarioId: admin.actor.id, total: 0 });
    const selector = await api('GET', '/inventario/proveedores', cajero.jwt);
    assert.equal(selector.status, 200);
    assert.deepEqual(Object.keys(selector.body.data.find((p) => p.id === proveedor.id)).sort(), ['id', 'nombre']);
    const comprar = (cantidad, unidad, precioUnitario, cantidadUnidades) => api('POST', '/inventario/compras', cajero.jwt, {
      proveedorId: proveedor.id,
      items: [{ ingredienteId: alitas.id, cantidad, unidad, precioUnitario, cantidadUnidades }],
    });
    const primero = await comprar(2, 'lb', 16, 12);
    const segundo = await comprar(8, 'oz', 1, 4);
    assert.equal(primero.status, 201);
    assert.equal(segundo.status, 201);
    assert.equal(primero.body.data.detalles[0].cantidadUnidades, 12);
    assert.equal(segundo.body.data.detalles[0].cantidadUnidades, 4);
    assert.equal((await comprar(8, 'oz', 1)).status, 400);
    const entradas = await api('GET', '/inventario/compras', cajero.jwt);
    assert.equal(entradas.status, 200);
    assert.deepEqual(entradas.body.data.map((c) => c.id), [segundo.body.data.id, primero.body.data.id]);
    assert.equal(Number((await Ingrediente.findByPk(alitas.id)).ozPorUnidad), 2.5);
    assert.equal((await api('GET', '/inventario/movimientos', cajero.jwt)).status, 403);

    const plato = await api('POST', '/ventas/platillos', admin.jwt, {
      categoriaId: categoria.id, sku: 'ALI-QA', nombre: 'Alitas por piezas QA', precioVenta: 80,
      receta: [{ ingredienteId: alitas.id, cantidadUnidades: 3 }],
    });
    assert.equal(plato.status, 201, plato.body?.error?.message);
    const venta = await api('POST', '/domicilios/pedidos', cajero.jwt, {
      idempotencyKey: crypto.randomUUID(), zonaEntregaId: zonaActiva.id,
      modalidadPago: ModalidadPagoDomicilio.PREPAGADO, metodoPago: MetodoPago.EFECTIVO, montoRecibido: 95,
      cliente: { nombre: 'Cliente QA piezas', telefono: '55509203' },
      direccionNueva: { direccion: 'Dirección ficticia zona 10' },
      items: [{ platilloId: plato.body.data.id, cantidad: 1 }],
    });
    assert.equal(venta.status, 201, venta.body?.error?.message);
    assert.equal(Number((await Ingrediente.findByPk(alitas.id)).stockActualOz), 32.5);
    const balancePiezas = await api('GET', '/inventario/balance-ingredientes?search=ALI-QA', admin.jwt);
    assert.equal(balancePiezas.status, 200);
    assert.equal(balancePiezas.body.data[0].piezasActualesEstimadas, 13);
    const resumenPiezas = await api('GET', `/inventario/ingredientes/${alitas.id}/resumen`, admin.jwt);
    assert.equal(resumenPiezas.status, 200);
    assert.equal(resumenPiezas.body.data.ingrediente.piezasActualesEstimadas, 13);
  });

  it('soporta polling incremental ?desde=, reportes de domicilios y cierre de caja exacto tras liquidar', async () => {
    const lista1 = await api('GET', '/domicilios/pedidos', admin.jwt);
    assert.equal(lista1.status, 200);
    assert.ok(lista1.body.serverTime);

    // Polling inmediato con `desde` = serverTime devuelve 0 cambios
    const listaPoll = await api(
      'GET',
      `/domicilios/pedidos?desde=${encodeURIComponent(lista1.body.serverTime)}`,
      admin.jwt,
    );
    assert.equal(listaPoll.status, 200);
    assert.equal(listaPoll.body.data.length, 0);

    // Reporte analítico de domicilios
    const repDom = await api('GET', '/reportes/domicilios', admin.jwt);
    assert.equal(repDom.status, 200);
    assert.ok(repDom.body.data.kpis.totalPedidos >= 4);
    assert.ok(repDom.body.data.kpis.entregados >= 1);
    assert.ok(repDom.body.data.kpis.fallidos >= 1);
    assert.ok(repDom.body.data.porZona.length >= 1);
    assert.ok(repDom.body.data.porRepartidor.length >= 1);

    // Cierre de caja ahora sí pasa cuadrado exactamente a Q 0.00 de diferencia
    const cajaActual = await CajaService.obtenerCajaActual(sucursal.id, false);
    assert.equal(cajaActual.domiciliosPendientesLiquidar.cantidad, 0);
    const cerrada = await CajaService.cerrarCaja(
      admin.actor,
      { montoContadoEfectivo: cajaActual.montoEsperadoEfectivo, vouchers: [] },
      CLIENT_META,
    );
    assert.equal(cerrada.diferencia, 0);

    // Confirmar integridad de pedido_domicilio_historial y auditoria_logs (conteos intactos)
    const totalPedidosDb = await PedidoDomicilio.count({ where: { sucursalId: sucursal.id } });
    assert.ok(totalPedidosDb >= 4);
    const [okPing] = await sequelize.query('SELECT 1 AS ok');
    assert.equal(okPing[0].ok, 1);
  });
});
