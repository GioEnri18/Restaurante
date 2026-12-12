# POS Restaurante Guatemala — Sistema Punto de Venta Modular

Sistema de Punto de Venta (POS) diseñado para restaurantes en Guatemala, con control de moneda en **Quetzales (`GTQ` / `Q`)**, cálculo fiscal con **IVA 12% incluido** (Decreto 27-92), manejo de recetas e inventario en **libras (`lb`) y onzas (`oz`, `1 lb = 16 oz`)**, **control RBAC por rol y permisos**, **auditoría inmutable**, y facturas emitidas como **comprobante interno** (no se certifican ante la SAT), **multi-sucursal**, **delivery** y **reservas**.

---

## Arquitectura y Tecnologías

### Backend (`backend/`)
- **Runtime y lenguaje:** Node.js 22+ en **JavaScript puro (CommonJS `.js`)**.
- **Framework HTTP:** Express 4 con arquitectura **MVC estricta** (`models/`, `services/`, `controllers/`, `routes/`, `middlewares/`, `config/`, `database/`).
- **ORM y Base de Datos:** Sequelize 6 + **PostgreSQL 16** (`pg`), con migraciones SQL versionadas (`schema_migrations`), bloqueo pesimista `SELECT ... FOR UPDATE`, rollbacks explícitos, callbacks `onAfterCommit` y timeouts anti-cola (`REQUEST_TIMEOUT_MS`, `DB_LOCK_TIMEOUT_MS`, `DB_STATEMENT_TIMEOUT_MS`).
- **Seguridad:** JWT almacenado en cookie `httpOnly` (`SameSite=Lax`, `Secure` automático en producción), protección CSRF (`X-Requested-With` + validación de `Origin`), `bcryptjs`, `helmet`, `cors` con credenciales, rate limiting exclusivo en `POST /auth/login` (clave IP + usuario), mitigación de enumeración de usuarios y trigger PostgreSQL que impide `UPDATE`/`DELETE` sobre `auditoria_logs`.
- **Zona horaria:** Fechas normalizadas con `luxon` en `America/Guatemala` y leídas siempre en UTC desde PostgreSQL.
- **Reportes:** Exportación nativa a PDF (`pdfkit`) y Excel (`exceljs`).

### Frontend (`frontend/`)
- **Stack:** React 19 + TypeScript estricto + Tailwind CSS 3.4 + Vite 6 + Zustand + Recharts.
- **Patrón:** MVC + Adapter (`src/config/env.ts`, `src/models/`, `src/adapters/`, `src/services/`, `src/store/`, `src/ui/components/<dominio>/`, `src/ui/pages/`).
- **Autenticación:** Sin `localStorage`; las peticiones envían la cookie `httpOnly` (`credentials: 'include'`) y restauran sesión vía `GET /api/v1/auth/me`.

---

## Estructura del Repositorio

```text
.
├── backend/
│   ├── src/
│   │   ├── app.js                     # Configuración Express, Helmet, CORS, Cookies, CSRF y timeouts
│   │   ├── server.js                  # Bootstrap y apagado limpio
│   │   ├── config/                    # env.js (Zod), constants.js, database.js (Sequelize + withTransaction)
│   │   ├── models/                    # 32 modelos Sequelize, enums y asociaciones relacionales
│   │   ├── services/                  # Lógica de negocio (menu, menus-especiales, platillos, checkout, domicilios, recargo-domicilio)
│   │   ├── controllers/               # Controladores MVC de los 10 dominios
│   │   ├── routes/                    # Enrutadores /api/v1 y validaciones Zod
│   │   ├── middlewares/               # authenticate, authorize, csrfProtection, validate, requestTimeout, errorHandler
│   │   ├── shared/                    # AppError, AuditService, UnitConversionService, dates.js, tax.js
│   │   └── database/                  # migrate.js, seed.js, checkSyntax.js y migrations/*.sql
│   ├── tests/                         # Pruebas unitarias e integración (node:test)
│   ├── Dockerfile                     # Imagen multi-stage no-root
│   └── eslint.config.js
├── frontend/
│   ├── src/
│   │   ├── config/                    # env.ts (variables VITE_*)
│   │   ├── models/                    # Modelos de dominio TypeScript
│   │   ├── adapters/                  # Traducción estricta JSON API -> modelos (sin any)
│   │   ├── services/                  # Cliente HTTP (cookies httpOnly) y servicios por dominio
│   │   ├── store/                     # Estado global Zustand
│   │   └── ui/                        # Componentes modulares por dominio y 11 vistas (incluye Domicilios)
│   ├── Dockerfile                     # Build Vite + Nginx SPA + proxy /api/
│   └── eslint.config.js
├── postman/                           # Colección Postman v2.1 (77 rutas) + Environment + scripts de carga/integridad
├── .github/workflows/ci.yml           # Pipeline CI (check, typecheck, lint, test con PostgreSQL, build)
└── docker-compose.yml                 # PostgreSQL local o stack completo (--profile full)
```

---

## Requisitos Previos

