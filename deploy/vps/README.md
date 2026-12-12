# Despliegue en un VPS (Docker Compose + Caddy)

Guía probada para un VPS tipo **Cloud VPS 6** (6 vCPU, 12 GB RAM, 200 GB SSD, Ubuntu 24.04). Todo el sistema corre en un solo servidor:

```
Internet ──443──▶ Caddy (HTTPS automático) ──▶ 127.0.0.1:8080 nginx (frontend + /api) ──▶ API Node (red interna)
                                                                                         └──▶ PostgreSQL 16 (127.0.0.1:5432)
```

- Solo Caddy expone puertos públicos (80 y 443). nginx y PostgreSQL escuchan únicamente en `127.0.0.1`, así que Docker no los abre a internet aunque UFW no los filtre.
- La API usa el usuario de BD `pos_app` (miembro de `pos_app_rol`, sin DDL ni borrados). Las migraciones las aplica el servicio `migrator` con el usuario dueño en cada despliegue.

## 0. Antes de empezar

1. Un dominio o subdominio (por ejemplo `pos.turestaurante.com`) con un registro **DNS A** que apunte a la IP pública del VPS. Caddy lo necesita para obtener el certificado de Let's Encrypt.
2. Acceso SSH como `root` al VPS recién creado (Ubuntu 22.04 o 24.04).

## 1. Preparar el servidor (una vez)

```bash
# Como root: usuario de despliegue con sudo y tu llave SSH
adduser pos && usermod -aG sudo pos
mkdir -p /home/pos/.ssh && cp ~/.ssh/authorized_keys /home/pos/.ssh/ && chown -R pos:pos /home/pos/.ssh

# Desactivar el acceso SSH con contraseña y con root (prueba antes que `ssh pos@IP` funciona)
sed -i 's/^#\?PasswordAuthentication.*/PasswordAuthentication no/; s/^#\?PermitRootLogin.*/PermitRootLogin no/' /etc/ssh/sshd_config
systemctl restart ssh

# Firewall: solo SSH, HTTP y HTTPS
ufw allow OpenSSH && ufw allow 80/tcp && ufw allow 443/tcp && ufw --force enable

# Actualizaciones de seguridad automáticas y zona horaria
apt update && apt -y upgrade && apt -y install unattended-upgrades git
dpkg-reconfigure -f noninteractive unattended-upgrades
timedatectl set-timezone America/Guatemala
```

## 2. Instalar Docker y Caddy

```bash
# Docker Engine + plugin compose (repositorio oficial)
curl -fsSL https://get.docker.com | sh
usermod -aG docker pos        # vuelve a entrar por SSH como "pos" para que aplique

# Caddy (repositorio oficial)
apt -y install debian-keyring debian-archive-keyring apt-transport-https curl
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | tee /etc/apt/sources.list.d/caddy-stable.list
apt update && apt -y install caddy
```

## 3. Código y variables (como usuario `pos`)

```bash
cd ~ && git clone https://github.com/GioEnri18/Restaurante.git && cd Restaurante
cp deploy/vps/env.vps.example .env && chmod 600 .env
# Genera un valor DISTINTO para cada secreto y pégalo en .env:
openssl rand -hex 24   # POSTGRES_PASSWORD
openssl rand -hex 24   # APP_DB_PASSWORD
openssl rand -hex 32   # JWT_SECRET
nano .env              # pon también tu dominio en CORS_ORIGIN (https://...)
```

Variables clave del `.env` (la plantilla trae los valores recomendados):

| Variable | Valor | Por qué |
|---|---|---|
| `CORS_ORIGIN` | `https://pos.turestaurante.com` | Debe coincidir exactamente con el dominio |
| `TRUST_PROXY` | `2` | Caddy → nginx → API; Caddy reemplaza el `X-Forwarded-For` del cliente, así que no se puede falsificar |
| `AUTH_COOKIE_SECURE` | `true` | La cookie de sesión solo viaja por HTTPS |
| `FRONTEND_PORT` | `127.0.0.1:8080` | nginx no queda expuesto; solo Caddy lo alcanza |
| `ENABLE_DELIVERY`, `ENABLE_PUBLIC_ORDERS` | `true` | Domicilios y portal `/pedir`, igual que en Render |
| `PUBLIC_ORDERS_CAPTCHA_PROVIDER` | `turnstile` (recomendado) | Con `TURNSTILE_SITE_KEY` y `TURNSTILE_SECRET_KEY` de Cloudflare |

## 4. Levantar el sistema

```bash
docker compose --profile full up -d --build
docker compose --profile full ps        # postgres y api "healthy", migrator "exited (0)"
curl -s http://127.0.0.1:8080/api/v1/health/ready
```

**Solo la primera vez**, crea la sucursal y el administrador (elige una contraseña fuerte de 10+ caracteres):

