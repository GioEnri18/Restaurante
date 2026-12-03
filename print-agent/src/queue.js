/**
 * Cola serializada por destino de impresión (FIFO) con límite máximo de trabajos
 * pendientes y limitador de tasa en memoria por origen.
 */

class HttpError extends Error {
  constructor(statusCode, message, extraHeaders = null) {
    super(message);
    this.name = 'HttpError';
    this.statusCode = statusCode;
    this.extraHeaders = extraHeaders;
  }
}

function crearColaPorDestino(maxCola = 20) {
  const colas = new Map();

  function encolar(claveDestino, tarea) {
    let estado = colas.get(claveDestino);
    if (!estado) {
      estado = { activosOPendientes: 0, cadena: Promise.resolve() };
      colas.set(claveDestino, estado);
    }

    if (estado.activosOPendientes >= maxCola) {
      return Promise.reject(
        new HttpError(
          503,
          'Cola de impresión llena para esta impresora. Intenta nuevamente en unos segundos.',
        ),
      );
    }

    estado.activosOPendientes += 1;

    const siguiente = estado.cadena.then(() => tarea());
    // La cadena interna nunca rechaza para no trabar trabajos posteriores
    estado.cadena = siguiente.then(
      () => {},
      () => {},
    );

    return siguiente.finally(() => {
      estado.activosOPendientes -= 1;
      if (estado.activosOPendientes <= 0) {
        colas.delete(claveDestino);
      }
    });
  }

  return { encolar };
}

function crearRateLimiter({ maxPorVentana = 60, ventanaMs = 60_000 } = {}) {
  const registros = new Map();

  function verificar(clave) {
    const ahora = Date.now();
    let bucket = registros.get(clave);
    if (!bucket || ahora >= bucket.reiniciaEn) {
      bucket = { conteo: 0, reiniciaEn: ahora + ventanaMs };
      registros.set(clave, bucket);
    }
    bucket.conteo += 1;
    if (bucket.conteo > maxPorVentana) {
      const retryAfterSeg = Math.max(1, Math.ceil((bucket.reiniciaEn - ahora) / 1000));
      throw new HttpError(
        429,
        'Demasiadas solicitudes al agente de impresión. Espera un momento e intenta nuevamente.',
        { 'Retry-After': String(retryAfterSeg) },
      );
    }

    // Limpieza ocasional de claves expiradas para evitar crecimiento indefinido
    if (registros.size > 200) {
      for (const [k, v] of registros.entries()) {
        if (ahora >= v.reiniciaEn) registros.delete(k);
      }
    }
  }

  return { verificar };
}

module.exports = {
  HttpError,
  crearColaPorDestino,
  crearRateLimiter,
};
