const { Router } = require('express');
const { z } = require('zod');
const { CODIGOS_MOTIVO_AUDITORIA } = require('../config/constants');
const { InventarioController } = require('../controllers/inventario.controller');
const { authenticate } = require('../middlewares/authenticate');
const { requireAllPermissions, requirePermission } = require('../middlewares/authorize');
const { validate } = require('../middlewares/validate');
const {
    cantidadMovimiento,
    enteroPositivoStr,
    idPositivo,
    idParamsSchema,
    numeroDecimal,
    paginacionQuery,
    rangoFechasQuery,
    refinarRangoFechas,
    textoBusqueda,
} = require('../shared/validators/common.validators');
const unidadInventario = z.enum(['lb', 'oz', 'l', 'ml']);
const crearIngredienteSchema = z.object({
    codigo: z.string().trim().min(2).max(30),
    nombre: z.string().trim().min(2).max(120),
    proveedorId: idPositivo.nullable().optional(),
    stockMinimo: numeroDecimal.pipe(z.number().min(0)),
    unidadStockMinimo: unidadInventario.default('lb'),
    stockInicial: numeroDecimal.pipe(z.number().min(0)).optional(),
    unidadStockInicial: unidadInventario.optional(),
    piezasPorLibra: numeroDecimal.pipe(z.number().min(0.0001).max(100000)).optional(),
    piezasPorLitro: numeroDecimal.pipe(z.number().min(0.0001).max(100000)).optional(),
    precioPorLb: numeroDecimal.pipe(z.number().min(0.01).max(99999999.99)).optional(),
    precioPorLitro: numeroDecimal.pipe(z.number().min(0.01).max(99999999.99)).optional(),
});
const actualizarIngredienteSchema = z.object({
    nombre: z.string().trim().min(2).max(120).optional(),
    proveedorId: idPositivo.nullable().optional(),
    stockMinimo: numeroDecimal.pipe(z.number().min(0)).optional(),
    unidadStockMinimo: unidadInventario.optional(),
    activo: z.boolean().optional(),
});
const ajustarStockSchema = z.object({
    tipoAjuste: z.enum(['ENTRADA', 'SALIDA', 'CONTEO']),
    cantidad: numeroDecimal.pipe(z.number().min(0).max(999999.9999)),
    unidad: unidadInventario.default('oz'),
    motivo: z.string().trim().min(4, 'Indica el motivo del ajuste').max(250),
    codigoMotivo: z.enum(Object.values(CODIGOS_MOTIVO_AUDITORIA)).optional(),
});
const proveedorSchema = z.object({
    nombre: z.string().trim().min(2).max(120),
    nit: z.string().trim().max(25).optional(),
    telefono: z.string().trim().max(30).optional(),
    email: z.string().trim().email('Correo inválido').optional().or(z.literal('')),
    contacto: z.string().trim().max(100).optional(),
});
const registrarCompraSchema = z.object({
    proveedorId: idPositivo,
    numeroDocumento: z.string().trim().max(60).optional(),
    observaciones: z.string().trim().max(300).optional(),
    items: z
        .array(z.union([
        z.object({
            ingredienteId: idPositivo,
            cantidad: cantidadMovimiento,
            unidad: unidadInventario,
            cantidadUnidades: z.coerce.number().int().min(1).max(1000000).optional(),
            precioUnitario: numeroDecimal.pipe(z.number().min(0.01, 'El costo unitario debe ser de al menos Q0.01').max(99999999.99)),
        }),
        z.object({
            ingredienteId: idPositivo,
            cantidadLb: cantidadMovimiento,
            precioPorLb: numeroDecimal.pipe(z.number().min(0.01, 'El precio por libra debe ser de al menos Q0.01').max(99999999.99)),
        }),
    ]))
        .min(1, 'Agrega al menos un ingrediente a la compra')
        .max(200, 'La compra no puede tener más de 200 ingredientes'),
});
const busquedaQuerySchema = z.object({
    search: textoBusqueda(80).optional(),
    page: paginacionQuery.page,
    porReponer: z.enum(['true', 'false']).optional(),
    soloNegativos: z.enum(['true', 'false']).optional(),
});
const paginacionQuerySchema = z.object(paginacionQuery);
const listarMovimientosQuerySchema = z.object({
    ...paginacionQuery,
    ...rangoFechasQuery,
    ingredienteId: enteroPositivoStr.optional(),
    tipo: textoBusqueda(40).optional(),
}).superRefine(refinarRangoFechas);
const mermasPorIngredienteQuerySchema = z
    .object({
    ...paginacionQuery,
    ...rangoFechasQuery,
    search: textoBusqueda(80).optional(),
    motivo: z.enum(['VENCIMIENTO', 'DANO', 'ERROR_PREPARACION', 'ACCIDENTE', 'OTRO']).optional(),
    ordenar: z.enum(['costo', 'cantidad', 'registros']).optional(),
})
    .superRefine(refinarRangoFechas);