- **Node.js** `>= 22.0.0` y **npm** `>= 10.0.0`
- **Docker** y **Docker Compose** (para PostgreSQL 16 o despliegue completo)

---

## Configuración de Variables de Entorno

1. **Raíz del repositorio (Docker Compose):**
   Crea `.env` localmente. Define `POSTGRES_USER`, `POSTGRES_PASSWORD` y `POSTGRES_DB`. Usa el mismo usuario, contraseña y nombre de base en la conexión de desarrollo del backend.

2. **Backend (`backend/.env`, plantilla en `backend/.env.example`):**
   Crea `backend/.env` para arrancar la API fuera de Docker. Variables principales:
   - `DATABASE_URL` / `DATABASE_URL_TEST`: conexión PostgreSQL principal y de pruebas.
   - `JWT_SECRET`: obligatorio; en `NODE_ENV=production` exige mínimo 32 caracteres aleatorios sin palabras de ejemplo.
   - `TRUST_PROXY`: `false` en desarrollo local; configurar (`1` o subred) detrás de proxy inverso.
   - `AUTH_RATE_LIMIT_WINDOW_MS` (`900000`) / `AUTH_RATE_LIMIT_MAX` (`10`): límite exclusivo en `POST /auth/login`.
   - `AUTH_COOKIE_NAME`, `AUTH_COOKIE_SAMESITE`, `AUTH_COOKIE_SECURE`, `CSRF_PROTECTION_ENABLED`.
   - `REQUEST_TIMEOUT_MS`, `DB_POOL_MAX`, `DB_LOCK_TIMEOUT_MS`, `DB_STATEMENT_TIMEOUT_MS`.
   - `DEFAULT_TIMEZONE=America/Guatemala`, `IVA_RATE=0.12`, `UNIT_OZ_PER_LB=16`.
   - `ALLOW_SEED_IN_PRODUCTION=false`, `SEED_ADMIN_PASSWORD`, `SEED_CAJERO_PASSWORD`, `SEED_MESERO_PASSWORD`.
   - **Servicio a Domicilio y Portal Público:**
     - `ENABLE_DELIVERY` (default `false`): habilita el módulo interno (`/api/v1/domicilios` y `/api/v1/reportes/domicilios`).
     - `ENABLE_PUBLIC_ORDERS` (default `false`): habilita el portal público sin login (`/api/v1/public/*`). Requiere **ambos** (`ENABLE_DELIVERY=true` y `ENABLE_PUBLIC_ORDERS=true`); activar solo `ENABLE_DELIVERY` no expone ningún endpoint anónimo.
     - `DELIVERY_BLOQUEAR_CIERRE_CON_PENDIENTES` (default `true`): impide cerrar la caja mientras existan pedidos `CONTRA_ENTREGA` entregados sin liquidar.
     - `DELIVERY_CLIENTE_BUSQUEDA_WINDOW_MS` (`60000`), `DELIVERY_CLIENTE_BUSQUEDA_MAX` (`30`), `DELIVERY_CLIENTE_BUSQUEDA_LIMIT` (`5`): rate limit y tope de resultados en búsqueda de clientes por teléfono.
     - El enlace de seguimiento vence tres horas después de finalizar el pedido o cuando el cliente confirma la recepción. La variable anterior `DELIVERY_TRACKING_TTL_HORAS` ya no controla este plazo.
   - **Auditoría de investigación:**
     - `AUDIT_IMPACTO_ALTO_Q` (default `500`): monto en Quetzales a partir del cual egresos, mermas, ajustes o compras escalan a severidad `ALTA`.
     - `AUDIT_DIFERENCIA_CAJA_ALTA_Q` (default `50`): diferencia de arqueo de caja (`|contado - esperado|`) en Quetzales que escala a `ALTA`.
     - `AUDIT_REPETICION_UMBRAL` (default `3`): ocurrencias repetitivas en un mismo turno (o aprobador recurrente) que disparan alerta y/o severidad `ALTA`.
     - `AUDIT_EXPORT_MAX_ROWS` (default `10000`): límite máximo de filas permitidas por exportación CSV.

3. **Frontend (`frontend/.env`):**
   Crea `frontend/.env` si necesitas sobrescribir la URL local de la API. Define `VITE_API_BASE_URL` y guarda las credenciales en el backend. Vite expone las variables `VITE_*` al navegador. Para activar la interfaz interna de domicilios define `VITE_ENABLE_DELIVERY=true` junto con `ENABLE_DELIVERY=true` en el backend; para exponer además el portal público `/pedir`, define `VITE_ENABLE_PUBLIC_ORDERS=true` y `ENABLE_PUBLIC_ORDERS=true`.

---

## Ejecución en Desarrollo Local

