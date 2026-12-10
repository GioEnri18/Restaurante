const SEGMENTO_SEGUIMIENTO = /(\/(?:public\/pedidos|pedir\/seguimiento)\/)[^/]+/i;
const PARAMETRO_SENSIBLE = /([?&](?:telefono|direccion|clienteTelefono|telefonoReferencia|clienteTelefonoReferencia|trackingToken|token)=)[^&]*/gi;

/** Oculta el enlace de seguimiento y los parámetros sensibles en los logs HTTP. */
function sanitizarUrlParaLog(url) {
  if (typeof url !== 'string') return url;
  const inicioQuery = url.indexOf('?');
  const ruta = inicioQuery === -1 ? url : url.slice(0, inicioQuery);
  const query = inicioQuery === -1 ? '' : url.slice(inicioQuery);
  return ruta.replace(SEGMENTO_SEGUIMIENTO, '$1[OCULTO]')
    + query.replace(PARAMETRO_SENSIBLE, '$1[OCULTO]');
}

module.exports = { sanitizarUrlParaLog };
