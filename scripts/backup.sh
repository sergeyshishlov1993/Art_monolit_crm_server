#!/usr/bin/env bash
# Ежедневный бэкап БД: дамп → gzip → локально 7 штук → S3. Ошибка → сообщение в Telegram.
# Доступ к MySQL — из ~/.my.cnf (юзер backup), ключи S3 — профиль aws "backup" (только PutObject).
# Переменные: BACKUP_BUCKET, DB_NAME, BOT_TOKEN, ALERT_CHAT_ID (из /etc/crm-backup.env).
set -euo pipefail
source /etc/crm-backup.env

dir=/var/backups/crm
file="$dir/$DB_NAME-$(date +%F-%H%M).sql.gz"
mkdir -p "$dir"

alert() { curl -s "https://api.telegram.org/bot$BOT_TOKEN/sendMessage" -d chat_id="$ALERT_CHAT_ID" -d text="❌ Бэкап CRM не сделан: $1" >/dev/null; }
trap 'alert "строка $LINENO"' ERR

mysqldump --single-transaction --routines --triggers "$DB_NAME" | gzip > "$file"
aws s3 cp "$file" "s3://$BACKUP_BUCKET/db/" --profile backup --only-show-errors
ls -1t "$dir"/*.sql.gz | tail -n +8 | xargs -r rm --
