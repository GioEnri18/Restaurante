# POS Restaurante Guatemala — Agente Local de Impresión (`print-agent`)

Servidor HTTP local en Node.js puro (**sin dependencias de producción**, Node `>= 18`) que recibe órdenes de impresión ESC/POS desde el POS web y las envía por USB/Spooler de Windows o TCP/IP a impresoras térmicas de 80 mm (con pulso opcional para gaveta de efectivo).

Escucha exclusivamente en `127.0.0.1:9180` (configurable con `PRINT_AGENT_PORT`).

---

## Seguridad implementada por defecto

1. **Coincidencia exacta de origen (`Origin`):** solo acepta los orígenes listados en `PRINT_AGENT_ALLOWED_ORIGINS` (por defecto `https://pos-restaurante-gt.vercel.app`). No usa expresiones regulares ni comodines.
2. **Token de emparejamiento de 256 bits (`X-Agent-Token`):** generado automáticamente con `crypto.randomBytes(32)` y comparado en tiempo constante (`crypto.timingSafeEqual`). Obligatorio en `GET /printers`, `POST /print` y en cualquier petición sin cabecera `Origin`.
3. **Protección anti DNS-rebinding:** rechaza con `403` cualquier petición cuya cabecera `Host` no sea `127.0.0.1:<puerto>` o `localhost:<puerto>`.
4. **Destinos restringidos:**
   - **Windows:** solo acepta nombres presentes en la lista de impresoras instaladas (con caché de 30 s).
   - **Red (TCP):** solo acepta direcciones **IPv4 privadas RFC1918** (`10.x`, `172.16–31.x`, `192.168.x`), excluyendo DNS, IPv6, loopback (`127.x`), `0.0.0.0`, link-local (`169.254.x`), multicast (`224+`) y broadcast. Por defecto solo permite el puerto **`9100`**.
5. **Cola y límites:** serialización FIFO por destino (sin mezclar bytes entre trabajos, máx. 20 en cola → `503`), rate limit de 60 req/min por origen (`429`), cuerpo ≤ 256 KB (`413`), `copias` entre `1` y `5`, `columnas` entre `32` y `64`, y respuestas de error sin trazas ni secretos.

---

## Instalación y arranque en la computadora de caja (Windows)

1. Verifica que **Node.js >= 18** esté instalado (`node -v`).
2. Copia o clona la carpeta `print-agent/` en la PC de caja.
3. Obtén el token de emparejamiento (se genera automáticamente la primera vez):
   ```bash
   cd print-agent
   npm run token
   ```
   El archivo de configuración se guarda en `%APPDATA%\POS-Print-Agent\config.json` (en Linux/macOS: `~/.config/pos-print-agent/config.json`, con permisos `0600`).
4. Arranca el agente:
   - Manual: doble clic en `iniciar-impresoras.bat` (o `npm start`).
   - Inicio automático con Windows: doble clic en `instalar-inicio-windows.bat`.
5. Abre el POS web, entra a **Impresoras** dentro de la vista previa de impresión, pega el **Token del agente**, pulsa **Probar conexión** (debe indicar **Conectado**) y asigna tus impresoras de Caja y Cocina.

---

## Rotación del token

Si sospechas que el token quedó expuesto o cambias de computadora de caja:

```bash
cd print-agent
npm run token:rotar
```

Esto genera un nuevo token de 256 bits e invalida el anterior. Luego reinicia el agente y pega el nuevo token en el panel **Impresoras** del POS.

---

## Variables de entorno y archivo `config.json`

Prioridad de carga: **variables de entorno > `config.json` > valores por defecto seguros**.

| Variable de entorno | Clave en `config.json` | Valor por defecto | Descripción |
|---|---|---|---|
| `PRINT_AGENT_CONFIG_PATH` | — | `%APPDATA%\POS-Print-Agent\config.json` | Ruta personalizada del archivo JSON de configuración. |
| `PRINT_AGENT_PORT` | `port` | `9180` | Puerto local en `127.0.0.1`. |
| `PRINT_AGENT_ALLOWED_ORIGINS` | `origenesPermitidos` | `https://pos-restaurante-gt.vercel.app` | Lista exacta de orígenes permitidos separada por comas (sin `/` final). |
| `PRINT_AGENT_ALLOW_DEV_ORIGINS` | — | `false` | Solo para desarrollo local: si es `true` agrega `http://localhost:5173` y `http://127.0.0.1:5173` (emite advertencia). **Nunca usar en producción.** |
| `PRINT_AGENT_TOKEN` | `token` | *(generado 256 bits)* | Sobrescribe el token guardado en `config.json`. |
| `PRINT_AGENT_DISABLE_AUTH` | — | `false` | Desactiva la validación de token (emite advertencia crítica). **Nunca usar en producción.** |
| `PRINT_AGENT_ALLOWED_TCP_PORTS` | `puertosRedPermitidos` | `9100` | Puertos TCP adicionales permitidos para impresoras de red (separados por comas). |
| `PRINT_AGENT_ALLOWED_TCP_TARGETS` | `destinosRedPermitidos` | `[]` | Lista explícita `ip:puerto` para autorizar una impresora de red en un puerto distinto de `9100` (p. ej. `192.168.1.50:9101`). |

Ejemplo de `config.json` con impresora de red en puerto alterno:

```json
{
  "token": "<generado-automaticamente-con-npm-run-token>",
  "origenesPermitidos": ["https://pos-restaurante-gt.vercel.app"],
  "puertosRedPermitidos": [9100],
  "destinosRedPermitidos": ["192.168.1.50:9101"]
}
```

---

## Verificación y pruebas locales

```bash
cd print-agent
npm run check
npm test
```

---

## Limitaciones conocidas

- El token emparejado se guarda en `localStorage` del navegador de esa computadora de caja (clave `pos_gt_impresoras_v1`). Cualquier usuario con acceso físico a esa sesión del navegador puede verlo o borrarlo, por lo que se recomienda usar cuentas de sistema operativo separadas en la PC de caja y rotar el token (`npm run token:rotar`) periódicamente.
- Si el agente no está activo o no tiene token válido, el POS conserva automáticamente la impresión mediante el diálogo estándar del navegador (`window.print()`).
