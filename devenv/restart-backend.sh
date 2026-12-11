#!/usr/bin/env bash
# Перезапуск только backend (порт 3001) с правильным окружением.
# Причина отдельного скрипта: start.sh пропускает запуск, если порт уже слушает,
# а JWT_SECRET/DATABASE_URL должны быть в окружении процесса.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd "$here/.." && pwd)"
run="$here/.run"

export DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:5433/thousand?schema=public"
export JWT_SECRET="${JWT_SECRET:-card1000-dev-secret}"
export FRONTEND_URL="http://localhost:3000"

pidfile="$run/backend.pid"
if [ -f "$pidfile" ]; then
  old="$(cat "$pidfile")"
  if kill -0 "$old" 2>/dev/null; then
    echo "[backend] останавливаю старый pid $old"
    kill "$old" 2>/dev/null || true
    for i in $(seq 1 20); do kill -0 "$old" 2>/dev/null || break; sleep 0.5; done
  fi
fi
# На всякий случай — по порту
pids=$(ss -ltnp 2>/dev/null | awk '/:3001 /{print $NF}' | grep -oE 'pid=[0-9]+' | cut -d= -f2 | sort -u || true)
for p in $pids; do kill "$p" 2>/dev/null || true; done
sleep 1

cd "$repo/backend"
setsid nohup node dist/backend/src/main.js > "$run/backend.log" 2>&1 < /dev/null &
echo $! > "$pidfile"
echo "[backend] запущен pid $(cat "$pidfile")"

for i in $(seq 1 60); do
  if ss -ltn 2>/dev/null | grep -q ':3001 '; then
    echo "[backend] слушает 3001"
    exit 0
  fi
  sleep 1
done
echo "[backend] не поднялся, лог:" >&2
tail -n 40 "$run/backend.log" >&2
exit 1
