/**
 * play.mjs — автоматический прогон игры «Тысяча» (card1000) в приватном
 * окне Firefox. Играет ПОЛНУЮ партию (несколько раундов) до победы одного из
 * игроков (1000 очков) и сохраняет скриншоты каждого этапа.
 *
 * Автопилот проходит все фазы (bidding → talon_open → give_cards →
 * declare_final_bid → trick_playing). В розыгрыше он объявляет марьяж
 * (K+Q одной масти), когда ведёт взятку, и затем ходит K или Q этой масти,
 * чтобы забрать бонус марьяжа; иначе играет младшей допустимой картой.
 *
 * Режимы (варианты сценариев, см. SCENARIOS.md):
 *   bots   (по умолчанию) — зарегистрироваться, создать игру, нажать
 *                           «Start Game» (бэкенд добавит 2 ботов) и играть.
 *   join                  — зайти в лобби, присоединиться к уже созданной
 *                           игре (кнопка Join) и играть (стартует создатель).
 *   create                — создать стол, дождаться подключения игрока(ов),
 *                           затем нажать «Start Game» и играть.
 *
 * Запуск:
 *   node play.mjs [bots|join|create]
 *   ./play.sh [bots|join|create]
 *
 * Переменные окружения:
 *   BID_CAP            — максимальная ставка, которую делает бот-игрок (по умолч. 130)
 *   AUTOPLAY_TIMEOUT_MS— жёсткий лимит на партию (по умолч. 900000 = 15 мин)
 *   WAIT_SECONDS       — сколько ждать игроков/игр в режимах create/join (по умолч. 120)
 *   MAX_ROUNDS         — остановиться после N раундов (по умолч. 0 = без лимита)
 *   HEADLESS=1         — запустить Firefox без окна
 *   FRONTEND_URL       — адрес фронтенда (по умолч. http://localhost:3000)
 *   FIREFOX_BIN        — путь к бинарю Firefox
 */
import { Builder, By, until } from 'selenium-webdriver';
import firefox from 'selenium-webdriver/firefox.js';
import fs from 'fs';
import path from 'path';
import net from 'net';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { chooseBid, chooseCard, chooseDiscard, chooseFinalBid, chooseMarriage } from '../game-engine/dist/strategy.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.env.FRONTEND_URL || 'http://localhost:3000';
const FIREFOX_BIN = process.env.FIREFOX_BIN || '/snap/firefox/current/usr/lib/firefox/firefox';
const SHOTS = path.join(__dirname, 'shots');
fs.mkdirSync(SHOTS, { recursive: true });

const MODE = (process.argv[2] || process.env.MODE || 'bots').toLowerCase();
const BID_CAP = Number(process.env.BID_CAP || 130);
const AUTOPLAY_TIMEOUT_MS = Number(process.env.AUTOPLAY_TIMEOUT_MS || 900_000);
const WAIT_SECONDS = Number(process.env.WAIT_SECONDS || 120);
// MAX_ROUNDS > 0 — остановить партию после указанного числа раундов
// (для коротких проверок достаточно 12; 0 = играть до победы/лимита времени).
const MAX_ROUNDS = Number(process.env.MAX_ROUNDS || 0);
// Сколько ждать «тишины» (нет действий), прежде чем считать прогон зависшим.
// В сценарии с живым игроком ходы человека могут занимать минуты — увеличьте.
const STALL_MS = Number(process.env.STALL_MS || 90_000);
// create: не стартовать с ботами, если не собралось нужное число игроков.
const START_ONLY_FULL = process.env.START_ONLY_FULL === '1';
// Сколько игроков ждать в create перед стартом (остальных добирает бот).
const WAIT_PLAYERS = Number(process.env.WAIT_PLAYERS || 3);
// join: конкретный id игры из лобби (иначе берётся первая открытая).
const JOIN_GAME_ID = process.env.JOIN_GAME_ID || '';
// Куда записать/откуда прочитать id созданной игры (для второго раннера).
const GAME_ID_FILE = process.env.GAME_ID_FILE || path.join(__dirname, '.run', 'current-game.txt');

const NICK = 'player' + Date.now().toString().slice(-7);
const PASS = 'demo1234';

// --- Видимый браузер ------------------------------------------------------
// geckodriver (snap) запускает Firefox внутри своего mount namespace, из-за
// чего Firefox не видит X-сокет и падает с «cannot open display: :0».
// Поэтому в обычном режиме мы сами открываем ВИДИМОЕ окно Firefox (X11 через
// Xwayland) с Marionette и подключаемся к нему geckodriver'ом
// (--connect-existing). Так прогон виден на экране в реальном времени.
// HEADLESS=1 — старое поведение: geckodriver сам запускает Firefox без окна.
const GECKODRIVER = process.env.GECKODRIVER || '/snap/bin/geckodriver';
const MARIONETTE_PORT = Number(process.env.MARIONETTE_PORT || 2828);
const PROFILE_DIR = process.env.FF_PROFILE || `/tmp/opencode/ff-profile-${MODE}-${process.pid}`;
const KEEP_OPEN = process.env.KEEP_OPEN !== '0'; // окно остаётся открытым после прогона
let firefoxProc = null;

function waitForPort(port, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve) => {
    const tryOnce = () => {
      const sock = net.connect({ port, host: '127.0.0.1' });
      sock.once('connect', () => { sock.destroy(); resolve(true); });
      sock.once('error', () => {
        sock.destroy();
        if (Date.now() > deadline) resolve(false);
        else setTimeout(tryOnce, 300);
      });
    };
    tryOnce();
  });
}

function killStaleFirefox() {
  // Убиваем ТОЛЬКО осиротевшие окна: профиль вида ff-profile-<mode>-<pid
  // раннера>. Если процесс-владелец ещё жив — это чужой параллельный прогон,
  // его окно трогать нельзя (иначе один сценарий закрывает браузер другого).
  for (const d of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(d)) continue;
    try {
      const cmd = fs.readFileSync(`/proc/${d}/cmdline`, 'utf8');
      const m = cmd.match(/ff-profile-[a-z]+-(\d+)/);
      if (!m || !cmd.includes('firefox')) continue;
      const owner = Number(m[1]);
      if (owner === process.pid) continue;
      let ownerAlive = false;
      try { process.kill(owner, 0); ownerAlive = true; } catch {}
      if (!ownerAlive) {
        process.kill(Number(d), 'SIGTERM');
        log(`   закрыт осиротевший браузер (pid ${d}, раннер ${owner} уже завершён)`);
      }
    } catch {}
  }
}

