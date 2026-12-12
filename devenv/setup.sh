#!/usr/bin/env bash
# Разовая настройка локального окружения для игры «Тысяча» (card1000).
# Делает всё, что нужно перед первым запуском:
#   1. ставит зависимости devenv (embedded-postgres + selenium-webdriver);
#   2. проверяет зависимости backend/frontend (при отсутствии — ставит);
#   3. собирает game-engine и backend;
#   4. применяет Prisma-миграции к локальной БД.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd "$here/.." && pwd)"
cd "$here"

echo "==> [1/5] Зависимости devenv"
npm install --no-audit --no-fund
# npm блокирует postinstall-скрипты по умолчанию; для native-бинарников
# embedded-postgres нужно явно разрешить и пересобрать.
npm install-scripts approve @embedded-postgres/linux-x64 >/dev/null 2>&1 || true
npm rebuild @embedded-postgres/linux-x64 >/dev/null 2>&1 || true

echo "==> [2/5] Зависимости backend / frontend / game-engine"
[ -d "$repo/backend/node_modules" ]     || (cd "$repo/backend"     && npm install --no-audit --no-fund)
[ -d "$repo/frontend/node_modules" ]    || (cd "$repo/frontend"    && npm install --no-audit --no-fund)
[ -d "$repo/game-engine/node_modules" ] || (cd "$repo/game-engine" && npm install --no-audit --no-fund)

echo "==> [3/5] Сборка game-engine и backend"
(cd "$repo/game-engine" && npm run build) || true
(cd "$repo/backend"     && npx prisma generate && npm run build)

echo "==> [4/5] Запуск embedded PostgreSQL и применение миграций"
./start-pg-only.sh

echo "==> [5/5] migrate deploy"
( cd "$repo/backend" \
  && DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:5433/thousand?schema=public" \
     npx prisma migrate deploy )

echo
echo "✅ Готово. Запускайте игру командой:  ./start.sh"
echo "   Демонстрационный прогон в браузере: ./play.sh"