```bash
# 0. Variables: .env en la raíz (POSTGRES_USER/PASSWORD/DB) y backend/.env a partir de la plantilla.
#    En backend/.env pon en DATABASE_URL el mismo usuario, contraseña y base del .env raíz,
#    un JWT_SECRET aleatorio (openssl rand -hex 32) y, si quieres, SEED_*_PASSWORD propias
#    (sin ellas el seed de desarrollo usa contraseñas de demostración conocidas).
cp backend/.env.example backend/.env

# 1. Levantar PostgreSQL 16
docker compose up -d

# 2. Instalar dependencias exactamente como en el lockfile (npm ci: no modifica package-lock.json)
npm run backend:install
npm run frontend:install

# 3. Aplicar migraciones SQL versionadas y cargar datos iniciales (solo desarrollo)
npm run backend:migrate
npm run backend:seed

# 4. Levantar backend (puerto 4000) y frontend (puerto 5173)
npm run backend:dev
npm run frontend:dev
```

> **Advertencia sobre usuarios de prueba (solo desarrollo):**
> El script `backend/src/database/seed.js` **se bloquea automáticamente si `NODE_ENV=production`** (salvo que se establezca explícitamente `ALLOW_SEED_IN_PRODUCTION=true` y se definan contraseñas seguras por entorno). En desarrollo local crea 3 cuentas de demostración (`admin`, `cajero`, `mesero`) cuyas contraseñas se leen de `SEED_*_PASSWORD` (o defaults locales de desarrollo). **Nunca uses estas credenciales en producción.**

---

## Despliegue Completo con Docker

Configura el archivo `.env` local de la raíz. Debe incluir un `JWT_SECRET` aleatorio de al menos 32 caracteres y `APP_DB_USER`/`APP_DB_PASSWORD` para el usuario de base de datos de la API. Después ejecuta:

```bash
docker compose --profile full up -d --build
```

- Entrada única (nginx del frontend): `http://localhost:8080`. En producción, el HTTPS lo termina un proxy delante de ese puerto (Caddy, Traefik, el nginx del servidor o el balanceador), con `TRUST_PROXY=2` y `CORS_ORIGIN` apuntando a la URL `https://`.
- La API **no** publica puertos: solo se alcanza por nginx en `/api/v1`. Disponibilidad: `/api/v1/health/ready`, que verifica PostgreSQL.
- PostgreSQL solo escucha en `127.0.0.1`. En un servidor de producción, elimina su sección `ports`.
- En cada despliegue, el servicio `migrator` aplica las migraciones con el usuario dueño (`POSTGRES_USER`) y crea o actualiza `APP_DB_USER`, miembro de `pos_app_rol`. La API se conecta con ese usuario: sin DDL, sin borrar ventas, facturas ni caja, y la auditoría es de solo `INSERT`/`SELECT`.
- Al desplegar estos cambios, los JWT emitidos antes de la migración de sesiones quedan inválidos y los usuarios deben volver a iniciar sesión.

**Servidor propio (VPS) con HTTPS:** sigue [deploy/vps/README.md](deploy/vps/README.md) (Caddy + este mismo stack, respaldos y migración de datos desde Render).

### Fotos de platillos

El administrador puede agregar o cambiar fotos en Inventario → Recetas y Precios. La API admite un JPG, PNG o WebP sin animación de hasta 5.000.000 bytes y 20 megapíxeles. Solo conserva una miniatura WebP de hasta 480 px por lado y 10.000 bytes. PostgreSQL guarda la ruta relativa de la foto.

Docker guarda las miniaturas en el volumen `platillos_media`. El backend escribe en el volumen y Nginx lo monta en modo de solo lectura para servir las fotos bajo `/media/platillos/`. Si hay un proxy HTTPS delante de Nginx, configúralo para aceptar solicitudes de al menos 6 MB. Fuera de Docker, la API sirve las fotos desde `backend/media/platillos` por defecto (`MEDIA_STORAGE=local`).

Para despliegues con disco efímero (como Render), configura `MEDIA_STORAGE=db`: las miniaturas WebP (<= 10 KB) se guardan en la tabla `platillo_fotos` en PostgreSQL, se sirven en `/media/platillos/:nombre` con `ETag` (SHA-256), respuesta `304 Not Modified`, caché inmutable y respaldo automático hacia las fotos base incluidas en el repositorio. Para migrar fotos existentes en disco hacia PostgreSQL (idempotente):

```bash
npm --prefix backend run db:migrar-fotos
```

---

## Despliegue en Producción (Vercel + Render + Cloudflare)

> **Advertencia importante sobre el plan gratuito (Free) de Render:**
> El plan Free de Render hiberna la API tras inactividad (arranques en frío de 30–50 s que interrumpen la operación en caja), utiliza disco local efímero (requiere `MEDIA_STORAGE=db`) y las bases de datos PostgreSQL Free tienen vigencia limitada (expiran y se eliminan tras 30 días). Para operación real de un restaurante, utiliza al menos un plan **Starter/Paid** tanto en la API como en PostgreSQL y habilita respaldos periódicos.

### Respaldo y restauración en Render / PostgreSQL gestionado

Usa siempre la URL de dueño (`DATABASE_MIGRATION_URL`) para respaldos y restauraciones:

