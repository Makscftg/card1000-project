# ISSUE-009 — Обслуживание зависимостей и версии Node

- **Приоритет:** P3
- **Область:** все `package.json`, lock-файлы, CI
- **Сложность:** S
- **Статус:** ⬜ Не начато

## Проблема

Установка на чистом окружении (Node 24.22.3, npm 11.19.1) прошла, но с
большим количеством предупреждений:

- deprecated: `@types/socket.io@3.0.2`, `inflight`, `npmlog`, `rimraf@3`,
  `glob@7/10`, `are-we-there-yet`, `gauge@3`, `tar@6`, `eslint@8`;
- `caniuse-lite` устарел на ~8 месяцев;
- npm 11 блокирует install scripts: `setup.sh` отдельно разрешает
  `@embedded-postgres/linux-x64`, но для `bcrypt`, `prisma`, `esbuild`
  предупреждения остаются (работает за счёт prebuilt-бинарников);
- в `package.json` нет поля `engines`; README говорит Node 18+, проверено
  на Node 24, Docker использует Node 18 — версии расходятся;
- `@types/node` в game-engine указан `^25.6.0` при TypeScript 5.3.

## Предлагаемое решение

- Зафиксировать поддерживаемые версии через `engines` + `.nvmrc`
  (например, Node 20/22 LTS) и обновить Docker-образы.
- Обновить/заменить deprecated-пакеты; убрать `@types/socket.io` (стаб).
- Настроить Dependabot/Renovate и `npm audit` в CI.
- Явно описать политику install scripts (`allowScripts`) для native-пакетов.
- Обновить `caniuse-lite` или зафиксировать browserslist.

## Критерии готовности

- `npm install` на чистой машине без критичных предупреждений.
- Версии Node согласованы между README, Docker и CI.
- Есть автоматическое обновление зависимостей.
