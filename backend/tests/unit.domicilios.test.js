const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { ACCIONES_AUDITORIA, SEVERIDADES_AUDITORIA } = require('../src/config/constants');
const { env } = require('../src/config/env');
const { requireFeature } = require('../src/middlewares/featureFlag');
const { EstadoComanda, EstadoPedidoDomicilio, ModalidadPagoDomicilio } = require('../src/models/enums');
const {
  calcularVencimientoTracking,
  esPendienteDeLiquidar,
  esTransicionValida,
  mapearEstadoComanda,
  requiereMermaAlCerrar,
  validarPermisoTransicion,
} = require('../src/services/domicilios-estados');
const {
  formatearSeguimientoPublico,
  obtenerMensajeCierrePublico,
} = require('../src/services/public-pedidos.service');
const {
  calcularPrecioDomicilio,
  calcularPreciosDomicilioPlatillo,
} = require('../src/shared/utils/recargoDomicilio');
const { ForbiddenError } = require('../src/shared/errors/AppError');
const { sanitizarUrlParaLog } = require('../src/shared/logger');
const { AuditService, REDACTADO } = require('../src/shared/services/audit.service');
const { verificarCaptcha } = require('../src/shared/services/captcha.service');
const {
  MENSAJE_RECHAZO_ANTI_ABUSO,
  claveAdvisoryLockPublico,
  normalizarDireccion,
  obtenerMetricasRechazosPublicos,
  reiniciarMetricasRechazosPublicos,
  validarProteccionesPreviasPublicas,
} = require('../src/shared/services/public-orders-guard.service');
const { calcularSeveridad } = require('../src/shared/utils/auditoriaSeveridad');
const {
  enmascararDireccion,
  enmascararTelefono,
  normalizarTelefono,
  puedeVerDatosContacto,
} = require('../src/shared/utils/privacidadDomicilio');

const { NUEVO, EN_PREPARACION, LISTO, EN_RUTA, ENTREGADO, CANCELADO, FALLIDO } = EstadoPedidoDomicilio;