```bash
# Respaldo lógico comprimido (incluye tabla platillo_fotos si MEDIA_STORAGE=db)
pg_dump "$DATABASE_MIGRATION_URL" -Fc -f "backup_pos_$(date +%Y%m%d_%H%M).dump"

# Restauración y verificación en base temporal (recomendado mensualmente)
pg_restore --clean --if-exists --no-owner -d "$DATABASE_URL_RESTORE_TEST" backup_pos_YYYYMMDD_HHMM.dump
```

### Checklist manual de puesta en marcha (Vercel, Render y Cloudflare)

1. **Vercel (`frontend/vercel.json` y variables):**
   - `frontend/vercel.json` ya apunta los rewrites `/api/:path*` y `/media/:path*` a `https://pos-restaurante-api.onrender.com` (actualízalo si cambias el nombre del servicio en Render).
   - Configura `VITE_API_BASE_URL=/api/v1` (mismo origen vía proxy Vercel), `VITE_SHOW_DEMO_LOGIN=false`, y `VITE_ENABLE_DELIVERY` / `VITE_ENABLE_PUBLIC_ORDERS` según necesidad.
   - Si activas Cloudflare Turnstile, crea el sitio en Cloudflare Dashboard y configura `VITE_TURNSTILE_SITE_KEY`.
2. **Render (variables y mínimo privilegio):**
   - Mantén `DATABASE_MIGRATION_URL` apuntando al dueño de la BD (para `MIGRATE_ON_START=true` y `npm run db:crear-rol-app`).
   - Ejecuta una vez en el Shell de Render: `APP_DB_USER=pos_app APP_DB_PASSWORD=<clave>=16+ npm run db:crear-rol-app` (si el plan de Render permite `CREATEROLE`) y apunta `DATABASE_URL` a ese usuario miembro de `pos_app_rol`. Si la API arranca conectada como dueño en producción, registrará el evento `DB_ROL_SOBREPRIVILEGIADO` como advertencia visible.
   - Configura `AUTH_COOKIE_SAMESITE=lax`, `AUTH_COOKIE_SECURE=true`, `CORS_ORIGIN=https://<tu-dominio-vercel>`, `TRUST_PROXY=2` (para `Cliente → Vercel → Render`), `RATE_LIMIT_STORE=postgres`, `RATE_LIMIT_FAIL_OPEN=true`, `MEDIA_STORAGE=db`, `INVENTARIO_PERMITIR_STOCK_NEGATIVO=true`.
   - Si activas Cloudflare Turnstile: configura `PUBLIC_ORDERS_CAPTCHA_PROVIDER=turnstile` y `TURNSTILE_SECRET_KEY`.
3. **Verificación post-despliegue:**
   - Confirma login con cookie `SameSite=Lax` + `HttpOnly` + `Secure` y carga de fotos bajo `/media/platillos/*.webp` con `ETag`/`304`.
   - Verifica `TRUST_PROXY` enviando `curl -i -H "X-Forwarded-For: 198.51.100.77" https://<tu-dominio-vercel>/api/v1/health` y comprobando en los logs JSON de Render que `req.ip` refleje tu IP pública real.

### Menú base de Restaurante Exprés BX

La migración incorpora el catálogo permanente en las sucursales activas y un trigger de PostgreSQL lo precarga al insertar una nueva sucursal activa. Para reponer productos faltantes por SKU, ejecuta el comando con el código de la sucursal.

```bash
npm --prefix backend run db:cargar-menu-base -- SUC-01
# En el stack Docker
docker compose exec backend npm run db:cargar-menu-base -- SUC-01
```

La carga crea borradores por SKU y puede repetirse sin duplicar productos ni sobrescribir recetas, precios o fotos editadas. Las fotos iniciales WebP se sirven desde la aplicación y las que suba el administrador se guardan en el volumen. Los gramajes son pruebas por porción almacenadas en onzas en el POS. Los insumos nuevos empiezan sin existencias y sin costo registrado. Los combos requieren composición y las bebidas envasadas requieren definir su control por presentación. Antes de habilitar cualquier producto, confirma su receta, registra los costos de compra y asigna el precio de venta. Los menús de temporada se siguen gestionando por fechas desde Menús Especiales.

### Demostración BX en una sucursal aislada

Ejecuta el comando desde el backend después de migrar. Configura `BX_DEMO_PASSWORD` en el entorno del proceso con una contraseña de al menos 16 caracteres, letras y números. El usuario `cajero_demo_bx` entra a la sucursal `QA-BX-DEMO` con los permisos necesarios para probar caja y ventas. La primera activación carga precios, existencias, una compra y recetas ficticias en esa sucursal. Reactivar conserva los movimientos que ya se hicieron y cambia la contraseña de la cuenta de prueba.

```bash
npm run db:demo-bx -- activar
npm run db:demo-bx -- desactivar
```

Al desactivar se revocan las sesiones del cajero y se retira la sucursal de uso. Su historial queda disponible para una futura reactivación y sus datos quedan separados de las sucursales operativas.

### Respaldos

Respalda y restaura el volumen `platillos_media` junto con PostgreSQL para conservar las fotos y sus rutas.

```bash
sh scripts/respaldo-bd.sh                                   # genera backups/<base>_<fecha>.dump
sh scripts/verificar-restauracion.sh backups/<archivo>.dump pos_restaurante_gt
```

