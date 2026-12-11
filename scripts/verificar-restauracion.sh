#!/bin/sh
# Verifica que un respaldo REALMENTE se puede restaurar (un respaldo sin probar no es un respaldo).
# Uso: sh scripts/verificar-restauracion.sh backups/<archivo>.dump [base_origen]
#
# 1. Restaura el .dump en una base temporal aislada (nunca toca la base origen).
# 2. Compara filas y contenido de facturas, inventario y caja contra el origen (si se indica).
# 3. Comprueba migraciones aplicadas y que los triggers de auditoría inmutable existan.
# 4. Elimina la base temporal.
set -e
cd "$(dirname "$0")/.."
ARCHIVO="${1:-}"
ORIGEN="${2:-}"
CONTENEDOR="${PG_CONTAINER:-pos_restaurante_pg}"
TEMPORAL="restore_check_$(date +%s)_$$"

if [ -z "$ARCHIVO" ] || [ ! -s "$ARCHIVO" ]; then
  echo "Uso: sh scripts/verificar-restauracion.sh backups/<archivo>.dump [base_origen]"
  exit 1
fi

psql_en() {
  MSYS_NO_PATHCONV=1 docker exec -i "$CONTENEDOR" sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$1" -Atq' sh "$1"
}

limpiar() {
  MSYS_NO_PATHCONV=1 docker exec "$CONTENEDOR" sh -c 'dropdb -U "$POSTGRES_USER" "$1"' sh "$TEMPORAL"
}

INICIO=$(date +%s)
echo "→ Restaurando $ARCHIVO en la base temporal $TEMPORAL ..."
MSYS_NO_PATHCONV=1 docker exec "$CONTENEDOR" sh -c 'createdb -U "$POSTGRES_USER" "$1"' sh "$TEMPORAL"
trap limpiar EXIT
MSYS_NO_PATHCONV=1 docker exec -i "$CONTENEDOR" sh -c 'pg_restore -U "$POSTGRES_USER" -d "$1" --no-owner --exit-on-error' sh "$TEMPORAL" < "$ARCHIVO"
echo "→ Tiempo de restauración: $(($(date +%s) - INICIO)) s"

CONTEO_SQL="SELECT string_agg(t || '=' || n, ' ' ORDER BY t) FROM (
  SELECT table_name AS t,
         (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I', table_name), false, true, '')))[1]::text AS n
  FROM information_schema.tables
  WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
) x;"

RESTAURADO=$(echo "$CONTEO_SQL" | psql_en "$TEMPORAL")
MIGRACIONES=$(echo "SELECT count(*) FROM schema_migrations;" | psql_en "$TEMPORAL")
TRIGGERS=$(echo "SELECT count(*) FROM pg_trigger WHERE tgrelid = 'public.auditoria_logs'::regclass AND tgenabled IN ('O', 'A') AND tgname IN ('trg_auditoria_logs_inmutable','trg_auditoria_logs_no_truncate');" | psql_en "$TEMPORAL")

echo "→ Migraciones registradas en el respaldo: $MIGRACIONES"
echo "→ Triggers de auditoría inmutable: $TRIGGERS de 2"
[ "$MIGRACIONES" -gt 0 ] || { echo "❌ No hay migraciones registradas"; exit 1; }
[ "$TRIGGERS" -eq 2 ] || { echo "❌ Faltan triggers activos de auditoría inmutable"; exit 1; }

if [ -n "$ORIGEN" ]; then
  ACTUAL=$(echo "$CONTEO_SQL" | psql_en "$ORIGEN")
  if [ "$ACTUAL" != "$RESTAURADO" ]; then
    echo "⚠️  Los conteos difieren de la base $ORIGEN (normal si hubo actividad después del respaldo):"
    echo "   respaldo: $RESTAURADO"
    echo "   origen  : $ACTUAL"
    exit 2
  fi
  echo "→ Filas por tabla idénticas a la base $ORIGEN"
  for tabla in facturas comandas ingredientes inventario_movimientos caja_sesiones caja_movimientos; do
    huella_sql="SELECT md5(COALESCE(string_agg(md5(to_jsonb(t)::text), '' ORDER BY id), '')) FROM public.$tabla t;"
    origen_huella=$(echo "$huella_sql" | psql_en "$ORIGEN")
    restaurada_huella=$(echo "$huella_sql" | psql_en "$TEMPORAL")
    if [ "$origen_huella" != "$restaurada_huella" ]; then
      echo "❌ El contenido de $tabla cambió respecto a la base de origen."
      exit 2
    fi
    echo "→ Contenido idéntico en $tabla"
  done
fi
echo "✅ Restauración verificada: $(echo "$RESTAURADO" | wc -w) tablas restauradas correctamente."
