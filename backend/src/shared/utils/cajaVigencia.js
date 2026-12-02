const { AppError } = require('../errors/AppError');
const { nowInTimezone, startOfDayInTimezone, toDateTimeInZone } = require('./dates');

function turnoCajaVencido(fechaApertura) {
  return fechaApertura < startOfDayInTimezone();
}

function exigirTurnoVigente(sesion) {
  if (turnoCajaVencido(sesion.fechaApertura)) {
    throw new AppError('La caja es de un día anterior. Cuadra y cierra el turno antes de continuar.', 409, 'CAJA_TURNO_VENCIDO');
  }
}

function vigenciaTurnoCaja(fechaApertura) {
  if (!fechaApertura) return { turnoVencido: false, avisoCierre: false };
  const ahora = nowInTimezone();
  const vencimiento = toDateTimeInZone(fechaApertura).plus({ days: 1 }).startOf('day');
  const minutosRestantes = vencimiento.diff(ahora, 'minutes').minutes;
  return { turnoVencido: minutosRestantes <= 0, avisoCierre: minutosRestantes > 0 && minutosRestantes <= 30 };
}

module.exports = { turnoCajaVencido, exigirTurnoVigente, vigenciaTurnoCaja };