La verificación restaura el respaldo en una base temporal y compara las filas de cada tabla con la base de origen. También revisa las migraciones y los triggers de auditoría, y al final borra la base temporal. Un respaldo que nunca se restauró no está comprobado.

---

## Módulo de Auditoría de Investigación

La bitácora `auditoria_logs` es estrictamente **APPEND-ONLY** (trigger `trg_auditoria_logs_inmutable` bloquea `UPDATE`/`DELETE`, trigger anti-`TRUNCATE` y `pos_app_rol` solo tiene `SELECT` e `INSERT`). Cada evento de negocio se registra dentro de la misma transacción Sequelize y centraliza la redacción de secretos/tarjetas (`[REDACTADO]`) en `AuditService`.

- **Contexto de negocio persistido:** `actor_rol_codigo` (snapshot), `aprobador_id` (supervisor en control dual), `caja_sesion_id` (turno), `severidad` (`BAJA` | `MEDIA` | `ALTA`), `codigo_motivo` estandarizado, `impacto_financiero` en Q (con signo contable) y `correlacion_id` (UUID para agrupar eventos de una misma operación). Los registros históricos (`severidad IS NULL`) derivan su severidad en tiempo de lectura sin backfill.
- **Endpoints (`/api/v1/auditoria`):**
  - `GET /auditoria`: listado paginado con filtros unificados (`severidad`, `accion`, `usuarioId`, `aprobadorId`, `cajaSesionId`, `entidad`, `entidadId`, `impactoMin`, `impactoMax`, `fechaDesde`, `fechaHasta` en `America/Guatemala`).
  - `GET /auditoria/resumen`: KPIs agregados en SQL (`GROUP BY`), conteo por severidad, monto anulado, diferencia neta de caja, reimpresiones, rankings de usuarios/aprobadores y alertas automáticas de patrones repetitivos (`ANULACIONES_REPETIDAS_TURNO`, `APROBADOR_RECURRENTE`).
  - `GET /auditoria/:id`: detalle con diff antes/después, enlace a la entidad origen y eventos correlacionados.
  - `GET /auditoria/exportar`: descarga CSV por streaming (lotes de 500 filas, protección anti formula-injection, requiere permisos `auditoria:ver` + `auditoria:exportar` y audita su propia ejecución con `EXPORTAR_AUDITORIA`).
  - `GET /auditoria/nomina`: exclusivo `ADMIN`; `GESTION_NOMINA` permanece totalmente excluida de listados, resúmenes, detalles y exportaciones para el resto de roles.
- **Control de saldo negativo de inventario:** `INVENTARIO_PERMITIR_STOCK_NEGATIVO` (default `true`) permite vender sin existencias para compensar luego con compras; si se configura en `false`, el checkout rechaza la venta listando los insumos faltantes. Al cruzar de `>= 0` a `< 0` se emite una sola vez `STOCK_NEGATIVO_GENERADO` en la misma transacción con el `correlacion_id` de la venta (severidad `MEDIA`, escala a `ALTA` si el déficit alcanza `AUDIT_STOCK_NEGATIVO_ALTO_OZ`, default `16` oz). Los insumos con déficit se consultan en `GET /api/v1/inventario/en-negativo`, en el filtro **En negativo** de Inventario y en el indicador de Reportes.

---

## Módulo de Servicio a Domicilio

Activado mediante `ENABLE_DELIVERY=true` (backend) y `VITE_ENABLE_DELIVERY=true` (frontend), sin alterar los flujos existentes de `MOSTRADOR`, `LLEVAR`, `MESA` ni la columna legada `ventas.datos_delivery_json`. El portal público `/pedir` y `/api/v1/public/*` permanece oculto y bloqueado (404) hasta activar adicionalmente `ENABLE_PUBLIC_ORDERS=true` y `VITE_ENABLE_PUBLIC_ORDERS=true`.

