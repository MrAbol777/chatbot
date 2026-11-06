#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

project=/root/danoa/chatbot-main
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
backup="/root/danoa/production-backups/pre-noa-reset-repair-$stamp"
app_stopped=0
success=0

finish() {
  local original=$?
  trap - EXIT
  if [ "$app_stopped" = 1 ]; then
    (cd "$project" && docker compose up -d --no-build --no-deps app) || true
  fi
  if [ "$success" = 1 ]; then echo "NOA_REPAIR_COMPLETE backup=$backup";
  else echo "NOA_REPAIR_INCOMPLETE backup=$backup"; fi
  exit "$original"
}
trap finish EXIT

cd "$project"
docker compose config --quiet
[ "$(docker inspect -f '{{.State.Health.Status}}' chatbot-app)" = healthy ]
[ "$(docker inspect -f '{{.State.Health.Status}}' chatbot-mysql)" = healthy ]
active="$(docker exec -i chatbot-mysql sh -lc 'exec mariadb -uroot -p"$MYSQL_ROOT_PASSWORD" -D "$MYSQL_DATABASE" -N' <<'SQL'
SELECT (SELECT COUNT(*) FROM app_noa_reservations WHERE status='reserved') +
       (SELECT COUNT(*) FROM app_video_generations WHERE status IN ('pending','queued','processing','storing')) +
       (SELECT COUNT(*) FROM image_generations WHERE status IN ('pending','queued','processing'));
SQL
)"
[ "$active" = 0 ] || { echo "ACTIVE_WORK=$active"; exit 1; }

app_stopped=1
docker compose stop -t 90 app >/dev/null
reserved="$(docker exec -i chatbot-mysql sh -lc 'exec mariadb -uroot -p"$MYSQL_ROOT_PASSWORD" -D "$MYSQL_DATABASE" -N' <<'SQL'
SELECT COUNT(*) FROM app_noa_reservations WHERE status='reserved';
SQL
)"
[ "$reserved" = 0 ] || { echo "RESERVATIONS_AFTER_STOP=$reserved"; exit 1; }
mkdir -p "$backup"
chmod 700 "$backup"
echo "BACKUP_STARTED path=$backup"
tar -C /root/danoa -czf "$backup/source.tar.gz" chatbot-main
docker exec chatbot-mysql sh -lc 'exec mariadb-dump -uroot -p"$MYSQL_ROOT_PASSWORD" --single-transaction --quick --routines --events --triggers --skip-lock-tables "$MYSQL_DATABASE"' \
  | gzip -1 > "$backup/mysql.sql.gz"

mapfile -t mounts < <(docker inspect -f '{{range .Mounts}}{{println .Destination .Source}}{{end}}' chatbot-app)
declare -A sources=()
for line in "${mounts[@]}"; do
  [ -n "$line" ] || continue
  read -r destination source <<< "$line"
  [ -n "$destination" ] || continue
  sources["$destination"]="$source"
done
destinations=(/app/backend/uploads /var/lib/danoa/image-to-image /var/lib/danoa/video-inputs /var/lib/danoa/video-results /var/lib/danoa/generated-images /var/lib/danoa/conversation-memory)
media=()
for destination in "${destinations[@]}"; do
  source="${sources[$destination]:-}"
  [ -n "$source" ] && [ -d "$source" ] || { echo "MISSING_MOUNT=$destination"; exit 1; }
  media+=("${source#/}")
done
tar -C / -czf "$backup/media.tar.gz" "${media[@]}"
(cd "$backup" && sha256sum source.tar.gz mysql.sql.gz media.tar.gz > SHA256SUMS && sha256sum -c SHA256SUMS)
gzip -t "$backup/source.tar.gz" "$backup/mysql.sql.gz" "$backup/media.tar.gz"
echo BACKUP_VERIFIED

# The candidate image contains the tested ledger auditor. The repair script is
# mounted read-only from the locked release stage; no production source changes.
script="${1:?repair script path required}"
test -f "$script"
run_repair() {
  docker run --rm --network chatbot-main_default --env-file "$project/.env" \
    -e DATABASE_HOST=mysql --entrypoint node \
    -v "$script:/app/backend/scripts/reconcile-historical-noa-reset.js:ro" \
    -v "$backup:/repair-evidence" \
    danoa-candidate:20261029T132045Z-2468002 \
    /app/backend/scripts/reconcile-historical-noa-reset.js "$@"
}
wallet_hash() {
  docker exec chatbot-mysql sh -lc 'mariadb -uroot -p"$MYSQL_ROOT_PASSWORD" -D "$MYSQL_DATABASE" -N -e "SELECT wallet_id,available_balance,reserved_balance FROM app_noa_wallets ORDER BY wallet_id"' \
    | sha256sum | cut -d' ' -f1
}
before="$(wallet_hash)"
run_repair --apply --backup-dir /repair-evidence --confirm-db-backup --expected-targets 308
after="$(wallet_hash)"
[ "$before" = "$after" ] || { echo WALLET_HASH_CHANGED; exit 1; }
run_repair
echo WALLET_HASH_UNCHANGED

docker compose up -d --no-build --no-deps app >/dev/null
healthy=0
for _ in $(seq 1 30); do
  if [ "$(docker inspect -f '{{.State.Health.Status}}' chatbot-app 2>/dev/null || true)" = healthy ] \
    && curl -fsS --max-time 5 http://127.0.0.1:3000/healthz >/dev/null; then healthy=1; break; fi
  sleep 2
done
[ "$healthy" = 1 ] || { echo APP_HEALTH_FAILED; exit 1; }
curl -fsS --max-time 15 https://danoa.ir/healthz >/dev/null
echo APP_AND_PUBLIC_HEALTH_OK
app_stopped=0
success=1
