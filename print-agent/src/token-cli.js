const { cargarConfiguracion, rotarToken } = require('./config');

const accion = String(process.argv[2] || 'mostrar').toLowerCase();

if (accion === 'rotar') {
  const { configPath, token } = rotarToken();
  console.log('Nuevo token del agente de impresión generado y guardado.');
  console.log(`Archivo de configuración: ${configPath}`);
  console.log(`Token: ${token}`);
  console.log('Nota: reinicia el agente en ejecución y actualiza el token en el POS.');
} else if (accion === 'mostrar') {
  const cfg = cargarConfiguracion({ logger: null });
  console.log(`Archivo de configuración: ${cfg.configPath}`);
  console.log(`Token actual: ${cfg.token}`);
} else {
  console.error('Uso: node src/token-cli.js [mostrar|rotar]');
  process.exit(1);
}
