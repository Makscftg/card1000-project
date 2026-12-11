#!/usr/bin/env bash
# Показывает состояние портов и хвосты логов.
set -uo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
run="$here/.run"

echo "== Порты =="
for p in 5433 3001 3000; do
  if ss -ltn 2>/dev/null | grep -q ":$p "; then echo "  $p  ✅ слушает"; else echo "  $p  —"; fi
done

echo
echo "== Логи =="
for f in pg backend frontend; do
  if [ -f "$run/$f.log" ]; then
    echo "--- $f.log (последние 5 строк) ---"
    tail -n 5 "$run/$f.log"
  fi
done