- **Entidades y catálogo:** `zonas_entrega` (tarifa de envío IVA 12% incluido, tiempo estimado y pedido mínimo), `recargos_domicilio` (recargo de precios a domicilio por sucursal), `clientes` (teléfono único normalizado por sucursal), `direcciones_entrega`, `pedidos_domicilio` (con snapshots inmutables de tarifa/cliente/dirección e idempotencia), `pedido_domicilio_detalles` (con snapshot opcional de `precio_base_unitario` y `recargo_unitario`) y `pedido_domicilio_historial` (append-only).
- **Ciclo de estados (bloqueo optimista):** `NUEVO → EN_PREPARACION → LISTO → EN_RUTA → ENTREGADO`, con salidas `CANCELADO` (antes de despachar) y `FALLIDO` (desde `EN_RUTA`). Sincroniza automáticamente `comandas.estado_cocina` (`LISTO ↔ LISTA`).
- **Modalidades de pago y desacople de caja (`PENDIENTE_COBRO`):**
  - `PREPAGADO`: reutiliza el núcleo transaccional `CheckoutService.ejecutarVentaEnTransaccion` al crear el pedido (venta + factura + comanda + caja + descuento de inventario + auditoría en la misma transacción).
  - `CONTRA_ENTREGA`: al avanzar a `EN_PREPARACION` o `EN_RUTA`, factura la venta en estado `PENDIENTE_COBRO` con `ventas.caja_sesion_id = NULL` (protegido por `CHECK`), descontando inventario **sin exigir caja abierta** para que cocina pueda operar antes de abrir turno. Al marcar `ENTREGADO`, el cajero liquida en `POST /api/v1/domicilios/pedidos/:id/liquidar` dentro de la caja abierta actual: registra `cobrado_en` y `cobrado_por_id` (preservando `usuario_id` del creador), concilia diferencias del repartidor y audita según `AUDIT_DIFERENCIA_CAJA_ALTA_Q`.
  - **Reportes por fecha de cobro e indicador `porCobrar`:** los reportes financieros filtran ventas `COMPLETADA` por `COALESCE(cobrado_en, created_at)` (índice de expresión `idx_ventas_sucursal_estado_cobrado_en`) para que los pedidos cobrados al día siguiente cuadren con el arqueo de caja; `GET /api/v1/reportes/resumen` (y sus exportaciones PDF/Excel) incluye además el indicador informativo `porCobrar` (`cantidad`, `monto`) sin sumarlo a ingresos cobrados.
- **Mermas y anulaciones automáticas:** `CANCELADO` en `NUEVO` no genera merma; `CANCELADO` tras iniciar preparación o `FALLIDO` generan merma automática por receta (`PEDIDO_NO_ENTREGADO`). Si el pedido tenía factura `PENDIENTE_COBRO` sin cobro en caja, su anulación (`desdePedidoDomicilio: true`) reintegra inventario y registra la merma **sin exigir caja abierta**. Si era `PREPAGADO`, exige autorización de supervisor (`facturas:anular`) y caja abierta para reintegrar el cobro.
- **Recargo configurable por sucursal (`DELIVERY`):**
  - Configurado en la tabla `recargos_domicilio` mediante `GET /api/v1/domicilios/recargo`, `PUT /api/v1/domicilios/recargo` y `POST /api/v1/domicilios/recargo/previsualizar` (permiso `domicilios:configurar`, auditado con `RECARGO_DOMICILIO_MODIFICADO` severidad `MEDIA` y editable desde Domicilios → **Precios a domicilio**).
  - Soporta modo `PORCENTAJE` o `MONTO_FIJO`, redondeo opcional (`NINGUNO`, `Q0_25`, `Q0_50`, `Q1_00`, al más cercano y nunca por debajo del precio base) e interruptor para incluir menús especiales.
  - Aplica **exclusivamente** a `tipoEntrega = DELIVERY` (tanto en portal público `/public/menu` como en pedidos POS `/ventas/menu`), nunca a `MOSTRADOR`, `MESA` ni `LLEVAR`, evitando doble aplicación al calcular el precio final en el servidor. El pedido mínimo de la zona se evalúa contra el subtotal con recargo.
  - Protección ante cambios de precio en vuelo: `POST /api/v1/domicilios/pedidos` y `POST /api/v1/public/pedidos` aceptan `totalEsperado` opcional (fuera de las huellas de idempotencia); si el total recalculado difiere en más de `Q0.01`, responde `409 PRECIOS_CAMBIARON` para refrescar el menú sin crear el pedido.
- **RBAC, privacidad y seguimiento público:** rol `REPARTIDOR` (`domicilios:ver_propios`, `domicilios:actualizar_estado` solo en sus pedidos activos) y 8 permisos `domicilios:*`. Teléfono y dirección se redactan automáticamente en Pino (incluyendo query `?telefono=[OCULTO]`) y en `auditoria_logs`, nunca se guardan en `sessionStorage`, y la búsqueda por teléfono está limitada y protegida con rate limit. El seguimiento público (`GET /api/v1/public/pedidos/:token`) **nunca expone `motivoCierre` interno** del personal (devuelve `mensajeCierre` genérico) y oculta `observaciones` y notas de detalle cuando el pedido no se originó en `WEB`.
- **Protección anti-abuso del portal público (`/api/v1/public/pedidos`):**
  - Límites indexados en PostgreSQL sobre `pedidos_domicilio` (`PUBLIC_ORDERS_MAX_PENDIENTES_POR_TELEFONO`, `PUBLIC_ORDERS_VENTANA_PENDIENTES_MIN`, `PUBLIC_ORDERS_MAX_POR_TELEFONO_DIA`, `PUBLIC_ORDERS_MAX_POR_DIRECCION_DIA` y tope global `PUBLIC_ORDERS_MAX_PENDIENTES_SUCURSAL`), **serializados contra condiciones de carrera** mediante `pg_advisory_xact_lock` en orden determinístico (`global → teléfono → dirección`) dentro de la transacción de creación.
  - Honeypot accesible oculto (`empresaWeb`), tiempo mínimo de llenado (`PUBLIC_ORDERS_MIN_FORM_SECONDS`) y verificación anti-bot opcional con Cloudflare Turnstile (`PUBLIC_ORDERS_CAPTCHA_PROVIDER=none|turnstile`, `TURNSTILE_SECRET_KEY`, `PUBLIC_ORDERS_CAPTCHA_TIMEOUT_MS` y `VITE_TURNSTILE_SITE_KEY` en frontend; falla cerrado ante error o timeout).
  - Bloqueo manual por cliente (`clientes.bloqueado_pedidos_web`) administrable por `domicilios:configurar` desde la pestaña **Clientes web** en Domicilios (solo el cambio manual se audita con `CLIENTE_BLOQUEO_WEB`). Los rechazos anti-abuso devuelven una respuesta genérica `429` sin revelar si el teléfono existe, se registran únicamente en Pino (`warn`, sin PII) y en contador de métricas en memoria, y nunca escriben filas en `auditoria_logs`.
