const { ForeignKeyConstraintError, UniqueConstraintError, ValidationError } = require('sequelize');
const { ZodError } = require('zod');
const { getPgErrorCode } = require('../config/database');
const { env } = require('../config/env');
const { AppError } = require('../shared/errors/AppError');
const { logger } = require('../shared/logger');
const BLOQUEO = [409, 'CONCURRENCY_CONFLICT', 'Recurso temporalmente bloqueado por otra operación concurrente. Reintenta.'];
// Errores de body-parser (JSON malformado / cuerpo grande, son del cliente) y de bloqueo/timeout de PostgreSQL
const ERRORES_SIMPLES = {
    'entity.parse.failed': [400, 'INVALID_JSON', 'El cuerpo de la solicitud no es JSON válido'],
    'entity.too.large': [413, 'PAYLOAD_TOO_LARGE', 'El cuerpo de la solicitud excede el tamaño permitido'],
    '55P03': BLOQUEO,
    '40P01': BLOQUEO,
    '57014': [503, 'DB_TIMEOUT', 'Tiempo de espera excedido en base de datos'],
};
// Middleware centralizado de manejo de errores para Sequelize, Zod y reglas de negocio
function errorHandler(err, _req, res, _next) {
    if (res.headersSent) {
        return;
    }
    const simple = ERRORES_SIMPLES[err?.type] ?? ERRORES_SIMPLES[getPgErrorCode(err)];
    if (simple) {
        res.status(simple[0]).json({ ok: false, error: { code: simple[1], message: simple[2] } });
        return;
    }
    if (err instanceof AppError) {
        res.status(err.statusCode).json({
            ok: false,
            error: {
                code: err.code,
                message: err.message,
                details: err.details,
            },
        });
        return;
    }
    if (err instanceof ZodError) {
        const issues = err.issues || err.errors || [];
        res.status(400).json({
            ok: false,
            error: {
                code: 'VALIDATION_ERROR',
                message: 'Datos de entrada inválidos',
                details: issues.map((issue) => ({
                    campo: issue.path.join('.'),
                    mensaje: issue.message,
                })),
            },
        });
        return;
    }
    if (err instanceof UniqueConstraintError) {
        res.status(409).json({
            ok: false,
            error: {
                code: 'DUPLICATE_ENTRY',
                message: 'Ya existe un registro con los mismos datos únicos',
                details: err.errors.map((e) => e.path),
            },
        });
        return;
    }
    if (err instanceof ForeignKeyConstraintError) {
        res.status(400).json({
            ok: false,
            error: {
                code: 'FOREIGN_KEY_VIOLATION',
                message: 'Referencia inválida a un registro relacionado',
            },
        });
        return;
    }
    if (err instanceof ValidationError) {
        res.status(400).json({
            ok: false,
            error: {
                code: 'ORM_VALIDATION_ERROR',
                message: 'Los datos no cumplen las restricciones del modelo',
                details: err.errors.map((e) => ({ campo: e.path, mensaje: e.message })),
            },
        });
        return;
    }
    (_req.log ?? logger).error({ err }, 'Error no controlado');
    res.status(500).json({
        ok: false,
        error: {
            code: 'INTERNAL_SERVER_ERROR',
            // Permite al usuario reportar el error y a soporte encontrarlo en los logs
            requestId: _req.id,
            message: env.NODE_ENV === 'production'
                ? 'Error interno del servidor'
                : err instanceof Error
                    ? err.message
                    : 'Error desconocido',
        },
    });
}

module.exports = { errorHandler };