describe('Pruebas unitarias del módulo Servicio a Domicilio (sin base de datos)', () => {
  describe('Máquina de estados y transiciones válidas', () => {
    it('acepta únicamente el flujo lineal y salidas permitidas', () => {
      assert.equal(esTransicionValida(NUEVO, EN_PREPARACION), true);
      assert.equal(esTransicionValida(NUEVO, CANCELADO), true);
      assert.equal(esTransicionValida(EN_PREPARACION, LISTO), true);
      assert.equal(esTransicionValida(EN_PREPARACION, CANCELADO), true);
      assert.equal(esTransicionValida(LISTO, EN_RUTA), true);
      assert.equal(esTransicionValida(LISTO, CANCELADO), true);
      assert.equal(esTransicionValida(EN_RUTA, ENTREGADO), true);
      assert.equal(esTransicionValida(EN_RUTA, FALLIDO), true);

      // Transiciones prohibidas
      assert.equal(esTransicionValida(NUEVO, LISTO), false);
      assert.equal(esTransicionValida(NUEVO, ENTREGADO), false);
      assert.equal(esTransicionValida(EN_RUTA, CANCELADO), false);
      assert.equal(esTransicionValida(LISTO, FALLIDO), false);
      assert.equal(esTransicionValida(ENTREGADO, CANCELADO), false);
      assert.equal(esTransicionValida(CANCELADO, NUEVO), false);
      assert.equal(esTransicionValida(FALLIDO, EN_RUTA), false);
    });

    it('sincroniza correctamente el estado de cocina de la comanda (LISTO <-> LISTA)', () => {
      assert.equal(mapearEstadoComanda(NUEVO), EstadoComanda.PENDIENTE);
      assert.equal(mapearEstadoComanda(EN_PREPARACION), EstadoComanda.EN_PREPARACION);
      assert.equal(mapearEstadoComanda(LISTO), EstadoComanda.LISTA);
      assert.equal(mapearEstadoComanda(EN_RUTA), EstadoComanda.ENTREGADA);
      assert.equal(mapearEstadoComanda(ENTREGADO), EstadoComanda.ENTREGADA);
      assert.equal(mapearEstadoComanda(CANCELADO), null);
    });

    it('exige merma automática solo en cancelación tras iniciar preparación o en FALLIDO', () => {
      assert.equal(requiereMermaAlCerrar(NUEVO, CANCELADO), false);
      assert.equal(requiereMermaAlCerrar(EN_PREPARACION, CANCELADO), true);
      assert.equal(requiereMermaAlCerrar(LISTO, CANCELADO), true);
      assert.equal(requiereMermaAlCerrar(EN_RUTA, FALLIDO), true);
      assert.equal(requiereMermaAlCerrar(EN_RUTA, ENTREGADO), false);
    });

    it('identifica entregas sin liquidar aunque la factura ya esté emitida', () => {
      assert.equal(
        esPendienteDeLiquidar({
          modalidadPago: ModalidadPagoDomicilio.CONTRA_ENTREGA,
          estado: ENTREGADO,
          ventaId: null,
        }),
        true,
      );
      assert.equal(
        esPendienteDeLiquidar({
          modalidadPago: ModalidadPagoDomicilio.CONTRA_ENTREGA,
          estado: ENTREGADO,
          ventaId: 42,
          liquidadoEn: null,
        }),
        true,
      );
      assert.equal(
        esPendienteDeLiquidar({
          modalidadPago: ModalidadPagoDomicilio.CONTRA_ENTREGA,
          estado: ENTREGADO,
          ventaId: 42,
          liquidadoEn: new Date('2026-11-26T10:00:00.000Z'),
        }),
        false,
      );
      assert.equal(
        esPendienteDeLiquidar({
          modalidadPago: ModalidadPagoDomicilio.PREPAGADO,
          estado: ENTREGADO,
          ventaId: null,
        }),
        false,
      );
      assert.equal(
        esPendienteDeLiquidar({
          modalidadPago: ModalidadPagoDomicilio.CONTRA_ENTREGA,
          estado: EN_RUTA,
          ventaId: null,
        }),
        false,
      );
    });
  });

  describe('Permisos por rol en transiciones (RBAC fino)', () => {
    const pedidoDeRepartidor5 = { id: 10, repartidorId: 5, estado: LISTO };

    it('permite al CHEF únicamente EN_PREPARACION y LISTO', () => {
      const chef = { id: 2, rolCodigo: 'CHEF', permisos: ['domicilios:ver', 'domicilios:actualizar_estado'] };
      assert.doesNotThrow(() => validarPermisoTransicion(chef, pedidoDeRepartidor5, EN_PREPARACION));
      assert.doesNotThrow(() => validarPermisoTransicion(chef, pedidoDeRepartidor5, LISTO));
      assert.throws(() => validarPermisoTransicion(chef, pedidoDeRepartidor5, EN_RUTA), ForbiddenError);
      assert.throws(() => validarPermisoTransicion(chef, pedidoDeRepartidor5, CANCELADO), ForbiddenError);
    });

    it('restringe al REPARTIDOR a sus propios pedidos y solo EN_RUTA, ENTREGADO o FALLIDO', () => {
      const rep5 = {
        id: 5,
        rolCodigo: 'REPARTIDOR',
        permisos: ['domicilios:ver_propios', 'domicilios:actualizar_estado'],
      };
      const rep9 = { ...rep5, id: 9 };

      assert.doesNotThrow(() => validarPermisoTransicion(rep5, pedidoDeRepartidor5, EN_RUTA));
      assert.doesNotThrow(() => validarPermisoTransicion(rep5, pedidoDeRepartidor5, ENTREGADO));
      assert.doesNotThrow(() => validarPermisoTransicion(rep5, pedidoDeRepartidor5, FALLIDO));

      assert.throws(() => validarPermisoTransicion(rep5, pedidoDeRepartidor5, LISTO), ForbiddenError);
      assert.throws(() => validarPermisoTransicion(rep5, pedidoDeRepartidor5, CANCELADO), ForbiddenError);
      assert.throws(() => validarPermisoTransicion(rep9, pedidoDeRepartidor5, EN_RUTA), ForbiddenError);
    });

    it('bloquea al AUDITOR en cualquier transición', () => {
      const auditor = { id: 3, rolCodigo: 'AUDITOR', permisos: ['domicilios:ver'] };
      assert.throws(() => validarPermisoTransicion(auditor, pedidoDeRepartidor5, EN_PREPARACION), ForbiddenError);
      assert.throws(() => validarPermisoTransicion(auditor, pedidoDeRepartidor5, CANCELADO), ForbiddenError);
    });

    it('impide que CAJERO o ADMIN marquen EN_RUTA un pedido DELIVERY (solo el motorista)', () => {
      const cajero = { id: 4, rolCodigo: 'CAJERO', permisos: ['domicilios:ver', 'domicilios:actualizar_estado'] };
      const admin = { id: 1, rolCodigo: 'ADMIN', permisos: ['domicilios:ver', 'domicilios:actualizar_estado'] };
      assert.throws(() => validarPermisoTransicion(cajero, pedidoDeRepartidor5, EN_RUTA), ForbiddenError);
      assert.throws(() => validarPermisoTransicion(admin, pedidoDeRepartidor5, EN_RUTA), ForbiddenError);
      // En otras transiciones (ej. LISTO o ENTREGADO) siguen autorizados
      assert.doesNotThrow(() => validarPermisoTransicion(cajero, pedidoDeRepartidor5, LISTO));
      assert.doesNotThrow(() => validarPermisoTransicion(admin, pedidoDeRepartidor5, ENTREGADO));
    });
  });

  describe('Privacidad PII, redacción en logs y auditoría', () => {
    it('normaliza y enmascara teléfonos de Guatemala y direcciones', () => {
      assert.equal(normalizarTelefono('+502 5512-3456'), '55123456');
      assert.equal(normalizarTelefono('5512 3456'), '55123456');
      assert.equal(enmascararTelefono('55123456'), '****3456');
      assert.equal(enmascararTelefono('1234'), '****');
      assert.equal(enmascararDireccion('4a Avenida 12-45 Zona 10'), '[DIRECCION_PROTEGIDA]');
    });

    it('controla visibilidad de contacto para repartidor solo en sus pedidos activos', () => {
      const rep = { id: 5, permisos: ['domicilios:ver_propios'] };
      const cajero = { id: 2, permisos: ['domicilios:ver'] };

      assert.equal(puedeVerDatosContacto(cajero, { repartidorId: 9, estado: ENTREGADO }), true);
      assert.equal(puedeVerDatosContacto(rep, { repartidorId: 5, estado: EN_RUTA }), true);
      assert.equal(puedeVerDatosContacto(rep, { repartidorId: 5, estado: ENTREGADO }), false);
      assert.equal(puedeVerDatosContacto(rep, { repartidorId: 9, estado: EN_RUTA }), false);
    });

    it('redacta teléfono y dirección en AuditService y en URLs de Pino sin dañar referencias de pago', () => {
      const sanitizado = AuditService.sanitizeJson({
        clienteId: 12,
        telefono: '55123456',
        direccion: '4a Av Zona 10',
        direccionEntrega: 'Casa 5',
        referenciaEntrega: 'Portón azul',
        referencia: 'VOUCHER-1234',
      });

      assert.equal(sanitizado.clienteId, 12);
      assert.equal(sanitizado.telefono, REDACTADO);
      assert.equal(sanitizado.direccion, REDACTADO);
      assert.equal(sanitizado.direccionEntrega, REDACTADO);
      assert.equal(sanitizado.referenciaEntrega, REDACTADO);
      assert.equal(sanitizado.referencia, 'VOUCHER-1234');

      assert.equal(
        sanitizarUrlParaLog('/api/v1/domicilios/clientes/buscar?telefono=55123456&page=1'),
        '/api/v1/domicilios/clientes/buscar?telefono=[OCULTO]&page=1',
      );
    });

    it('redacta los tokens en las rutas de consulta y confirmación de seguimiento', () => {
      const token = '0123456789abcdef01234567';
      assert.equal(
        sanitizarUrlParaLog(`/api/v1/public/pedidos/${token}`),
        '/api/v1/public/pedidos/[OCULTO]',
      );
      assert.equal(
        sanitizarUrlParaLog(`/otro/api/Public/Pedidos/%30${token}/recibido?telefonoReferencia=55123456&page=2`),
        '/otro/api/Public/Pedidos/[OCULTO]/recibido?telefonoReferencia=[OCULTO]&page=2',
      );
      assert.equal(
        sanitizarUrlParaLog(`/pedir/seguimiento/${token}?trackingToken=${token}`),
        '/pedir/seguimiento/[OCULTO]?trackingToken=[OCULTO]',
      );
      assert.equal(sanitizarUrlParaLog('/api/v1/public/pedidos?tipo=LLEVAR'), '/api/v1/public/pedidos?tipo=LLEVAR');
      assert.equal(sanitizarUrlParaLog('/api/v1/domicilios/pedidos/42'), '/api/v1/domicilios/pedidos/42');
    });

    it('escala severidad de PEDIDO_DOMICILIO_LIQUIDADO según AUDIT_DIFERENCIA_CAJA_ALTA_Q', () => {
      const umbrales = { impactoAltoQ: 500, diferenciaCajaAltaQ: 50, repeticionUmbral: 3 };
      assert.equal(
        calcularSeveridad(ACCIONES_AUDITORIA.PEDIDO_DOMICILIO_LIQUIDADO, { diferencia: 0 }, umbrales),
        SEVERIDADES_AUDITORIA.BAJA,
      );
      assert.equal(
        calcularSeveridad(ACCIONES_AUDITORIA.PEDIDO_DOMICILIO_LIQUIDADO, { diferencia: -15 }, umbrales),
        SEVERIDADES_AUDITORIA.MEDIA,
      );
      assert.equal(
        calcularSeveridad(ACCIONES_AUDITORIA.PEDIDO_DOMICILIO_LIQUIDADO, { diferencia: -50 }, umbrales),
        SEVERIDADES_AUDITORIA.ALTA,
      );
      assert.equal(
        calcularSeveridad(ACCIONES_AUDITORIA.PEDIDO_DOMICILIO_FALLIDO, {}, umbrales),
        SEVERIDADES_AUDITORIA.ALTA,
      );
    });

    it('calcula vencimiento del enlace de seguimiento tras finalizar (TTL) y en pedidos activos olvidados', () => {
      const base = new Date('2026-11-26T12:00:00.000Z');
      // Activo reciente -> vigente y sin fecha fija de expiración aún
      const activo = calcularVencimientoTracking(
        { estado: EN_PREPARACION, createdAt: new Date('2026-11-26T10:00:00.000Z') },
        base,
        24,
      );
      assert.equal(activo.vencido, false);
      assert.equal(activo.expiraEn, null);

      // Entregado hace 10 horas con TTL 24h -> vigente con fecha exacta de vencimiento
      const entregadoVigente = calcularVencimientoTracking(
        { estado: ENTREGADO, entregadoEn: new Date('2026-11-26T02:00:00.000Z') },
        base,
        24,
      );
      assert.equal(entregadoVigente.vencido, false);
      assert.equal(entregadoVigente.expiraEn, '2026-11-27T02:00:00.000Z');

      // Entregado hace 25 horas con TTL 24h -> vencido
      const entregadoVencido = calcularVencimientoTracking(
        { estado: ENTREGADO, entregadoEn: new Date('2026-11-25T11:00:00.000Z') },
        base,
        24,
      );
      assert.equal(entregadoVencido.vencido, true);
      const entrega = { estado: ENTREGADO, entregadoEn: new Date('2026-11-26T09:00:00.000Z') };
      assert.equal(calcularVencimientoTracking(entrega, new Date('2026-11-26T11:59:59.999Z')).vencido, false);
      assert.equal(calcularVencimientoTracking(entrega, new Date('2026-11-26T12:00:00.000Z')).vencido, true);

      // Pedido LLEVAR puede pasar directo de LISTO a ENTREGADO sin EN_RUTA
      assert.equal(esTransicionValida(LISTO, ENTREGADO, 'LLEVAR'), true);
      assert.equal(esTransicionValida(LISTO, EN_RUTA, 'LLEVAR'), false);
    });

    it('requireFeature exige todas las banderas cuando recibe un arreglo (ENABLE_DELIVERY + ENABLE_PUBLIC_ORDERS)', () => {
      const origDelivery = env.ENABLE_DELIVERY;
      const origPublic = env.ENABLE_PUBLIC_ORDERS;
      const mw = requireFeature(['ENABLE_DELIVERY', 'ENABLE_PUBLIC_ORDERS'], 'Portal apagado');
      const ejecutar = () => {
        let capturado = null;
        mw({}, {}, (err) => {
          capturado = err ?? null;
        });
        return capturado;
      };
      try {
        env.ENABLE_DELIVERY = false;
        env.ENABLE_PUBLIC_ORDERS = true;
        assert.equal(ejecutar()?.statusCode, 404);

        env.ENABLE_DELIVERY = true;
        env.ENABLE_PUBLIC_ORDERS = false;
        assert.equal(ejecutar()?.statusCode, 404);

        env.ENABLE_DELIVERY = true;
        env.ENABLE_PUBLIC_ORDERS = true;
        assert.equal(ejecutar(), null);
      } finally {
        env.ENABLE_DELIVERY = origDelivery;
        env.ENABLE_PUBLIC_ORDERS = origPublic;
      }
    });
  });

  describe('Anti-abuso del portal público (Turnstile, honeypot, tiempo mínimo y métricas)', () => {
    it('normaliza direcciones eliminando espacios extra y mayúsculas de forma consistente con PostgreSQL', () => {
      assert.equal(
        normalizarDireccion('  4a   Avenida 12-45,   Zona 10  '),
        '4a avenida 12-45, zona 10',
      );
      assert.equal(normalizarDireccion(''), '');
    });

    it('verificarCaptcha permite siempre en modo none y falla cerrado en turnstile ante error, timeout o ausencia', async () => {
      const resNone = await verificarCaptcha({ provider: 'none', token: '' });
      assert.equal(resNone.ok, true);

      // Falta secreto -> falla cerrado
      const sinSecreto = await verificarCaptcha({
        provider: 'turnstile',
        secretKey: '',
        token: 'tok-123',
      });
      assert.equal(sinSecreto.ok, false);
      assert.equal(sinSecreto.reason, 'CAPTCHA_NOT_CONFIGURED');

      // Falta token -> falla cerrado
      const sinToken = await verificarCaptcha({
        provider: 'turnstile',
        secretKey: 'sec-test',
        token: '   ',
      });
      assert.equal(sinToken.ok, false);
      assert.equal(sinToken.reason, 'CAPTCHA_TOKEN_MISSING');

      // Respuesta inválida de Cloudflare -> falla cerrado
      const invalido = await verificarCaptcha({
        provider: 'turnstile',
        secretKey: 'sec-test',
        token: 'tok-bad',
        fetchImpl: async () => ({
          ok: true,
          json: async () => ({ success: false, 'error-codes': ['invalid-input-response'] }),
        }),
      });
      assert.equal(invalido.ok, false);
      assert.equal(invalido.reason, 'CAPTCHA_INVALID');

      // Proveedor caído (excepción de red) -> falla cerrado
      const caido = await verificarCaptcha({
        provider: 'turnstile',
        secretKey: 'sec-test',
        token: 'tok-123',
        fetchImpl: async () => {
          throw new Error('ECONNREFUSED');
        },
      });
      assert.equal(caido.ok, false);
      assert.equal(caido.reason, 'CAPTCHA_PROVIDER_ERROR');

      // Timeout -> falla cerrado
      const timeout = await verificarCaptcha({
        provider: 'turnstile',
        secretKey: 'sec-test',
        token: 'tok-123',
        timeoutMs: 30,
        fetchImpl: async (_url, opts) =>
          new Promise((_resolve, reject) => {
            opts.signal.addEventListener('abort', () => {
              const err = new Error('aborted');
              err.name = 'AbortError';
              reject(err);
            });
          }),
      });
      assert.equal(timeout.ok, false);
      assert.equal(timeout.reason, 'CAPTCHA_PROVIDER_TIMEOUT');

      // Respuesta exitosa -> ok
      const valido = await verificarCaptcha({
        provider: 'turnstile',
        secretKey: 'sec-test',
        token: 'tok-ok',
        ip: '203.0.113.10',
        fetchImpl: async () => ({
          ok: true,
          json: async () => ({ success: true }),
        }),
      });
      assert.equal(valido.ok, true);
    });

    it('rechaza honeypot lleno y tiempo mínimo no cumplido con respuesta genérica e incrementa métricas', async () => {
      const origMin = env.PUBLIC_ORDERS_MIN_FORM_SECONDS;
      const origProv = env.PUBLIC_ORDERS_CAPTCHA_PROVIDER;
      reiniciarMetricasRechazosPublicos();
      try {
        env.PUBLIC_ORDERS_MIN_FORM_SECONDS = 3;
        env.PUBLIC_ORDERS_CAPTCHA_PROVIDER = 'none';

        await assert.rejects(
          () =>
            validarProteccionesPreviasPublicas(
              { empresaWeb: 'https://bot.example', formIniciadoEn: Date.now() - 10_000 },
              { ipAddress: '127.0.0.1' },
            ),
          (err) => err.statusCode === 429 && err.message === MENSAJE_RECHAZO_ANTI_ABUSO,
        );

        await assert.rejects(
          () =>
            validarProteccionesPreviasPublicas(
              { empresaWeb: '', formIniciadoEn: Date.now() - 500 },
              { ipAddress: '127.0.0.1' },
            ),
          (err) => err.statusCode === 429 && err.message === MENSAJE_RECHAZO_ANTI_ABUSO,
        );

        await assert.doesNotReject(() =>
          validarProteccionesPreviasPublicas(
            { empresaWeb: '', formIniciadoEn: Date.now() - 5000 },
            { ipAddress: '127.0.0.1' },
          ),
        );

        const metricas = obtenerMetricasRechazosPublicos();
        assert.equal(metricas.total, 2);
        assert.equal(metricas.porMotivo.HONEYPOT_TRIGGERED, 1);
        assert.equal(metricas.porMotivo.MIN_FORM_TIME_NOT_MET, 1);
      } finally {
        env.PUBLIC_ORDERS_MIN_FORM_SECONDS = origMin;
        env.PUBLIC_ORDERS_CAPTCHA_PROVIDER = origProv;
      }
    });

    it('deriva llaves de advisory lock de 64 bits deterministas y aisladas por ámbito', () => {
      const kGlobal1 = claveAdvisoryLockPublico('global', 1);
      const kGlobal1b = claveAdvisoryLockPublico('global', 1);
      const kGlobal2 = claveAdvisoryLockPublico('global', 2);
      const kTel = claveAdvisoryLockPublico('tel', 1, '55110001');
      const kDir = claveAdvisoryLockPublico('dir', 1, '6a avenida 10-25 zona 10');

      assert.equal(kGlobal1, kGlobal1b);
      assert.notEqual(kGlobal1, kGlobal2);
      assert.notEqual(kGlobal1, kTel);
      assert.notEqual(kTel, kDir);

      // Rango válido de bigint con signo en PostgreSQL
      const MIN_INT64 = -(2n ** 63n);
      const MAX_INT64 = 2n ** 63n - 1n;
      for (const k of [kGlobal1, kGlobal2, kTel, kDir]) {
        const val = BigInt(k);
        assert.ok(val >= MIN_INT64 && val <= MAX_INT64, `Llave fuera de rango int64: ${k}`);
      }
    });

    it('Fase 4: omite motivoCierre, devuelve mensajeCierre genérico y oculta notas internas en pedidos no WEB', () => {
      assert.equal(
        obtenerMensajeCierrePublico(CANCELADO),
        'Tu pedido fue cancelado. Si tienes dudas, comunícate con la sucursal.',
      );
      assert.equal(
        obtenerMensajeCierrePublico(FALLIDO),
        'No pudimos completar la entrega de tu pedido. Comunícate con la sucursal.',
      );
      assert.equal(obtenerMensajeCierrePublico(ENTREGADO), null);

      const base = {
        trackingToken: '0123456789abcdef01234567',
        numeroPedido: 'DOM-000123',
        tipoEntrega: 'DELIVERY',
        origen: 'POS',
        estado: CANCELADO,
        modalidadPago: ModalidadPagoDomicilio.CONTRA_ENTREGA,
        metodoPagoEsperado: 'EFECTIVO',
        clienteNombreSnapshot: 'Juan Perez',
        zonaNombreSnapshot: 'Zona 10',
        tiempoEstimadoMin: 30,
        subtotalPlatillos: 80,
        costoEnvio: 15,
        total: 95,
        observaciones: 'NOTA INTERNA CAJERO',
        motivoCierre: 'TEXTO INTERNO CONFIDENCIAL',
        createdAt: new Date(),
        updatedAt: new Date(),
        detalles: [
          { id: 1, nombrePlatillo: 'Combo', cantidad: 1, precioUnitario: 80, subtotal: 80, notas: 'NOTA INTERNA LINEA' },
        ],
        historial: [{ estadoNuevo: CANCELADO, createdAt: new Date(), observacion: 'HISTORIAL INTERNO' }],
      };

      const pubPos = formatearSeguimientoPublico(base, { codigo: 'SUC-01', nombre: 'Central', direccion: null, telefono: '22334455' });
      assert.equal('motivoCierre' in pubPos, false);
      assert.equal(pubPos.mensajeCierre, 'Tu pedido fue cancelado. Si tienes dudas, comunícate con la sucursal.');
      assert.equal(pubPos.observaciones, null);
      assert.equal(pubPos.detalles[0].notas, null);
      const jsonPos = JSON.stringify(pubPos);
      assert.ok(!jsonPos.includes('TEXTO INTERNO CONFIDENCIAL'));
      assert.ok(!jsonPos.includes('NOTA INTERNA CAJERO'));
      assert.ok(!jsonPos.includes('NOTA INTERNA LINEA'));
      assert.ok(!jsonPos.includes('HISTORIAL INTERNO'));

      // En pedidos origen WEB sí se conservan las observaciones/notas que escribió el propio cliente
      const pubWeb = formatearSeguimientoPublico({ ...base, origen: 'WEB', estado: EN_RUTA }, null);
      assert.equal(pubWeb.mensajeCierre, null);
      assert.equal(pubWeb.observaciones, 'NOTA INTERNA CAJERO');
      assert.equal(pubWeb.detalles[0].notas, 'NOTA INTERNA LINEA');
    });
  });

  describe('Fase 5: Recargo configurable para servicio a domicilio (calcularPrecioDomicilio)', () => {
    it('devuelve precio base intacto cuando está inactivo, valor=0 o precioBase=0 (cortesía)', () => {
      assert.deepEqual(calcularPrecioDomicilio(65, { activo: false, tipo: 'PORCENTAJE', valor: 15, redondeoA: 1 }), {
        precioBase: 65,
        precioFinal: 65,
        recargoUnitario: 0,
      });
      assert.deepEqual(calcularPrecioDomicilio(65, { activo: true, tipo: 'MONTO_FIJO', valor: 0, redondeoA: 0 }), {
        precioBase: 65,
        precioFinal: 65,
        recargoUnitario: 0,
      });
      assert.deepEqual(calcularPrecioDomicilio(0, { activo: true, tipo: 'MONTO_FIJO', valor: 10, redondeoA: 0 }), {
        precioBase: 0,
        precioFinal: 0,
        recargoUnitario: 0,
      });
    });

    it('calcula recargo porcentual y monto fijo con redondeo half-up (0.25, 0.50, 1.00) y piso en precioBase', () => {
      // Porcentaje exacto sin redondeo
      assert.deepEqual(calcularPrecioDomicilio(65, { activo: true, tipo: 'PORCENTAJE', valor: 10, redondeoA: 0 }), {
        precioBase: 65,
        precioFinal: 71.5,
        recargoUnitario: 6.5,
      });
      // Monto fijo
      assert.deepEqual(calcularPrecioDomicilio(65, { activo: true, tipo: 'MONTO_FIJO', valor: 5.5, redondeoA: 0 }), {
        precioBase: 65,
        precioFinal: 70.5,
        recargoUnitario: 5.5,
      });
      // Redondeo half-up a 0.50: 10.25 -> 10.50
      assert.deepEqual(calcularPrecioDomicilio(10, { activo: true, tipo: 'PORCENTAJE', valor: 2.5, redondeoA: 0.5 }), {
        precioBase: 10,
        precioFinal: 10.5,
        recargoUnitario: 0.5,
      });
      // Redondeo half-up a 0.25: 10 + 1.125 = 11.125 -> 11.25
      assert.deepEqual(calcularPrecioDomicilio(10, { activo: true, tipo: 'MONTO_FIJO', valor: 1.13, redondeoA: 0.25 }), {
        precioBase: 10,
        precioFinal: 11.25,
        recargoUnitario: 1.25,
      });
      // Nunca por debajo del precio base (10.10 + 1% = 10.201; redondeo a Q1 daría 10.00 -> piso 10.10)
      assert.deepEqual(calcularPrecioDomicilio(10.1, { activo: true, tipo: 'PORCENTAJE', valor: 1, redondeoA: 1 }), {
        precioBase: 10.1,
        precioFinal: 10.1,
        recargoUnitario: 0,
      });
    });

    it('respeta interruptor aplicaAMenusEspeciales y resuelve variantes Papotas / Combo en catálogo', () => {
      const cfgNoEsp = { activo: true, tipo: 'PORCENTAJE', valor: 10, redondeoA: 0, aplicaAMenusEspeciales: false };
      assert.equal(calcularPrecioDomicilio(50, cfgNoEsp, { esMenuEspecial: true }).precioFinal, 50);
      assert.equal(calcularPrecioDomicilio(50, cfgNoEsp, { esMenuEspecial: false }).precioFinal, 55);

      const cfgActivo = { activo: true, tipo: 'PORCENTAJE', valor: 10, redondeoA: 0.5, aplicaAMenusEspeciales: true };
      const platilloPapas = { nombre: 'Hamburguesa con papas', categoria: { nombre: 'Fuertes' } };
      const preciosPapas = calcularPreciosDomicilioPlatillo(platilloPapas, 60, cfgActivo, false);
      assert.equal(preciosPapas.precioDomicilio, 66);
      assert.equal(preciosPapas.precioPapotasDomicilio, 72.5); // (60+6)*1.10 = 72.60 -> redondeo 0.50 = 72.50

      const bebida = { nombre: 'Horchata natural', categoria: { nombre: 'Bebidas Naturales' } };
      const preciosBeb = calcularPreciosDomicilioPlatillo(bebida, 15, cfgActivo, false);
      assert.equal(preciosBeb.precioDomicilio, 16.5);
      assert.equal(preciosBeb.precioComboDomicilio, 11); // combo base Q10 * 1.10 = Q11

      // Inactivo devuelve objeto vacío (no altera contrato)
      assert.deepEqual(calcularPreciosDomicilioPlatillo(platilloPapas, 60, { activo: false, valor: 10 }, false), {});
    });
  });
});