```bash
docker compose --profile full run --rm \
  -e ADMIN_PASSWORD='TU_CONTRASEÑA_FUERTE' \
  -e SUCURSAL_NOMBRE='Mi Restaurante' -e SUCURSAL_NIT='CF' -e SUCURSAL_DIRECCION='Ciudad de Guatemala' \
  migrator node src/database/bootstrapProd.js
history -c   # no dejes la contraseña en el historial
```

No ejecutes `db:seed` en producción: crea usuarios de demostración.

## 5. HTTPS con Caddy

```bash
sudo cp deploy/vps/Caddyfile /etc/caddy/Caddyfile
sudo sed -i 's/pos.tudominio.com/pos.turestaurante.com/' /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

Abre `https://pos.turestaurante.com`: Caddy obtiene el certificado solo y redirige HTTP a HTTPS.

Comprobación rápida:

```bash
curl -sI https://pos.turestaurante.com | grep -iE 'strict-transport|content-security|x-frame'
curl -s https://pos.turestaurante.com/api/v1/health/ready
```

## 6. Agente de impresión (PC de caja)

El agente corre en la computadora de caja, no en el VPS. Agrega el dominio nuevo a sus orígenes permitidos: en `print-agent/config.json`, `"origenesPermitidos": ["https://pos.turestaurante.com"]`, o la variable `PRINT_AGENT_ALLOWED_ORIGINS`. Después reinícialo.

## 7. Respaldos (obligatorio)

```bash
mkdir -p ~/Restaurante/backups
crontab -e
# Respaldo diario 3:00 a. m. y limpieza de más de 14 días:
0 3 * * * cd ~/Restaurante && sh scripts/respaldo-bd.sh >> backups/respaldo.log 2>&1 && find backups -name '*.dump' -mtime +14 -delete
```

- Copia los `.dump` **fuera del VPS** (por ejemplo con `rclone` a Google Drive/S3, o `scp` a otra máquina). Un respaldo que solo vive en el mismo disco no protege de perder el servidor.
- Una vez al mes, comprueba que se puede restaurar: `sh scripts/verificar-restauracion.sh backups/<archivo>.dump`.

## 8. Actualizar a una versión nueva

```bash
cd ~/Restaurante && sh scripts/respaldo-bd.sh   # respaldo antes de cada despliegue
git pull
docker compose --profile full up -d --build      # el migrator aplica las migraciones nuevas
docker compose --profile full logs --tail=50 migrator backend
```

## 9. (Opcional) Traer los datos que ya existen en Render

Hazlo antes de abrir el VPS al público y con el sistema de Render detenido o en pausa, para no perder ventas a mitad del cambio.

```bash
# 1. En tu PC o en el VPS: respaldo de Render (External Database URL del panel de Render)
pg_dump "postgresql://USUARIO:CLAVE@HOST.render.com/pos_restaurante_gt" -Fc -f render.dump

# 2. En el VPS, con el stack ya levantado una vez (paso 4, SIN bootstrap):
docker compose --profile full stop backend frontend
source .env
docker exec pos_restaurante_pg psql -U "$POSTGRES_USER" -d postgres \
  -c "DROP DATABASE $POSTGRES_DB" -c "CREATE DATABASE $POSTGRES_DB"
docker cp render.dump pos_restaurante_pg:/tmp/render.dump
docker exec pos_restaurante_pg pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner /tmp/render.dump
#    Los avisos "role ... does not exist" sobre ALTER DEFAULT PRIVILEGES son esperados; se corrigen abajo.

# 3. Permisos por defecto para tablas futuras (los del dueño de Render no existen aquí)
docker exec pos_restaurante_pg psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
  -c "ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE ON TABLES TO pos_app_rol" \
  -c "ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO pos_app_rol"

# 4. Migraciones pendientes + usuario de la API, y arrancar
docker compose --profile full up -d
```

Los usuarios, contraseñas, ventas e inventario vienen en el respaldo; no hace falta el bootstrap.

## Problemas frecuentes

| Síntoma | Causa probable |
|---|---|
| El login no mantiene la sesión | `AUTH_COOKIE_SECURE=true` pero entras por `http://`, o `CORS_ORIGIN` no coincide con el dominio |
| 403 "origen no autorizado" en acciones | `CORS_ORIGIN` distinto del dominio con el que abres la app |
| Caddy no obtiene certificado | El DNS A todavía no apunta al VPS, o los puertos 80/443 están cerrados en el firewall del proveedor |
| Todos los usuarios reciben 429 al iniciar sesión | `TRUST_PROXY` mal puesto (todas las peticiones parecen venir de la misma IP) |
| `/pedir` no aparece | Faltan `ENABLE_DELIVERY=true` y `ENABLE_PUBLIC_ORDERS=true` en `.env` **antes** de `up --build` (el frontend las incorpora al compilar) |
