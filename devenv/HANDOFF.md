# Handoff — card1000 «Тысяча»

## Где мы сейчас

Стек выключен (порты 3000/3001/5433 не слушают). Локальный `opencode serve --service` жив.
Поднимать так (без `| tail`, иначе обёртка висит):

```bash
cd /home/user/opencode/card1000/devenv
./start.sh > .run/start.log 2>&1
./status.sh
```

## Что сделано (этапы A/B/C)

- **A. Настройки партии**: `frontend/src/types/gameRules.ts`, `frontend/src/components/GameRulesForm.tsx`,
  вкладка на столе в `frontend/src/pages/GameTable.tsx`, сохранение в БД (`updateRules`).
- **B. Правила**: `game-engine/src/game-engine.ts` — лимит торгов 120+браки, раздающий 100,
  роспись, золотой кон ×2, 555/−555, бочка (3 скатывания → счёт 0), болты, пересдачи
  (4 девятки, <14 очков, после сноса, пустой прикуп), победа 1000/1005, тузовый марьяж.
- **C. Стратегия**: `game-engine/src/strategy.ts` (единая для ботов и автопилота),
  `simulation.ts` и `bid-simulation.ts` (Monte-Carlo), стенд `devenv/bench-strategy.mjs`.

По умолчанию включена эвристика, MC — за env-флагами:
`STRATEGY_ROLLOUTS`, `STRATEGY_BID_SAMPLES`, `STRATEGY_BID_CONFIDENCE`,
`STRATEGY_OPP_WEIGHT`, `STRATEGY_BID_MARGIN` (сейчас 20).

## Полная партия с золотым коном (последний прогон)

`devenv/.run/full-golden3.log`, скриншоты `devenv/shots/bots-*.png`.
78 раундов, 921 действие, 0 ошибок. Победил Bot Alice — 1000 очков; Bot Bob 360;
мой игрок −270. Память бэкенда 140 МБ (утечка исправлена: `logAction` больше не пишет
полный снимок игры). Бочка сработала: Bot Bob упал с 660 до 0 после 3 скатываний.

## Жалобы пользователя на стратегию (НЕ исправлено — следующий шаг)

1. Боты ходят младшими картами, хотя на руке есть тузы.
2. При сносе после торговли сбрасываются карты из готовых марьяжей.
3. На 25-м раунде «слит тузовый марьяж» (в той партии правило `aceMarriage` было **off** —
   но сам факт плохого выбора карт подтверждён).
4. Заказчики регулярно не выполняют заказы (счёт уходит в минус).

Факты из лога раунда 25: снос `9diamonds`, `Jhearts`; затем ходы
`Q♦, Q♣, K♥, A♠, 10♣, A♥, A♦, A♣`. То есть тузы сыграны, но не в том порядке,
и стратегию нужно пересматривать.

## План (вариант 2, одобрен пользователем)

1. **Жёсткая эвристика-заготовка для прокруток**:
   - заход — туз, затем 10, затем старшая длинной масти (не младшая!);
   - снос — никогда не сбрасывать K/Q полного марьяжа и тузы; сбрасывать 9/J коротких мастей;
   - при включённом `aceMarriage` — собирать 4 туза подряд.
2. **Сильная политика прокрутки** в `simulation.ts`: сейчас `policy = heuristicCard`,
   поэтому MC подстраивается под слабую модель. Использовать улучшенную эвристику выше.
3. **Оценка заказчика**: при `viewerId === bidderId` цель — выполнить заказ, а не просто
   максимизировать очки. Добавить в `evaluateCardWithSamples` бонус за `
   myRoundPointsAfter >= bid`, штраф за провал; сравнивать с текущим прогрессом.
4. **Торговля MC**: `bid-simulation.ts` — сейчас confidence 0.6 завышает реальный
   процент выполнения; калибровать Confidence по стенду.
5. **Замеры**: `cd devenv && GAMES=30 MODE=sim-vs-heuristic node bench-strategy.mjs`
   и `MODE=all`. Цель: MC ≥ эвристики по «победам» и «среднему счёту».
6. **Прогон полной партии** с золотым коном, сравнить с 78 раундами.

## Важные детали

- Сборки после правок: `cd game-engine && npm run build`, `cd backend && npm run build`,
  `cd frontend && npx tsc --noEmit`. dist должен быть новее src.
- Бэкенд перезапуск: `cd devenv && ./restart-backend.sh`.
- Полный прогон:
  ```bash
  cd devenv
  RULES='{"winScore":1000,"goldenKonEnabled":true,"goldenKonRounds":3,"goldenKonMultiplier":2,"dealerOpensAt100":true,"limitBidToMarriages":true,"writeOffEnabled":true,"barrelEnabled":true,"resetAt555":false,"resetAtMinus555":false,"redealFourNines":true,"redealLowHand":true,"redealTalonUnder5":true,"aceMarriage":"off","darkBidMode":"off","roundTo5ForNonBidder":true}'
  GAME_RULES_JSON="$RULES" AUTOPLAY_TIMEOUT_MS=5400000 STALL_MS=180000 \
    setsid nohup node play.mjs bots > .run/full-next.log 2>&1 < /dev/null &
  ```
- `play.mjs` — правки предупреждения «ставка повторяется» и детекта мёртвого стола уже внесены.
- Журнал бэкенда (`logAction`) пишет компактную сводку, не полный state — не откатывать!