- **Tiempo real, notificaciones y reportes:** polling incremental con `?desde=<ISO>` + `serverTime` y `AbortController`; la campana **Pedidos** en el encabezado navega directamente a `/domicilios`, ofrece silenciado manual y emite aviso sonoro cada 1 segundo mientras existan órdenes `NUEVO`; métricas en `GET /api/v1/reportes/domicilios` (por estado, zona, tiempo promedio, tasa de fallos/cancelaciones, ingresos por envío, `recargoDomicilioTotal` y desempeño por repartidor).
- **Rate limiting compartido e IP real (`TRUST_PROXY`):**
  - Todos los limitadores (login por IP, login por IP+usuario, búsqueda de clientes, creación y seguimiento público) usan la fábrica central `crearRateLimiter` con prefijos únicos. Con `RATE_LIMIT_STORE=postgres` comparten la tabla `UNLOGGED rate_limit_entries` mediante un único `UPSERT` atómico por petición y limpieza periódica no bloqueante. `RATE_LIMIT_FAIL_OPEN=true` (default) evita tumbar el login si la BD falla temporalmente.
  - **Configuración de saltos de proxy (`TRUST_PROXY`):** nunca uses `TRUST_PROXY=true` en producción (permite falsificar `X-Forwarded-For`). Usa `TRUST_PROXY=1` si el navegador llama directo a Render (`Cliente → Render → Express`) o `TRUST_PROXY=2` cuando el frontend en Vercel actúa como proxy same-origin (`/api/*` → Render: `Cliente → Vercel → Render → Express`).
  - **Procedimiento manual de verificación de IP real en producción:** ejecuta `curl -i -H "X-Forwarded-For: 198.51.100.77" https://<tu-dominio>/api/v1/public/sucursales` (o un intento de login de prueba) y revisa `req.ip` en los logs JSON de Render. Debe registrar **tu IP pública real**, nunca `198.51.100.77` ni una IP privada (`10.x.x.x` / `172.16.x.x`) ni la IP del edge de Vercel. Si aparece `198.51.100.77`, el número de saltos es demasiado alto (reduce en 1); si aparece la IP del proxy de Vercel/Render, aumenta en 1.
- **Puntos de extensión documentados (fuera de alcance actual):** tracking GPS/mapas por `pedido.id`/`repartidorId`, notificaciones WhatsApp/SMS vía callback `onAfterCommit` de `withTransaction`, cálculo dinámico por distancia e integraciones con apps de terceros sobre `DomiciliosService.crearPedido`.

---

## Agente Local de Impresión (`print-agent`)

El directorio `print-agent/` contiene un servicio local en Node.js puro (**sin dependencias de producción**) que escucha en `127.0.0.1:9180` para enviar tickets ESC/POS directamente a impresoras térmicas Windows (spooler RAW) o de red (TCP/IP, puerto `9100` por defecto) y abrir la gaveta de efectivo.

- **Seguro por defecto:** exige coincidencia exacta de `Origin` (`PRINT_AGENT_ALLOWED_ORIGINS`, por defecto `https://pos-restaurante-gt.vercel.app`), validación anti DNS-rebinding de `Host` y token de 256 bits (`X-Agent-Token`) generado y persistido automáticamente en `%APPDATA%\POS-Print-Agent\config.json` (o `~/.config/pos-print-agent/config.json`).
- **Comandos principales:**
  ```bash
  npm --prefix print-agent run token        # Muestra el token actual para pegarlo en el POS
  npm --prefix print-agent run token:rotar  # Genera un token nuevo e invalida el anterior
  npm --prefix print-agent run check        # Verificación sintáctica
  npm --prefix print-agent test             # Suite de pruebas ESC/POS y seguridad
  ```
- **Emparejamiento en el POS:** en la vista previa de impresión abre **Impresoras**, pega el token en **Token del agente** y pulsa **Probar conexión** (muestra 4 estados: *Agente apagado*, *Origen no permitido*, *Token inválido* o *Conectado*). Si el agente no está activo, el POS mantiene la impresión por ventana del navegador.
- **Limitación:** el token se almacena en el `localStorage` del navegador de la computadora de caja. Consulta [print-agent/README.md](print-agent/README.md) para variables de entorno, impresoras de red en puertos alternos y pasos de instalación en caja.

