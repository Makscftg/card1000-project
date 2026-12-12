# ISSUE-004 — Надёжные PID-файлы в start/stop/restart

- **Приоритет:** P2
- **Область:** `devenv/start.sh`, `devenv/stop.sh`, `devenv/restart-backend.sh`
- **Сложность:** S
- **Статус:** ⬜ Не начато

## Проблема

`start.sh` сохраняет в `.run/backend.pid` и `.run/frontend.pid` PID
subshell-обёртки, а не самого процесса:

```
.run/backend.pid = 10379   # bash ./start.sh
node dist/backend/src/main.js (pid 10380, дочерний)
```

Сейчас `stop.sh` спасает `pkill -P` и fallback `fuser -k 3000/tcp`, поэтому
остановка работает, но это хрупко:

- при изменении портов/команд fallback может не сработать;
- `status.sh` и внешние скрипты видят не тот PID;
- возможны осиротевшие `vite`/`npm` при завершении только обёртки.

## Предлагаемое решение

- Запускать процесс так, чтобы в `$!` был реальный PID:
  ```bash
  ( cd "$repo/backend" && exec setsid nohup node dist/backend/src/main.js \
      > "$run/backend.log" 2>&1 ) &
  echo $! > "$run/backend.pid"
  ```
  либо использовать `start-stop-daemon --make-pidfile`.
- Для frontend хранить PID группы процессов (`setsid`, `kill -- -PGID`).
- В `stop.sh` сначала убивать группу, затем проверять порт; убрать
  зависимость от `fuser` как основного механизма.
- В `status.sh` показывать реальные команды/PID и проверять, что PID из файла
  жив и соответствует ожидаемому процессу.

## Критерии готовности

- В pid-файлах реальные PID node/npm.
- `stop.sh` гарантированно освобождает 3000/3001/5433 без fallback-магии.
- Повторный `start.sh` не создаёт дубли процессов.
