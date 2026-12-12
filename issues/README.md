# Backlog — card1000-project

Локальный список задач по итогам развёртывания и полной партии
(2026-12-12). Формат: один файл на задачу, статус меняется в заголовке файла.

| ID | Приоритет | Задача | Статус |
|----|-----------|--------|--------|
| [ISSUE-001](./ISSUE-001-persist-game-state.md) | P1 | Сохранять состояние партии в БД и переживать рестарт | ⬜ не начато |
| [ISSUE-002](./ISSUE-002-docker-deploy.md) | P1 | Довести Docker-развёртывание до рабочего состояния | ⬜ не начато |
| [ISSUE-003](./ISSUE-003-final-screen-and-round-history.md) | P2 | Финальный экран, история раундов и подписи очков | ⬜ не начато |
| [ISSUE-004](./ISSUE-004-pid-management.md) | P2 | Надёжные PID-файлы в start/stop/restart | ⬜ не начато |
| [ISSUE-005](./ISSUE-005-setup-script-robustness.md) | P2 | Устойчивость `devenv/setup.sh` | ⬜ не начато |
| [ISSUE-006](./ISSUE-006-tests.md) | P2 | Автотесты и рабочие команды `npm test` | ⬜ не начато |
| [ISSUE-007](./ISSUE-007-strategy-docs-sync.md) | P3 | Синхронизировать документацию стратегии с кодом | ⬜ не начато |
| [ISSUE-008](./ISSUE-008-api-status-contract.md) | P3 | Коды ответов и контракт API | ⬜ не начато |
| [ISSUE-009](./ISSUE-009-dependency-upkeep.md) | P3 | Обслуживание зависимостей и версии Node | ⬜ не начато |
| [ISSUE-010](./ISSUE-010-four-player-mode.md) | P3 | Решить судьбу режима на 4 игроков | ⬜ не начато |

## Уже исправлено в этом заходе

- права `100755` на `devenv/*.sh`;
- актуализация README и devenv-документации;
- `allowScripts` для embedded PostgreSQL;
- пустой email при регистрации (backend + frontend).
