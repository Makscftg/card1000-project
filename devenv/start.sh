#!/usr/bin/env bash
# Полный запуск локальной игры «Тысяча»: PostgreSQL + backend + frontend.
# Идемпотентно: уже запущенные части повторно не стартуют.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd "$here/.." && pwd)"
run="$here/.run"; mkdir -p "$run"
cd "$here"

pg_port="${PGPORT:-5433}"
be_port="${PORT:-3001}"
fe_port=3000

export DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:${pg_port}/thousand?schema=public"
# ВАЖНО: JWT_SECRET задаём в окружении запускающего процесса.
# Если положить его только в backend/.env, приложение подписывает токен
# дефолтным 'your-secret-key' (JwtModule.register() вызывается до чтения .env),
# а проверяет — значением из .env → все запросы падают с 401.
export JWT_SECRET="${JWT_SECRET:-card1000-dev-secret}"
export FRONTEND_URL="http://localhost:${fe_port}"

echo "==> PostgreSQL"
"$here/start-pg-only.sh"

if ss -ltn 2>/dev/null | grep -q ":${be_port} "; then
  echo "==> backend уже слушает ${be_port}"
else
  echo "==> backend (порт ${be_port})"
  if [ ! -f "$repo/backend/dist/backend/src/main.js" ]; then
    echo "    dist не найден — собираю..."
    (cd "$repo/backend" && npm run build)
  fi
  ( cd "$repo/backend" \
    && nohup node dist/backend/src/main.js > "$run/backend.log" 2>&1 & echo $! > "$run/backend.pid" )
  for i in $(seq 1 60); do
    ss -ltn 2>/dev/null | grep -q ":${be_port} " && break
    sleep 1
  done
  ss -ltn 2>/dev/null | grep -q ":${be_port} " \
    || { echo "backend не запустился, лог:"; tail -n 30 "$run/backend.log"; exit 1; }
fi

if ss -ltn 2>/dev/null | grep -q ":${fe_port} "; then
  echo "==> frontend уже слушает ${fe_port}"
else
  echo "==> frontend (порт ${fe_port})"
  ( cd "$repo/frontend" \
    && nohup npm run dev > "$run/frontend.log" 2>&1 & echo $! > "$run/frontend.pid" )
  for i in $(seq 1 60); do
    ss -ltn 2>/dev/null | grep -q ":${fe_port} " && break
    sleep 1
  done
fi

echo
echo "✅ Игра доступна:  http://localhost:${fe_port}"
echo "   Остановить:     ./stop.sh"
echo "   Прогон в браузере: ./play.sh"
