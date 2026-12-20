#!/usr/bin/env node
/**
 * Стенд стратегии «Тысячи»: играет партии без браузера и сравнивает варианты.
 *
 * Примеры:
 *   node bench-strategy.mjs                 # 30 партий: sim(32) vs эвристика
 *   GAMES=50 ROLLOUTS=48 node bench-strategy.mjs
 *   MODE=all node bench-strategy.mjs        # добавить случайного игрока
 *
 * Метрики по каждому месту: победы, средний счёт, доля выполненных заказов,
 * объявленных браков и собранных бонусов брака.
 */
import { createRequire } from 'module';
const require = createRequire(import.meta.url);

const E = require('../game-engine/dist/game-engine.js');
const S = require('../game-engine/dist/strategy.js');

const GAMES = Number(process.env.GAMES || 30);
const ROLLOUTS = Number(process.env.ROLLOUTS || 32);
const MODE = process.env.MODE || 'sim-vs-heuristic';
const SEED = Number(process.env.SEED || 1);

// Детерминированный ГПСЧ, чтобы прогоны были воспроизводимы.
const audit = { finished: 0, guard: 0, barrel: 0, dealer100: 0, delta: 0 };
let seed = SEED >>> 0;
function rng() {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
}

const SUITS = ['hearts', 'diamonds', 'clubs', 'spades'];
const RANKS = ['9', 'J', 'Q', 'K', '10', 'A'];
const VALUE = { '9': 0, 'J': 2, 'Q': 3, 'K': 4, '10': 10, 'A': 11 };

function makeDeck() {
  const deck = [];
  for (const suit of SUITS) for (const rank of RANKS) deck.push({ suit, rank, value: VALUE[rank] });
  return deck;
}

function randomLegalCard(state, player) {
  const valid = require('../game-engine/dist/trick.js').getValidCards(
    player.hand, state.currentTrick, state.trumpSuit
  );
  return valid[Math.floor(rng() * valid.length)] || null;
}

const { estimateBidMakeChance } = require('../game-engine/dist/bid-simulation.js');
function testBid(s, p) {
  const bid = S.chooseBid(s, p, 0);
  if (process.env.BID24 !== '1' || bid === null) return bid;
  const next = s.bid ? s.bid + (s.rules.biddingStep || 5) : 100;
  const ceiling = S.estimateHandPower(p.hand, s.trumpSuit, s.rules.aceMarriage) - 10;
  if (ceiling - next > 10) return bid;
  const deal = Math.random;
  try {
    Math.random = rng;
    const chance = estimateBidMakeChance(s, p, next, hand => S.chooseDiscard(hand, null, 2),
      { samples: 24, policy: S.heuristicCard, rng });
    return chance < 0.6 ? null : next;
  } finally { Math.random = deal; }
}

const STRATEGIES = {
  sim: {
    label: `sim(${ROLLOUTS})`,
    bid: testBid,
    card: (s, p) => S.chooseCard(s, p, ROLLOUTS),
    discard: (s, p) => S.chooseDiscard(p.hand, s.trumpSuit, 2),
    marriage: (s, p) => S.chooseMarriage(s, p),
  },
  heuristic: {
    label: 'эвристика',
    bid: (s, p) => S.chooseBid(s, p),
    card: (s, p) => S.chooseCard(s, p, 0),
    discard: (s, p) => S.chooseDiscard(p.hand, s.trumpSuit, 2),
    marriage: (s, p) => S.chooseMarriage(s, p),
  },
  random: {
    label: 'случайный',
    bid: (s, p) => (s.bid === 0 ? 100 : (rng() < 0.5 ? null : s.bid + 5)),
    card: (s, p) => randomLegalCard(s, p),
    discard: (s, p) => p.hand.slice(0, 2),
    marriage: () => null,
  },
};

const LAYOUTS = {
  'sim-vs-heuristic': ['sim', 'heuristic', 'heuristic'],
  'all': ['sim', 'heuristic', 'random'],
};

if (process.env.LAYOUT) LAYOUTS.custom = process.env.LAYOUT.split(',');
const layout = LAYOUTS[MODE] || LAYOUTS['sim-vs-heuristic'];

const stats = {};
for (const name of new Set(layout)) {
  stats[name] = { games: 0, wins: 0, scoreSum: 0, bids: 0, bidsMade: 0, marriages: 0, bonuses: 0 };
}