---

## Guardarraíles de calidad

El repositorio cuenta con controles automáticos (locales y en el job `guardarrailes` de `.github/workflows/ci.yml`) que evitan que los archivos existentes sigan creciendo y protegen el historial de migraciones SQL:

### 1. Tamaño de archivos y funciones (`ratchet`)
- **Ejecución local:**
  ```bash
  npm run calidad:tamano            # Verifica los 222 archivos fuente contra scripts/tamano-baseline.json
  npm run calidad:tamano:test       # Pruebas automatizadas del script de tamaño
  npm --prefix backend run lint     # ESLint con techo --max-warnings=61 (archivo 400, función 80)
  npm --prefix frontend run lint    # ESLint con techo --max-warnings=93 (archivo 400, función 80)
  ```
- **Reglas:**
  - Ningún archivo registrado en `scripts/tamano-baseline.json` puede superar su conteo guardado.
  - Todo archivo fuente **nuevo** (`backend/src/**/*.js` sin `migrations/` ni `seed*`, `frontend/src/**/*.{ts,tsx}` sin `src/test/`, `print-agent/src/**/*.js`) falla si supera **400 líneas**.
  - ESLint aplica `max-lines` (400) y `max-lines-per-function` (80) ignorando líneas en blanco y comentarios sobre código fuente, con un techo fijo de `--max-warnings` que solo puede bajar.
- **Cómo cobrar una mejora tras refactorizar:**
  1. Para fijar una reducción de líneas en el ratchet (nunca permite subir límites):
     ```bash
     npm run calidad:tamano:bajar
     ```
  2. Para bajar el techo de advertencias de ESLint: revisa el nuevo conteo con `npm --prefix backend run lint` / `npm --prefix frontend run lint` y reduce `--max-warnings=<nuevo_valor>` en `backend/package.json` o `frontend/package.json`.
- **¿Qué hacer si una funcionalidad parece requerir un archivo grande?** Divide la responsabilidad en módulos pequeños y cohesivos (helpers de dominio, adaptadores, subcomponentes UI o servicios auxiliares ≤ 400 líneas y funciones ≤ 80 líneas) en lugar de hacer crecer archivos existentes o subir la línea base.

### 2. Regla de migraciones SQL
- **Ejecución local:**
  ```bash
  npm run calidad:migraciones       # Verifica nombres, duplicados, orden creciente y git diff (si hay baseRef)
  npm run calidad:migraciones:test  # Pruebas automatizadas del verificador
  ```
- **Reglas innegociables:**
  - Toda migración nueva en `backend/src/database/migrations/` debe cumplir `^\d{14}_[a-z0-9_]+\.sql$` con marca de tiempo **única** y **estrictamente mayor** a la máxima registrada en `backend/scripts/migraciones-base.json` (`20261202000001`), para garantizar el mismo orden de ejecución en entornos nuevos y producción.
  - **Nunca edites, renombres ni borres** una migración ya aplicada (`migrate.js` registra por nombre completo de archivo). En Pull Requests, el job `guardarrailes` (con `fetch-depth: 0`) ejecuta `git diff --name-status` y falla si cualquier migración existente aparece modificada, renombrada o eliminada.
  - Los dos prefijos repetidos históricos ya aplicados en entornos reales (`20261201000001` y `20261201000002`) quedan permitidos únicamente en la lista cerrada `backend/scripts/migraciones-duplicadas-permitidas.json`; cualquier prefijo duplicado nuevo es rechazado.

---

## Pruebas, Calidad y Postman

```bash
# Backend: verificación de sintaxis, ESLint y formato
npm --prefix backend run check
npm --prefix backend run lint

# Backend: pruebas unitarias (sin BD) y suite completa (unitarias + integración PostgreSQL)
npm --prefix backend run test:unit
npm --prefix backend test
npm --prefix backend run test:watch

# Frontend: verificación de tipos, ESLint, pruebas unitarias (Vitest) y build de producción
npm --prefix frontend run typecheck
npm --prefix frontend run lint
npm --prefix frontend test
npm --prefix frontend run test:watch
npm --prefix frontend run build

# Frontend: pruebas Smoke E2E con Playwright Chromium (requiere API + frontend arriba)
npm --prefix frontend exec -- playwright install chromium
npm --prefix frontend run test:e2e

# Auditoría de dependencias de producción (también obligatoria en CI)
npm --prefix backend audit --omit=dev --audit-level=high
npm --prefix frontend audit --omit=dev --audit-level=high
```

- **Base de datos de pruebas separada:** al ejecutar con `NODE_ENV=test`, Sequelize utiliza automáticamente `DATABASE_URL_TEST` (si está definida en `backend/.env`), evitando afectar los datos de desarrollo.
- **Colección Postman.** Importa `postman/POS_Restaurante_GT.postman_collection.json` y crea un entorno local con la URL de la API y las credenciales de prueba. La colección incluye manejo de cookies `httpOnly`, encabezados CSRF y validaciones `pm.test`.
