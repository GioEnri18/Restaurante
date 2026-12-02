const { CajaService } = require('../services/caja.service');
const { ForbiddenError } = require('../shared/errors/AppError');
const { limpiarCookieSesion } = require('./auth.controller');
class CajaController {
    static async vigencia(req, res, next) {
        try {
            const data = await CajaService.obtenerVigencia(req.user.sucursalId);
            res.set('Cache-Control', 'no-store');
            res.status(200).json({ ok: true, data });
        }
        catch (error) {
            next(error);
        }
    }
    static async actual(req, res, next) {
        try {
            const data = await CajaService.obtenerCajaActual(req.user.sucursalId, req.query.incluirMovimientos !== 'false');
            res.status(200).json({ ok: true, data });
        }
        catch (error) {
            next(error);
        }
    }
    static async abrir(req, res, next) {
        try {
            const data = await CajaService.abrirCaja(req.user, req.body, req.clientMeta);
            res.status(201).json({ ok: true, data });
        }
        catch (error) {
            next(error);
        }
    }
    static async vouchers(req, res, next) {
        try {
            const { data, meta } = await CajaService.obtenerVouchersTurno(req.user.sucursalId, req.query.page);
            res.status(200).json({ ok: true, data, meta });
        }
        catch (error) {
            next(error);
        }
    }
    static async registrarMovimiento(req, res, next) {
        try {
            const data = await CajaService.registrarMovimiento(req.user, req.body, req.clientMeta);
            res.status(201).json({ ok: true, data });
        }
        catch (error) {
            next(error);
        }
    }
    static async movimientos(req, res, next) {
        try {
            const { data, meta } = await CajaService.obtenerMovimientosTurno(req.user.sucursalId, req.query.filtro, req.query.page);
            res.status(200).json({ ok: true, data, meta });
        }
        catch (error) {
            next(error);
        }
    }
    static async cerrar(req, res, next) {
        try {
            const data = await CajaService.cerrarCaja(req.user, req.body, req.clientMeta);
            if (data.requiereNuevoInicio) limpiarCookieSesion(res);
            res.status(200).json({ ok: true, data });
        }
        catch (error) {
            next(error);
        }
    }
    static async historial(req, res, next) {
        try {
            // El cajero no tiene acceso al historial de cierres y cuadres de turnos anteriores
            if (req.user.rolCodigo === 'CAJERO') {
                throw new ForbiddenError('El rol Cajero no tiene acceso al historial de cierres de caja');
            }
            const { items, meta } = await CajaService.listarHistorial(req.user.sucursalId, req.query.page, req.query.limit);
            res.status(200).json({ ok: true, data: items, meta });
        }
        catch (error) {
            next(error);
        }
    }
}

module.exports = { CajaController };