async function launchVisibleFirefox() {
  killStaleFirefox();
  await new Promise((r) => setTimeout(r, 800));
  fs.rmSync(PROFILE_DIR, { recursive: true, force: true });
  fs.mkdirSync(PROFILE_DIR, { recursive: true });

  const env = { ...process.env };
  delete env.WAYLAND_DISPLAY;      // рисуем через Xwayland → окно надёжно видно
  env.GDK_BACKEND = 'x11';
  env.MOZ_ENABLE_WAYLAND = '0';

  const out = fs.openSync(path.join(SHOTS, `${MODE}-firefox.log`), 'w');
  firefoxProc = spawn(FIREFOX_BIN, [
    '--marionette',
    '-private-window',
    '--no-remote',
    '--new-instance',
    '-profile', PROFILE_DIR,
    'about:blank',
  ], { detached: true, stdio: ['ignore', out, out], env });
  firefoxProc.unref();
  log(`   окно Firefox запущено (pid ${firefoxProc.pid}, профиль ${PROFILE_DIR})`);

  const ok = await waitForPort(MARIONETTE_PORT, 30000);
  if (!ok) throw new Error('Firefox не открылся/не поднял Marionette — смотрите shots/' + MODE + '-firefox.log');
  return firefoxProc.pid;
}

function stopVisibleFirefox() {
  if (firefoxProc && firefoxProc.pid) {
    try { process.kill(firefoxProc.pid, 'SIGTERM'); } catch {}
  }
}

