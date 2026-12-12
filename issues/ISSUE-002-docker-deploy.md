# ISSUE-002 — Довести Docker-развёртывание до рабочего состояния

- **Приоритет:** P1
- **Область:** `docker-compose.yml`, `backend/Dockerfile`, `frontend/Dockerfile`, nginx, README
- **Сложность:** M
- **Статус:** ⬜ Не начато

## Проблема

Инструкция `docker-compose up -d` в README сейчас не может дать рабочую игру:

1. **Нет миграций.** Compose поднимает `postgres:15-alpine`, но не выполняет
   `prisma migrate deploy`. Backend стартует на пустой БД; регистрация и игры
   упадут на отсутствующих таблицах.
2. **Нет proxy для API/WebSocket.** Frontend собирается в nginx, но в образе
   нет конфигурации для `/api` и `/socket.io`. В dev-режиме это делает Vite
   (`frontend/vite.config.ts`), в production — некому.
3. **Устаревший корневой `Dockerfile`.** Он копирует `package*.json` из корня,
   которых там нет, и запускает `npm run build`. Compose его не использует,
   но файл вводит в заблуждение.
4. **Prisma CLI удаляется** из runtime-образа (`npm prune --omit=dev`),
   поэтому миграции нужно запускать отдельным шагом/сервисом.

## Предлагаемое решение

- Добавить в compose сервис `migrate` (тот же backend-образ, команда
  `npx prisma migrate deploy`) с `depends_on: db: condition: service_healthy`.
- Добавить healthcheck для PostgreSQL.
- Добавить `frontend/nginx.conf` с:
  - `location /api/ { proxy_pass http://backend:3001/; }`
  - `location /socket.io/ { proxy_pass http://backend:3001; proxy_http_version 1.1; Upgrade/Connection; }`
  - SPA fallback `try_files $uri /index.html;`.
- Удалить или починить корневой `Dockerfile`.
- Проверить `docker compose up --build` с нуля и пройти регистрацию/партию.

## Критерии готовности

- `docker compose up --build` на чистой машине поднимает игру на
  http://localhost:3000 без ручных миграций.
- Регистрация, создание игры, WebSocket-ходы и перезагрузка страницы работают.
- README содержит проверенную Docker-инструкцию либо явную пометку, что
  Docker не поддерживается.
