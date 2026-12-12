#!/usr/bin/env bash
# Останавливает frontend, backend и embedded PostgreSQL (по pid-файлам из .run/).
set -uo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
run="$here/.run"

stop_pidfile() {
  local name="$1" file="$2"
  if [ -f "$file" ]; then
    local pid; pid="$(cat "$file" 2>/dev/null || true)"
    if [ -n "${pid:-}" ] && kill -0 "$pid" 2>/dev/null; then
      # убиваем всё дерево процессов (npm run dev порождает vite)
      pkill -TERM -P "$pid" 2>/dev/null || true
      kill -TERM "$pid" 2>/dev/null || true
      sleep 1
      kill -KILL "$pid" 2>/dev/null || true
      echo "[stop] $name остановлен (pid $pid)"
    fi
    rm -f "$file"
  fi
}

stop_pidfile "frontend" "$run/frontend.pid"
stop_pidfile "backend"  "$run/backend.pid"
stop_pidfile "postgres" "$run/pg.pid"

# На случай, если vite остался висеть на порту 3000 (его pid не в pid-файле).
for p in 3000 3001; do
  if ss -ltn 2>/dev/null | grep -q ":$p "; then
    echo "[stop] порт $p всё ещё занят — ищу процесс"
    fuser -k "${p}/tcp" 2>/dev/null || true
  fi
done

echo "✅ Остановлено."