const idParams = validate(idParamsSchema, 'params');
const resumenIngredienteQuerySchema = z.object(rangoFechasQuery).superRefine(refinarRangoFechas);
const router = Router();
router.use(authenticate);
router.get('/balance-existencias', requireAllPermissions('inventario:ver', 'reportes:ver'),
    validate(z.object({ page: paginacionQuery.page, search: textoBusqueda(80).optional() }), 'query'),
    InventarioController.balanceExistencias);
router.get('/ingredientes', requirePermission('inventario:ver', 'mermas:ver', 'inventario:comprar'), validate(busquedaQuerySchema, 'query'), InventarioController.listarIngredientes);
router.get('/balance-ingredientes', requireAllPermissions('inventario:ver', 'reportes:ver'),
    validate(z.object({ ...rangoFechasQuery, page: paginacionQuery.page, search: textoBusqueda(80).optional() }).superRefine(refinarRangoFechas), 'query'),
    InventarioController.balanceIngredientes);
router.get('/ingredientes/:id/resumen', requireAllPermissions('inventario:ver', 'reportes:ver'), idParams, validate(resumenIngredienteQuerySchema, 'query'), InventarioController.resumenIngrediente);
router.get('/alertas', requirePermission('inventario:ver'), InventarioController.alertas);
router.get('/en-negativo', requirePermission('inventario:ver'), InventarioController.listarEnNegativo);
router.get('/mermas-por-ingrediente', requirePermission('inventario:ver', 'mermas:ver'), validate(mermasPorIngredienteQuerySchema, 'query'), InventarioController.mermasPorIngrediente);
router.post('/ingredientes', requirePermission('inventario:gestionar'), validate(crearIngredienteSchema), InventarioController.crearIngrediente);
router.put('/ingredientes/:id', requirePermission('inventario:gestionar'), idParams, validate(actualizarIngredienteSchema), InventarioController.actualizarIngrediente);
router.post('/ingredientes/:id/ajustar', requirePermission('inventario:ajustar'), idParams, validate(ajustarStockSchema), InventarioController.ajustarStock);
router.get('/proveedores', requirePermission('inventario:ver', 'inventario:comprar'), InventarioController.listarProveedores);
router.post('/proveedores', requirePermission('inventario:gestionar'), validate(proveedorSchema), InventarioController.crearProveedor);
router.put('/proveedores/:id', requirePermission('inventario:gestionar'), idParams, validate(proveedorSchema.partial()), InventarioController.actualizarProveedor);
router.get('/compras', requirePermission('inventario:ver', 'inventario:comprar'), validate(paginacionQuerySchema, 'query'), InventarioController.listarCompras);
router.post('/compras', requirePermission('inventario:comprar'), validate(registrarCompraSchema), InventarioController.registrarCompra);
router.get('/movimientos', requirePermission('inventario:ver'), validate(listarMovimientosQuerySchema, 'query'), InventarioController.listarMovimientos);
module.exports = router;