function playGame(seats) {
  // Отдельный поток для тасования, заново для каждой пары партий.
  let deal = seed;
  Math.random = () => (deal = (1664525 * deal + 1013904223) >>> 0) / 4294967296;
  const players = seats.map((name, i) => ({ id: `p${i + 1}`, nickname: `${name}#${i + 1}` }));
  let s = E.createGameState(`bench_${Math.random().toString(36).slice(2, 9)}`, players, {
    dealerOpensAt100: true,
    limitBidToMarriages: true,
    writeOffEnabled: false,
    goldenKonEnabled: false,
    barrelEnabled: true,
    redealFourNines: true,
    redealLowHand: true,
    redealTalonUnder5: true,
  });
  s = E.startGame(s);

  const realLog = console.log;
  console.log = () => {};

  const firstRound = s.roundNumber;
  const countedTricks = new WeakSet();
  let guard = 0;
  while (s.status !== 'finished' && guard++ < 20000) {
    if (process.env.ONE_ROUND && s.roundNumber !== firstRound) break;
    const cur = s.players[s.currentPlayerIndex];
    const seatIdx = s.players.findIndex((p) => p.id === cur.id);
    const strat = STRATEGIES[seats[seatIdx]];
    const st = stats[seats[seatIdx]];

    try {
      if (s.phase === 'bidding') {
        const bid = strat.bid(s, cur);
        if (bid === null) s = E.passBid(s, cur.id);
        else { s = E.placeBid(s, cur.id, bid); }
      } else if (s.phase === 'talon_open') {
        s = E.takeTalon(s, s.bidderId);
      } else if (s.phase === 'give_cards') {
        if (E.canRequestTalonRedeal(s, s.bidderId)) { s = E.requestTalonRedeal(s, s.bidderId); continue; }
        const bidder = s.players.find((p) => p.id === s.bidderId);
        const bIdx = s.players.findIndex((p) => p.id === bidder.id);
        const cards = STRATEGIES[seats[bIdx]].discard(s, bidder);
        const targets = s.players.filter((p) => p.id !== bidder.id).map((p) => p.id);
        s = E.giveCards(s, bidder.id, cards, targets);
      } else if (s.phase === 'declare_final_bid') {
        const bIdx = s.players.findIndex((p) => p.id === s.bidderId);
        s = E.declareFinalBid(s, s.bidderId, Math.max(s.bid, 100));
      } else if (s.phase === 'trick_playing') {
        const suit = strat.marriage(s, cur);
        if (suit) { st.marriages++; s = E.declareMarriage(s, cur.id, suit); }
        const card = strat.card(s, s.players[s.currentPlayerIndex]);
        if (!card) break;
        const bidder = seats[s.players.findIndex(p => p.id === s.bidderId)];
        const round = s.roundNumber;
        const before = { ...s, players: s.players.map(p => ({ ...p })) };
        const i = seats.indexOf("sim");
        s = E.playCard(s, s.players[s.currentPlayerIndex].id, card);
        if (s.roundNumber !== round || s.status === "finished") {
          const result = s.logs.findLast(l => l.action === 'SCORE_ROUND');
          if (bidder && stats[bidder]) {
            stats[bidder].bids++;
            if (result?.data?.bidMade) stats[bidder].bidsMade++;
          }
          if (before.players[i]?.isOnBarrel) {
            audit.barrel++;
            audit.delta += s.players[i].score - before.players[i].score;
            if (before.dealerIndex === i && before.bid === 100 && before.bidderId === before.players[i].id) audit.dealer100++;
          }
        }
        // Бонус брака считаем один раз на взятку.
        const lastTrick = s.tricks && s.tricks[s.tricks.length - 1];
        if (lastTrick && !countedTricks.has(lastTrick)) {
          countedTricks.add(lastTrick);
          if (lastTrick.marriageBonusOwnerId && lastTrick.marriagePoints > 0) {
            const ownerIdx = s.players.findIndex((p) => p.id === lastTrick.marriageBonusOwnerId);
            const ownerName = seats[ownerIdx];
            if (stats[ownerName]) stats[ownerName].bonuses++;
          }
        }
      } else if (s.phase === 'round_finished') {
        break;
      } else {
        break;
      }

    } catch (e) {
      realLog('ошибка хода:', e.message);
      break;
    }
  }

  console.log = realLog;

  if (s.status === "finished") audit.finished++;
  else if (!process.env.ONE_ROUND) {
    if (guard <= 20000) throw new Error(`Unexpected stop: ${s.phase}`);
    audit.guard++;
    return;
  }
  const winner = s.players.reduce((a, b) => (b.score > a.score ? b : a));
  s.players.forEach((p, i) => {
    const name = seats[i];
    const st = stats[name];
    st.games++;
    st.scoreSum += p.score;
    st.allowed = (st.allowed || 0) + s.players.reduce((sum, q) => sum + (q === p ? 0 : q.score), 0);
    if (p.id === winner.id) st.wins++;
  });
  return s;
}

const started = Date.now();
for (let g = 0; g < GAMES; g++) {
  // Ротация мест, чтобы стратегии не зависели от позиции.
  const shift = g % layout.length;
  const seats = layout.map((_, i) => layout[(i + shift) % layout.length]);
  seed = (SEED + Math.imul(g, 2654435761)) >>> 0;
  playGame(seats);
  if ((g + 1) % 10 === 0) {
    process.stdout.write(`  партий: ${g + 1}/${GAMES}\r`);
  }
}

console.log(`\nСтенд: ${GAMES} ${process.env.ONE_ROUND ? 'раундов' : 'партий'}, ${Math.round((Date.now() - started) / 1000)} с\n`);
console.log('стратегия'.padEnd(16), 'соперники', 'побед'.padStart(7), 'ср.счёт'.padStart(9), 'заказы'.padStart(9), 'браки'.padStart(7), 'бонусы'.padStart(7));
for (const [name, st] of Object.entries(stats)) {
  const winRate = st.games ? (100 * st.wins / st.games).toFixed(1) : '0';
  const avg = st.games ? Math.round(st.scoreSum / st.games) : 0;
  const bidRate = !process.env.ONE_ROUND && st.bids ? `${Math.round(100 * st.bidsMade / st.bids)}%` : '—';
  console.log(
    STRATEGIES[name].label.padEnd(16),
    `соперники=${(st.allowed / st.games).toFixed(1)}`,
    `${winRate}%`.padStart(7),
    String(avg).padStart(9),
    bidRate.padStart(9),
    String(st.marriages).padStart(7),
    String(st.bonuses).padStart(7)
  );
}

console.log(JSON.stringify(stats.sim));
console.log(JSON.stringify(audit));
