#!/usr/bin/env bash
# Автоматический прогон полной партии «Тысячи» в инкогнито-Firefox.
# Требует запущенного ./start.sh.
#
# Использование:  ./play.sh [bots|join|create]
#   bots   (по умолчанию) — создать игру и играть с ботами
#   join                   — присоединиться к уже созданной игре
#   create                 — создать стол и дождаться игроков
#
# Подробнее — см. SCENARIOS.md
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$here"

MODE="${1:-bots}"

for p in 3000 3001 5433; do
  ss -ltn 2>/dev/null | grep -q ":$p " || {
    echo "❌ Порт $p не слушается. Сначала выполните ./start.sh" >&2
    exit 1
  }
done

node "$here/play.mjs" "$MODE"
echo
echo "Скриншоты и лог: $here/shots/"
