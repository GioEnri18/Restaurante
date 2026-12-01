const { round4 } = require('./tax');

function cantidadRecetaOz(linea, ozPorUnidad) {
  return linea.cantidadUnidades
    ? round4(Number(linea.cantidadUnidades) * Number(ozPorUnidad ?? 0))
    : Number(linea.cantidadOz);
}

module.exports = { cantidadRecetaOz };
