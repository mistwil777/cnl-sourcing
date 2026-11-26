#!/bin/bash
# backup-cnl.sh — Sauvegarde quotidienne de la base CNL Sourcing (cron VPS, 3h30).
# Cron : 30 3 * * * bash /opt/cnl-sourcing/scripts/backup-cnl.sh >> /var/log/backup-cnl.log 2>&1
# Restauration : gunzip -c /opt/backups/cnl_AAAAMMJJ_HHMM.sql.gz | docker exec -i cnl_postgres psql -U cnl_user -d cnlsourcing
set -euo pipefail

BACKUP_DIR="/opt/backups"
RETENTION_DAYS=14
DATE=$(date +%Y%m%d_%H%M)
FILE="$BACKUP_DIR/cnl_$DATE.sql.gz"

mkdir -p "$BACKUP_DIR"
docker exec cnl_postgres pg_dump -U cnl_user -d cnlsourcing --no-owner | gzip > "$FILE"

# Un dump vide signifie un échec silencieux : on le supprime et on sort en erreur
if [ "$(gzip -cd "$FILE" | head -c 100 | wc -c)" -lt 100 ]; then
  rm -f "$FILE"; echo "[$DATE] ÉCHEC : dump vide"; exit 1
fi

find "$BACKUP_DIR" -name "cnl_*.sql.gz" -mtime +$RETENTION_DAYS -delete
echo "[$DATE] OK $(du -h "$FILE" | cut -f1) — $(ls "$BACKUP_DIR"/cnl_*.sql.gz | wc -l) sauvegardes conservées"
