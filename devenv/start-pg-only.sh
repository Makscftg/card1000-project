#!/usr/bin/env bash
# Запускает только embedded PostgreSQL (порт 5433) в фоне.
# Идемпотентно: если порт уже слушается — ничего не делает.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$here"
run="$here/.run"; mkdir -p "$run"

port="${PGPORT:-5433}"

if ss -ltn 2>/dev/null | grep -q ":${port} "; then
  echo "[pg] уже слушает порт ${port}"
  exit 0
fi

echo "[pg] запускаю embedded PostgreSQL на порту ${port}..."
nohup node "$here/pg.js" > "$run/pg.log" 2>&1 &
echo $! > "$run/pg.pid"

for i in $(seq 1 60); do
  if ss -ltn 2>/dev/null | grep -q ":${port} "; then
    echo "[pg] готов (pid $(cat "$run/pg.pid"))"
    exit 0
  fi
  sleep 1
done

echo "[pg] ОШИБКА: не дождался старта. Смотри $run/pg.log" >&2
tail -n 30 "$run/pg.log" >&2 || true
exit 1
