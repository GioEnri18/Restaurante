const { BadRequestError } = require('../shared/errors/AppError');
const { UnitConversionService } = require('../shared/services/unitConversion.service');
const { round2, round4 } = require('../shared/utils/tax');

function prepararDetalleCompra(item, base) {
    const unidad = item.unidad ?? 'lb';
    const cantidad = item.cantidad ?? item.cantidadLb;
    const costoUnitario = round2(item.precioUnitario ?? item.precioPorLb);
    const cantidadOz = UnitConversionService.toMovimientoOz(cantidad, unidad, true, base);
    const precioPorLb = base === 'ml' ? 0
        : round2(costoUnitario * (unidad === 'oz' ? UnitConversionService.FACTOR_LB_A_OZ : 1));
    if (precioPorLb > 99999999.99) throw new BadRequestError('El precio por libra excede el rango permitido');
    const costoPorOz = round4(costoUnitario / UnitConversionService.factorUnidad(unidad));
    if (!(costoPorOz > 0)) throw new BadRequestError('El precio por unidad base debe ser positivo');
    return {
        ingredienteId: item.ingredienteId,
        cantidadLb: base === 'oz' ? UnitConversionService.ozToLb(cantidadOz) : 0,
        cantidadOz,
        cantidadUnidades: item.cantidadUnidades ?? null,
        precioPorLb,
        costoPorOz,
        subtotal: round2(cantidad * costoUnitario),
        unidadCompra: unidad,
        cantidadCompra: cantidad,
        precioUnitarioCompra: costoUnitario,
        unidad, cantidad, costoUnitario,
    };
}

module.exports = { prepararDetalleCompra };