const logLines = [];
function log(...a) {
  const line = a.join(' ');
  console.log(line);
  logLines.push(line);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let driver;
async function shot(name) {
  try {
    const b64 = await driver.takeScreenshot();
    const file = path.join(SHOTS, `${MODE}-${name}.png`);
    fs.writeFileSync(file, Buffer.from(b64, 'base64'));
    log(`   📸 ${MODE}-${name}.png`);
  } catch (e) {
    log(`   (скриншот ${name} не удался: ${e.message})`);
  }
}

function saveLog() {
  try {
    fs.writeFileSync(path.join(SHOTS, `${MODE}-autoplay.log`), logLines.join('\n') + '\n');
  } catch {}
}

// --------------------------------------------------------------------------
// Скрипт, исполняемый в браузере на каждом шаге. Возвращает объект с описанием
// состояния и выполненного действия. Вся логика опирается только на DOM.
// --------------------------------------------------------------------------
const ACT_FN = `
var CAP = arguments[0];
var REC = arguments[4] || null;
function cardInfo(btn) {
  var t = (btn.textContent || '').replace(/\\s+/g, '');
  var m = t.match(/^(10|[9JQKA])([\u2665\u2666\u2663\u2660])/);
  if (!m) return null;
  var map = { '\u2665': 'hearts', '\u2666': 'diamonds', '\u2663': 'clubs', '\u2660': 'spades' };
  return { rank: m[1], suit: map[m[2]] };
}
function suitOfText(t) {
  return t.indexOf('\u2665') >= 0 ? 'hearts'
       : t.indexOf('\u2666') >= 0 ? 'diamonds'
       : t.indexOf('\u2663') >= 0 ? 'clubs'
       : t.indexOf('\u2660') >= 0 ? 'spades' : null;
}
function bodyText() { return (document.body.innerText || document.body.textContent || '').replace(/\\u00a0/g, ' '); }
function phase() { var m = bodyText().match(/Phase:\\s*([a-z_]+)/); return m ? m[1] : null; }
function roundNo() { var m = bodyText().match(/Round\\s*(\\d+)/); return m ? parseInt(m[1], 10) : null; }
function buttons() { return [].slice.call(document.querySelectorAll('button')); }
function enabled(re) { return buttons().filter(function (b) { return re.test((b.textContent || '').trim()) && !b.disabled; }); }
function one(re) { return enabled(re)[0] || null; }
function click(b) { b.click(); return true; }
function valOf(b) { var m = (b.textContent || '').match(/(\\d+)pt/); return m ? parseInt(m[1], 10) : 0; }

var P = phase();
var R = roundNo();
function out(action, detail) { return { action: action, detail: detail || '', phase: P, round: R, gameOver: P === 'round_finished' }; }

if (P === 'waiting') {
  // В режиме join игру стартует создатель стола — не перехватываем кнопку.
  if (window.__playMode === 'join') { return out('wait', '\u0436\u0434\u0451\u043c \u0441\u0442\u0430\u0440\u0442\u0430 \u043e\u0442 \u0441\u043e\u0437\u0434\u0430\u0442\u0435\u043b\u044f'); }
  var s = one(/^Start Game$/);
  if (s) { click(s); return out('start_game', 'Start Game'); }
  return out('wait', '\u0436\u0434\u0451\u043c \u043f\u043e\u0434\u043a\u043b\u044e\u0447\u0435\u043d\u0438\u044f \u0438\u0433\u0440\u043e\u043a\u043e\u0432');
}

if (P === 'bidding') {
  // «Тёмная ставка»: при score <= -120 движок отклоняет ЛЮБУЮ ставку, но UI
  // всё равно рисует кнопку Bid. Ставка не принимается, ход не передаётся,
  // и мы зациклились бы на одной и той же Bid. После нескольких повторов
  // раннер передаёт forcePass=true — тогда вместо ставки жмём Pass.
  var forcePass = arguments[1] === true;
  // Ставка по стратегии (общая с ботами).
  if (!forcePass && REC && REC.type === 'bid') {
    var want = String(REC.bid);
    var recBtn = buttons().filter(function (b) {
      var t = (b.textContent || '').trim();
      return !b.disabled && (t === want || t === 'Bid ' + want);
    })[0];
    if (recBtn) { click(recBtn); return out('bid', 'Bid ' + want); }
  }
  // Стратегия сказала «пас» — пасуем, а не ставим минимальную ставку до CAP
  // (иначе автопилот берёт заказы, которые не может выполнить, и уходит в минус).
  if (REC && REC.type === 'pass') { forcePass = true; }
  // Запасной путь (состояние из API недоступно): пробуем сделать допустимую ставку в пределах CAP.
  // Подписи кнопок: «Bid 105» (старый UI) или просто «105» (новый).
  var bidBtns = forcePass ? [] : buttons().filter(function (b) {
    var t = (b.textContent || '').trim();
    return !b.disabled && (/^Bid \\d+$/.test(t) || /^\\d+$/.test(t));
  });
  if (bidBtns.length) {
    var amounts = bidBtns.map(function (b) { return parseInt((b.textContent || '').match(/\\d+/)[0], 10); });
    var min = Math.min.apply(null, amounts);
    if (min <= CAP) { click(bidBtns[amounts.indexOf(min)]); return out('bid', 'Bid ' + min); }
  }
  // Важно: Pass нажимаем ВНЕ ветки bidBtns — иначе, когда у игрока нет
  // допустимых ставок (кнопки Bid отсутствуют), ход зависал навсегда.
  var pass = one(/^(Pass|\u041f\u0430\u0441)$/);
  if (pass) { click(pass); return out('pass', 'Pass'); }
  return out('wait', '\u0445\u043e\u0434 \u0431\u043e\u0442\u0430 (\u0442\u043e\u0440\u0433\u0438)');
}

if (P === 'talon_open') {
  var t = one(/^(Take Talon|\u0412\u0437\u044f\u0442\u044c \u043f\u0440\u0438\u043a\u0443\u043f)$/);
  if (t) { click(t); return out('take_talon', 'Take Talon'); }
  return out('wait', '\u0445\u043e\u0434 \u0431\u043e\u0442\u0430 (\u043f\u0440\u0438\u043a\u0443\u043f)');
}

if (P === 'give_cards') {
  // Пересдача пустого прикупа (если кнопка доступна). Не больше 5 раз за раунд.
  var redealBtn = document.querySelector('[data-redeal]');
  var rr = roundNo();
  if (window.__redealRoundKey !== rr) { window.__redealRoundKey = rr; window.__redealCount = 0; }
  if (redealBtn && !redealBtn.disabled && (window.__redealCount || 0) < 5) {
    window.__redealCount = (window.__redealCount || 0) + 1;
    click(redealBtn);
    return out('redeal', '\u041f\u0435\u0440\u0435\u0441\u0434\u0430\u0447\u0430 \u043f\u0443\u0441\u0442\u043e\u0433\u043e \u043f\u0440\u0438\u043a\u0443\u043f\u0430');
  }
  // WRITE_OFF=1 — один раз проверить кнопку «Расписаться» (только если мы заказчик).
  var wo = document.querySelector('[data-writeoff]');
  if (window.__writeOffMode && wo && !window.__didWriteOff && !wo.disabled) {
    window.__didWriteOff = true;
    click(wo);
    return out('write_off', '\u0420\u0430\u0441\u043f\u0438\u0441\u0430\u0442\u044c\u0441\u044f');
  }
  // Новый UI: карта из руки → в зону игрока → подтверждение «Передать карты».
  var zones = [].slice.call(document.querySelectorAll('[data-give-zone]'));
  var filled = zones.filter(function (z) { return z.getAttribute('data-give-filled') === '1'; }).length;
  var giveBtn = buttons().filter(function (b) { return /^(\u041f\u0435\u0440\u0435\u0434\u0430\u0442\u044c|\u041f\u0435\u0440\u0435\u0434\u0430\u0442\u044c \u043a\u0430\u0440\u0442\u044b)/.test((b.textContent || '').trim()); })[0];
  // 1) Обе карты размещены — подтверждаем.
  if (filled >= 2) {
    if (giveBtn && !giveBtn.disabled) { click(giveBtn); return out('give_cards', '\u041f\u0435\u0440\u0435\u0434\u0430\u0442\u044c \u043a\u0430\u0440\u0442\u044b'); }
    return out('wait', 'give_cards: \u0436\u0434\u0451\u043c \u043a\u043d\u043e\u043f\u043a\u0443 \u043f\u043e\u0434\u0442\u0432\u0435\u0440\u0436\u0434\u0435\u043d\u0438\u044f');
  }
  // 2) Есть выбранная карта — кладём в пустую зону.
  var pending = document.querySelector('[data-give-pending="1"]');
  if (pending) {
    var emptyZone = zones.filter(function (z) {
      return z.getAttribute('data-give-filled') !== '1' && !z.disabled;
    })[0];
    if (emptyZone) { click(emptyZone); return out('give_place', '\u043a\u0430\u0440\u0442\u0430 \u0432 \u0437\u043e\u043d\u0443 \u0438\u0433\u0440\u043e\u043a\u0430'); }
    return out('wait', 'give_cards: \u043d\u0435\u0442 \u043f\u0443\u0441\u0442\u043e\u0439 \u0437\u043e\u043d\u044b');
  }
  // 3) Стратегия подсказала, какие карты сносить.
  if (REC && REC.type === 'discard' && REC.cards) {
    for (var ri = 0; ri < REC.cards.length; ri++) {
      var rc = REC.cards[ri];
      var rel = document.querySelector('[data-hand-card="' + rc.rank + rc.suit + '"]');
      if (rel && rel.getAttribute('data-assigned') !== '1' && !rel.disabled) {
        click(rel);
        return out('give_pick', '\u0432\u044b\u0431\u0440\u0430\u043d\u0430 ' + rc.rank + rc.suit);
      }
    }
  }
  // 4) Иначе берём младшую неотданную карту из руки.
  var handCards = [].slice.call(document.querySelectorAll('[data-hand-card]')).filter(function (b) {
    return b.getAttribute('data-assigned') !== '1' && !b.disabled;
  });
  handCards.sort(function (a, b) { return valOf(a) - valOf(b); });
  if (handCards.length) {
    var hc = handCards[0];
    click(hc);
    return out('give_pick', '\u0432\u044b\u0431\u0440\u0430\u043d\u0430 ' + (hc.getAttribute('data-hand-card') || ''));
  }
  return out('wait', 'give_cards: \u0436\u0434\u0451\u043c \u0437\u043e\u043d\u044b \u0438\u0433\u0440\u043e\u043a\u043e\u0432');
}

if (P === 'declare_final_bid') {
  var keep = one(/Keep current bid/);
  if (keep) { click(keep); return out('keep_bid', 'Keep current bid'); }
  // Новый UI: «Заказ N» — select уже выставлен на текущую ставку.
  var dec = one(/^(Declare Final Bid|\u0417\u0430\u043a\u0430\u0437 \\d+)$/);
  if (dec) { click(dec); return out('declare_final', 'Declare Final Bid'); }
  return out('wait', '\u0445\u043e\u0434 \u0431\u043e\u0442\u0430 (\u0444\u0438\u043d\u0430\u043b\u044c\u043d\u0430\u044f \u0441\u0442\u0430\u0432\u043a\u0430)');
}

if (P === 'trick_playing') {
  var hand = buttons().filter(function (b) { return cardInfo(b) && !b.disabled; });
  if (!hand.length) { return out('wait', '\u0445\u043e\u0434 \u0431\u043e\u0442\u0430 (\u0432\u0437\u044f\u0442\u043a\u0430)'); }

  // Марьяж должен обрабатываться ДО рекомендации карты: иначе ветка card
  // перехватывает ход, и объявление брака становится недостижимым.
  if (REC && REC.type === 'marriage' && REC.suit) {
    // В текущем UI кнопки «Declare Marriage» нет: брак объявляется
    // автоматически, когда мы ВЕДЁМ и ходим K или Q этой масти.
    var mCards = hand.filter(function (b) {
      var c = cardInfo(b);
      return c && c.suit === REC.suit && (c.rank === 'K' || c.rank === 'Q');
    });
    mCards.sort(function (a, b) {
      return (cardInfo(a).rank === 'K' ? 0 : 1) - (cardInfo(b).rank === 'K' ? 0 : 1);
    });
    if (mCards.length) {
      var mc = cardInfo(mCards[0]);
      click(mCards[0]);
      return out('declare_marriage', mc.rank + ' ' + REC.suit);
    }
  }

  // Карта по стратегии (общая с ботами).
  if (REC && REC.type === 'card' && REC.card) {
    var key = REC.card.rank + REC.card.suit;
    var recCard = document.querySelector('[data-hand-card="' + key + '"]');
    if (recCard && !recCard.disabled) {
      click(recCard);
      return out('play', '\u0445\u043e\u0434 ' + REC.card.rank + ' ' + REC.card.suit);
    }
  }

  var trick = [];
  var ctH3 = [].slice.call(document.querySelectorAll('h3')).filter(function (h) { return /Current Trick/.test(h.textContent || ''); })[0];
  if (ctH3) {
    var row = ctH3.parentElement.querySelector(':scope > div') || ctH3.parentElement.children[1];
    if (row) {
      [].slice.call(row.children).forEach(function (el) {
        var tt = (el.textContent || '').replace(/\\s+/g, '');
        var mm = tt.match(/^(10|[9JQKA])([\u2665\u2666\u2663\u2660])/);
        if (mm) {
          var map2 = { '\u2665': 'hearts', '\u2666': 'diamonds', '\u2663': 'clubs', '\u2660': 'spades' };
          trick.push({ rank: mm[1], suit: map2[mm[2]] });
        }
      });
    }
  }
  var tm = bodyText().match(/Trump:\\s*[\u2665\u2666\u2663\u2660]?\\s*(hearts|diamonds|clubs|spades)/);
  var trump = tm ? tm[1] : null;

  // --- Марьяж (объявление козыря) ---
  // Брак объявляется только когда мы ВЕДЁМ взятку (trick пуст). После
  // объявления нужно пойти K или Q этой масти, иначе бонус не начислится.
  var declaredThisRound = arguments[2] || [];
  var pendingMarriage = arguments[3] || null;
  if (arguments[3] == null) { pendingMarriage = null; }

  if (trick.length === 0 && pendingMarriage) {
    var kq = hand.filter(function (b) { var c = cardInfo(b); return c.suit === pendingMarriage && (c.rank === 'K' || c.rank === 'Q'); });
    if (kq.length) {
      var ck = cardInfo(kq[0]);
      click(kq[0]);
      return out('play', '\u0445\u043e\u0434 ' + ck.rank + ' ' + ck.suit + ' (\u0431\u043e\u043d\u0443\u0441 \u043c\u0430\u0440\u044c\u044f\u0436\u0430)');
    }
  }

  if (trick.length === 0) {
    var suitOf = function (t) {
      return t.indexOf('\u2665') >= 0 ? 'hearts'
           : t.indexOf('\u2666') >= 0 ? 'diamonds'
           : t.indexOf('\u2663') >= 0 ? 'clubs'
           : t.indexOf('\u2660') >= 0 ? 'spades' : null;
    };
    // Козырь объявляем только НЕ на первой взятке раунда: суммарно по табло
    // (Tricks: N у каждого игрока) должно быть разыграно ≥ 1 взятки.
    var tricksDone = 0, tricksM, tricksRe = /Tricks:\\s*(\\d+)/g, bt = bodyText();
    while ((tricksM = tricksRe.exec(bt)) !== null) { tricksDone += parseInt(tricksM[1], 10); }

    var declBtns = (tricksDone >= 1) ? buttons().filter(function (b) {
      return !b.disabled && /^Declare\\b/.test((b.textContent || '').trim()) && /Marriage/.test(b.textContent || '');
    }).filter(function (b) {
      var s = suitOf(b.textContent || '');
      return s && declaredThisRound.indexOf(s) === -1;
    }) : [];
    // Сначала объявляем марьяж масти текущего козыря (только плюс), затем — самый дорогой.
    var order = { hearts: 0, diamonds: 1, clubs: 2, spades: 3 };
    declBtns.sort(function (a, b) {
      var sa = suitOf(a.textContent || ''), sb = suitOf(b.textContent || '');
      if ((sa === trump) !== (sb === trump)) return sa === trump ? -1 : 1;
      return order[sa] - order[sb];
    });
    if (declBtns.length) {
      var dsuit = suitOf(declBtns[0].textContent || '');
      click(declBtns[0]);
      return out('declare_marriage', dsuit);
    }
  }

  var pool;
  if (trick.length === 0) {
    pool = hand.slice();
    // Если ведём взятку и в руке есть K+Q козыря (в т.ч. только что
    // объявленного автомарьяжа) — играем K/Q, чтобы забрать бонус брака.
    if (trump) {
      var bonusCards = hand.filter(function (b) {
        var c = cardInfo(b); return c.suit === trump && (c.rank === 'K' || c.rank === 'Q');
      });
      bonusCards.sort(function (a, b) {
        var ra = cardInfo(a).rank, rb = cardInfo(b).rank;
        return (ra === 'K' ? 0 : 1) - (rb === 'K' ? 0 : 1);
      });
      if (bonusCards.length) {
        var bc = cardInfo(bonusCards[0]);
        click(bonusCards[0]);
        return out('play', '\u0445\u043e\u0434 ' + bc.rank + ' ' + bc.suit + ' (\u0431\u043e\u043d\u0443\u0441 \u043c\u0430\u0440\u044c\u044f\u0436\u0430)');
      }
    }
  } else {
    var lead = trick[0].suit;
    pool = hand.filter(function (b) { var c = cardInfo(b); return c.suit === lead; });
    if (!pool.length && trump) { pool = hand.filter(function (b) { var c = cardInfo(b); return c.suit === trump; }); }
    if (!pool.length) { pool = hand.slice(); }
  }
  pool.sort(function (a, b) { return valOf(a) - valOf(b); });
  var chosen = cardInfo(pool[0]);
  click(pool[0]);
  return out('play', '\u0445\u043e\u0434 ' + chosen.rank + ' ' + chosen.suit + ' (\u0432\u0437\u044f\u0442\u043a\u0430 ' + trick.length + '/3)');
}

if (P === 'scoring') { return out('wait', '\u043f\u043e\u0434\u0441\u0447\u0451\u0442 \u043e\u0447\u043a\u043e\u0432'); }
if (P === 'round_finished') { return out('gameover', '\u0438\u0433\u0440\u0430 \u043e\u043a\u043e\u043d\u0447\u0435\u043d\u0430'); }
return out('wait', '\u0444\u0430\u0437\u0430 ' + P);
`;


// --------------------------------------------------------------------------
// Стратегия автопилота: состояние берём из API, решение — общий модуль движка.
// --------------------------------------------------------------------------
async function fetchGameState() {
  try {
    const id = await currentGameId();
    if (!id) return null;
    return await driver.executeScript(
      `return fetch('/api/games/' + arguments[0], { headers: { Authorization: 'Bearer ' + localStorage.getItem('token') } })
         .then(function (r) { return r.json(); })
         .catch(function () { return null; });`,
      id
    );
  } catch {
    return null;
  }
}

function computeRecommendation(state) {
  if (!state || !state.players) return null;
  const me = state.players.find((p) => p.nickname === NICK);
  if (!me) return null;
  const current = state.players[state.currentPlayerIndex];
  if (!current || current.id !== me.id) return null;

  let rec = null;
  switch (state.phase) {
    case 'bidding': {
      const bid = chooseBid(state, me);
      rec = bid === null ? { type: 'pass' } : { type: 'bid', bid };
      break;
    }
    case 'give_cards':
      rec = { type: 'discard', cards: chooseDiscard(me.hand, state.trumpSuit, 2) };
      break;
    case 'declare_final_bid':
      rec = { type: 'final_bid', bid: chooseFinalBid(state, me) };
      break;
    case 'trick_playing': {
      const suit = chooseMarriage(state, me);
      rec = suit ? { type: 'marriage', suit } : null;
      if (!rec) {
        const card = chooseCard(state, me);
        rec = card ? { type: 'card', card } : null;
      }
      break;
    }
    default:
      break;
  }
  if (process.env.DEBUG_REC) {
    fs.appendFileSync('/tmp/opencode/rec-debug.log', JSON.stringify({
      round: state.roundNumber, phase: state.phase, score: me.score, rec,
    }) + '\n');
  }
  return rec;
}

// --------------------------------------------------------------------------
// Вспомогательные шаги
// --------------------------------------------------------------------------
async function apiGames() {
  try {
    return await driver.executeScript(
      `return fetch('/api/games', { headers: { Authorization: 'Bearer ' + localStorage.getItem('token') } })
         .then(function (r) { return r.json(); }).catch(function () { return []; });`
    );
  } catch {
    return [];
  }
}

async function currentGameId() {
  const url = await driver.getCurrentUrl();
  const m = url.match(/\/game\/([^/?#]+)/);
  return m ? m[1] : null;
}

async function registerAndLogin() {
  log(`1) Регистрация игрока ${NICK} ...`);
  await driver.get(`${BASE}/register`);
  await driver.wait(until.elementLocated(By.css('form')), 20000);
  const regInputs = await driver.findElements(By.css('form input'));
  // порядок полей: nickname, email, password, confirm
  await regInputs[0].sendKeys(NICK);
  await regInputs[1].sendKeys(`${NICK}@example.com`); // email обязателен на бэкенде
  await regInputs[2].sendKeys(PASS);
  await regInputs[3].sendKeys(PASS);
  await shot('01-register');
  await driver.findElement(By.css('form button[type=submit]')).click();
  await driver.wait(until.urlContains('/login'), 20000);

  log('2) Вход ...');
  const loginInputs = await driver.findElements(By.css('form input'));
  await loginInputs[0].sendKeys(NICK);
  await loginInputs[1].sendKeys(PASS);
  await driver.findElement(By.css('form button[type=submit]')).click();
  await driver.wait(until.urlIs(`${BASE}/`), 20000);
  await driver.wait(until.elementLocated(By.xpath("//*[contains(text(),'Game Lobby')]")), 20000);
  await shot('02-lobby');
}

async function createGame() {
  log('3) Создание стола ...');

  // GAME_RULES_JSON — создать стол сразу с заданными правилами (через API).
  if (process.env.GAME_RULES_JSON) {
    const rules = JSON.parse(process.env.GAME_RULES_JSON);
    log('   правила: ' + JSON.stringify(rules));
    const id = await driver.executeScript(`
      return fetch('/api/games/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + localStorage.getItem('token') },
        body: JSON.stringify({ rules: arguments[0] })
      }).then(function (r) { return r.json(); }).then(function (g) { return g.id; });
    `, rules);
    await driver.get(`${BASE}/game/${id}`);
    await driver.wait(until.elementLocated(By.xpath("//*[contains(text(),'Phase:')]")), 20000);
    await sleep(800);
    await shot('04-table-waiting');
    try {
      fs.mkdirSync(path.dirname(GAME_ID_FILE), { recursive: true });
      fs.writeFileSync(GAME_ID_FILE, `${id}\n`);
      log(`   id стола: ${id} (записан в ${GAME_ID_FILE})`);
    } catch (e) {
      log(`   (не удалось записать id стола: ${e.message})`);
    }
    return id;
  }

  await driver.findElement(By.xpath("//button[contains(., 'Create Game')]")).click();
  await driver.wait(until.elementLocated(By.xpath("//*[contains(text(),'Create New Game')]")), 10000);
  await shot('03-create-modal');
  // Кнопку «Create» жмём через JS: модалка перекрывает кнопку в шапке.
  await driver.executeScript(`
    const btns = [...document.querySelectorAll('button')].filter(b => b.textContent.trim() === 'Create');
    if (btns.length) btns[btns.length - 1].click();
  `);
  await driver.wait(until.urlContains('/game/'), 20000);
  await driver.wait(until.elementLocated(By.xpath("//*[contains(text(),'Phase:')]")), 20000);
  await sleep(800);
  await shot('04-table-waiting');
  const id = await currentGameId();
  // Делаем id доступным второму раннеру (виртуальный игрок должен зайти
  // именно в этот стол, а не в случайную открытую игру).
  try {
    fs.mkdirSync(path.dirname(GAME_ID_FILE), { recursive: true });
    fs.writeFileSync(GAME_ID_FILE, `${id}\n`);
    log(`   id стола: ${id} (записан в ${GAME_ID_FILE})`);
  } catch (e) {
    log(`   (не удалось записать id стола: ${e.message})`);
  }
  return id;
}
async function waitForPlayers(minPlayers, timeoutSec) {
  const gameId = await currentGameId();
  const deadline = Date.now() + timeoutSec * 1000;
  let last = -1;
  while (Date.now() < deadline) {
    const games = await apiGames();
    const g = (games || []).find((x) => x.id === gameId);
    const n = g ? g.players.length : 0;
    if (n !== last) { log(`   игроков за столом: ${n} (ждём ${minPlayers})`); last = n; }
    if (n >= minPlayers) return n;
    await sleep(3000);
  }
  return null;
}

async function joinExistingGame() {
  if (JOIN_GAME_ID) {
    log(`3) Присоединяемся к указанной игре ${JOIN_GAME_ID} ...`);
    await driver.get(`${BASE}/game/${JOIN_GAME_ID}`);
    await driver.wait(until.elementLocated(By.xpath("//*[contains(text(),'Phase:')]")), 20000);
    await sleep(800);
    await shot('04-table-waiting');
    return JOIN_GAME_ID;
  }
  log('3) Поиск существующей игры в лобби ...');
  const deadline = Date.now() + WAIT_SECONDS * 1000;
  while (Date.now() < deadline) {
    const games = await apiGames();
    const g = (games || []).find((x) => x.status === 'waiting' && x.players.length < 3);
    if (g) {
      log(`   найдена игра ${g.id} (игроков: ${g.players.length}), присоединяемся ...`);
      // Обновляем лобби и жмём кнопку Join у нужного стола.
      await driver.get(`${BASE}/`);
      await driver.wait(until.elementLocated(By.xpath("//*[contains(text(),'Game Lobby')]")), 20000);
      const prefix = g.id.slice(0, 8);
      const clicked = await driver.executeScript(`
        const rows = [...document.querySelectorAll('div')].filter(d => (d.textContent||'').includes('Game ' + arguments[0]));
        for (const row of rows) {
          const btn = [...row.querySelectorAll('button')].find(b => b.textContent.trim() === 'Join');
          if (btn) { btn.click(); return true; }
        }
        return false;
      `, prefix);
      if (!clicked) {
        // Резервный путь: переходим прямо на стол (Join делает то же самое).
        await driver.get(`${BASE}/game/${g.id}`);
      }
      await driver.wait(until.urlContains('/game/'), 20000);
      await driver.wait(until.elementLocated(By.xpath("//*[contains(text(),'Phase:')]")), 20000);
      await sleep(800);
      await shot('04-table-waiting');
      return g.id;
    }
    await sleep(3000);
  }
  throw new Error(
    `Не нашлось открытой игры для присоединения за ${WAIT_SECONDS} c. ` +
    `Создайте стол в другом браузере/скрипте (или запустите режим create) и повторите.`
  );
}

// --------------------------------------------------------------------------
// Основной цикл партии: играем до победы одного из игроков.
// --------------------------------------------------------------------------
async function autoplay() {
  log(`4) Играем партию (лимит ${Math.round(AUTOPLAY_TIMEOUT_MS / 1000)} c, ставка игрока ≤ ${BID_CAP}${MAX_ROUNDS > 0 ? `, раундов ≤ ${MAX_ROUNDS}` : ''}) ...`);
  const deadline = Date.now() + AUTOPLAY_TIMEOUT_MS;
  const seenPhases = new Set();
  let lastPhase = null;
  let lastRound = null;
  let lastAction = null;
  let lastProgress = Date.now();
  let lastStateSig = null;
  let stateRepeat = 0;
  let actions = 0;
  let lastBidDetail = null;
  let bidRepeat = 0;
  let forcePass = false;
  let declaredSuits = [];   // марьяжи, объявленные в текущем раунде
  let pendingMarriage = null; // масть марьяжа, чей K/Q надо разыграть для бонуса

  while (Date.now() < deadline) {
    let res;
    let stateForAction = null;
    try {
      stateForAction = await fetchGameState();
      const rec = computeRecommendation(stateForAction);
      res = await driver.executeScript(ACT_FN, BID_CAP, forcePass, declaredSuits, pendingMarriage, rec);
    } catch (e) {
      res = { action: 'error', detail: e.message, phase: lastPhase, gameOver: false };
    }
    const resPhase = res.phase || lastPhase;
    const resRound = res.round;

    // Ловим «цикл торгов»: одна и та же ставка повторяется, состояние не
    // меняется (движок отклонил ставку, напр. при score <= -120). После 3
    // повторов заставляем нажать Pass, чтобы ход всё-таки ушёл дальше.
    if (res.action === 'bid') {
      if (res.detail === lastBidDetail) {
        bidRepeat++;
      } else {
        lastBidDetail = res.detail;
        bidRepeat = 1;
      }
      if (bidRepeat >= 3 && !forcePass) {
        forcePass = true;
        log(`   ⚠️ ставка «${res.detail}» повторяется ${bidRepeat}×— движок её не принимает, перехожу на Pass.`);
      }
    } else {
      lastBidDetail = null;
      bidRepeat = 0;
      if (res.action !== 'wait' && res.action !== 'error') forcePass = false;
    }

    if (res.action && res.action !== 'wait' && res.action !== 'error') {
      actions++;
      lastProgress = Date.now();
      log(`   [раунд ${resRound ?? '?'}] ${resPhase}: ${res.action} — ${res.detail}`);
      // SHOT_BIDDING=1 — снять кадр после каждой реплики в торгах 1-го раунда,
      // чтобы проверить, что меняется только зона сказавшего игрока.
      if (process.env.SHOT_BIDDING === '1' && resPhase === 'bidding' && resRound === 1) {
        await shot(`bidding-${String(actions).padStart(2, '0')}-${res.action}`);
      }
      // DEBUG_SEATS=1 — проверить, что следующие по порядку хода соседи стоят
      // слева (по часовой стрелке), и что карты распределены по зонам.
      if (process.env.DEBUG_SEATS === '1' && (resPhase === 'bidding' || resPhase === 'give_cards')) {
        try {
          const info = await driver.executeScript(`
            var zones = [].slice.call(document.querySelectorAll('[data-bid-zone]')).map(function (z) {
              return {
                who: ((z.querySelector('[data-bid-name]') || {}).textContent || '').trim(),
                pos: z.className.indexOf('bottom-0') >= 0 ? 'me' : (z.className.indexOf('right-0') >= 0 ? 'right' : 'left'),
                active: /думает/.test(z.textContent || ''),
              };
            });
            var give = [].slice.call(document.querySelectorAll('[data-give-zone]')).map(function (z) {
              return z.getAttribute('data-give-filled') === '1';
            });
            return { zones: zones, give: give };
          `);
          log('       места: ' + JSON.stringify(info.zones));
          if (info.give.length) log('       зоны передачи заполнены: ' + JSON.stringify(info.give));
        } catch (e) {
          log('       (dump мест не удался: ' + e.message + ')');
        }
      }
      if (process.env.DEBUG_BIDDING === '1' && resPhase === 'bidding') {
        try {
          const zones = await driver.executeScript(`
            return [].slice.call(document.querySelectorAll('[data-bid-zone]')).map(function (z) {
              return (z.getAttribute('data-bid-state') || '?') + ' | ' +
                ((z.querySelector('[data-bid-name]') || {}).textContent || '').trim() + ' | ' +
                ((z.querySelector('[data-bid-value]') || {}).textContent || '').trim().replace(/\\s+/g, ' ');
            });
          `);
          log('       зоны: ' + zones.join('  ||  '));
        } catch (e) {
          log('       (dump зон не удался: ' + e.message + ')');
        }
      }
      // DEBUG_LAYOUT=1 — проверить, что крупные карты не вылезают из панели.
      if (process.env.DEBUG_LAYOUT === '1' && resPhase === 'trick_playing') {
        try {
          const dims = await driver.executeScript(`
            var cards = [].slice.call(document.querySelectorAll('[data-hand-card]'));
            var box = cards.length ? cards[0].parentElement : null;
            var ml = cards.length > 1 ? getComputedStyle(cards[1]).marginLeft : null;
            var content = null, boxRect = null;
            if (cards.length && box) {
              var first = cards[0].getBoundingClientRect();
              var last = cards[cards.length - 1].getBoundingClientRect();
              boxRect = box.getBoundingClientRect();
              content = Math.round(last.right - first.left);
            }
            var panel = document.querySelector('section.absolute');
            var rows = [].slice.call(document.querySelectorAll('table tr')).map(function (tr) {
              return [].slice.call(tr.querySelectorAll('th,td')).map(function (c) { return (c.textContent || '').trim(); }).join('|');
            });
            return {
              n: cards.length,
              ml: ml,
              content: content,
              boxW: boxRect ? Math.round(boxRect.width) : null,
              overflow: content != null && boxRect ? content > boxRect.width + 1 : null,
              hand: box ? { scrollW: box.scrollWidth, clientW: box.clientWidth } : null,
              panel: panel ? { scrollH: panel.scrollHeight, clientH: panel.clientHeight } : null,
              card: cards.length ? { w: cards[0].offsetWidth, h: cards[0].offsetHeight } : null,
              history: rows,
            };
          `);
          log('       раскладка: ' + JSON.stringify(dims));
        } catch (e) {
          log('       (dump раскладки не удался: ' + e.message + ')');
        }
      }
    }
    if (res.action === 'declare_marriage') {
      if (declaredSuits.indexOf(res.detail) === -1) declaredSuits.push(res.detail);
      pendingMarriage = res.detail;
    } else if (res.action === 'play' && pendingMarriage && res.detail.includes('бонус марьяжа')) {
      pendingMarriage = null;
    }

    if (resPhase && resPhase !== lastPhase) {
      lastPhase = resPhase;
      if (!seenPhases.has(resPhase)) {
        seenPhases.add(resPhase);
        await shot(`phase-${resPhase}`);
      }
    }
    if (resRound != null && resRound !== lastRound) {
      lastRound = resRound;
      declaredSuits = [];
      pendingMarriage = null;
      await shot(`round-${String(resRound).padStart(2, '0')}`);
    }

    if (res.gameOver || resPhase === 'round_finished') {
      await shot('99-gameover');
      log(`🏁 Партия завершена за ${actions} действий.`);
      return true;
    }

    if (MAX_ROUNDS > 0 && resRound != null && resRound > MAX_ROUNDS) {
      await shot('99-round-limit');
      log(`🏁 Достигнут лимит ${MAX_ROUNDS} раундов (идёт раунд ${resRound}). Останавливаюсь.`);
      return true;
    }

    lastAction = res.action;

    // «Прогресс» — это изменение состояния игры, а не клик по кнопке.
    // Раньше клик по мёртвому столу (бэкенд упал) считался прогрессом,
    // и автопилот бесконечно повторял один и тот же ход.
    const stateSig = stateForAction
      ? [
          stateForAction.roundNumber,
          stateForAction.phase,
          stateForAction.bid,
          stateForAction.currentPlayerIndex,
          stateForAction.currentTrick?.length,
          stateForAction.tricks?.length,
          stateForAction.players?.map((p) => p.score).join(','),
        ].join('|')
      : null;
    if (stateSig && stateSig === lastStateSig) {
      stateRepeat++;
    } else {
      lastStateSig = stateSig;
      stateRepeat = 0;
      lastProgress = Date.now();
    }
    if (stateRepeat >= 12) {
      await shot('99-stuck');
      log(`⚠️ Состояние игры не меняется ${stateRepeat} шагов (фаза ${resPhase}) — бэкенд или соединение недоступны. Останавливаюсь.`);
      return false;
    }

    if (resPhase !== 'waiting' && Date.now() - lastProgress > STALL_MS) {
      await shot('99-stuck');
      log(`⚠️ Нет прогресса ${Math.round(STALL_MS / 1000)} c (фаза ${resPhase}) — останавливаюсь.`);
      return false;
    }

    await sleep(res.action === 'wait' || res.action === 'error' ? 900 : 500);
  }

  await shot('99-timeout');
  log('⚠️ Достигнут лимит времени на партию.');
  return false;
}

// --------------------------------------------------------------------------
async function main() {
  if (!['bots', 'join', 'create'].includes(MODE)) {
    throw new Error(`Неизвестный режим «${MODE}». Доступно: bots (по умолчанию), join, create.`);
  }

  let options = new firefox.Options();
  options.setPreference('browser.privatebrowsing.autostart', true);
  options.setPreference('browser.privatebrowsing.dontPrompt', true);

  if (process.env.HEADLESS === '1') {
    // Без окна: geckodriver сам запускает Firefox.
    options.setBinary(FIREFOX_BIN);
    options.addArguments('-private-window');
    options.addArguments('-headless');
    driver = await new Builder().forBrowser('firefox').setFirefoxOptions(options).build();
  } else {
    // Видимое окно: запускаем Firefox сами и подключаемся к нему.
    await launchVisibleFirefox();
    const svc = new firefox.ServiceBuilder(GECKODRIVER)
      .addArguments('--connect-existing', '--marionette-port', String(MARIONETTE_PORT));
    driver = await new Builder()
      .forBrowser('firefox')
      .setFirefoxOptions(options)
      .setFirefoxService(svc)
      .build();
  }
  await driver.manage().window().setRect({ width: 1500, height: 1050 });
  // Режим доступен внутри браузерного скрипта (ACT_FN).

  log(`▶ Режим: ${MODE}`);
  await registerAndLogin();

  if (MODE === 'bots') {
    await createGame();
  } else if (MODE === 'create') {
    await createGame();
    // DEBUG_RULES=1 — проверить вкладку «Настройки партии» до старта.
    if (process.env.DEBUG_RULES === '1') {
      try {
        const info = await driver.executeScript(`
          var d = [].slice.call(document.querySelectorAll('details')).filter(function (x) {
            return /Настройки партии/.test(x.textContent || '');
          })[0];
          if (!d) return { found: false };
          var inputs = d.querySelectorAll('input,select');
          var enabled = [].slice.call(inputs).filter(function (i) { return !i.disabled; }).length;
          return {
            found: true,
            summary: (d.querySelector('summary') || {}).innerText || '',
            inputs: inputs.length,
            enabled: enabled,
            presets: d.querySelectorAll('button').length,
          };
        `);
        log('   вкладка настроек: ' + JSON.stringify(info));
        // Открываем вкладку и снимаем кадр для проверки вида.
        await driver.executeScript(`
          var d = [].slice.call(document.querySelectorAll('details')).filter(function (x) {
            return /Настройки партии/.test(x.textContent || '');
          })[0];
          if (d) { d.open = true; d.scrollIntoView(); }
        `);
        await sleep(500);
        await shot('rules-panel');
      } catch (e) {
        log('   (dump настроек не удался: ' + e.message + ')');
      }
    }
    log(`   ждём игроков за столом: ${WAIT_PLAYERS} (до ${WAIT_SECONDS} c) ...`);
    const got = await waitForPlayers(WAIT_PLAYERS, WAIT_SECONDS);
    if (got == null) {
      if (START_ONLY_FULL) {
        throw new Error(
          `За ${WAIT_SECONDS} c за стол не село игроков: ${WAIT_PLAYERS} — не стартую (START_ONLY_FULL=1).`
        );
      }
      log(`   за ${WAIT_SECONDS} c другие игроки не подключились — стартуем с ботами.`);
    } else {
      log(`   за столом ${got} игрока — стартую (недостающих доберут боты).`);
    }
  } else if (MODE === 'join') {
    await joinExistingGame();
  }

  // Флаги режима ставим после перехода на стол: навигация очищает window.
  try {
    await driver.executeScript(`window.__playMode = arguments[0];`, MODE);
    await driver.executeScript(`window.__writeOffMode = arguments[0];`, process.env.WRITE_OFF === '1');
    // Брак объявляется frontend'ом автоматически при ходе K/Q — режим
    // «вручную» оставляет кнопки-масти и ломает автопилот.
    await driver.executeScript(`localStorage.setItem('marriageMode','auto');`);
  } catch {}

  await autoplay();

  // Финальный снимок состояния и итогов.
  try {
    const body = await driver.findElement(By.css('body')).getText();
    log('\n=== Итоговое состояние стола ===\n' + body.slice(0, 1600));
  } catch {}

  log('\n✅ Прогон завершён. Скриншоты и лог: ' + SHOTS);
}

main()
  .catch((e) => {
    console.error('❌ Ошибка:', e.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    saveLog();
    if (driver) { try { await driver.quit(); } catch {} }
    if (process.env.HEADLESS !== '1' && !KEEP_OPEN) stopVisibleFirefox();
  });
