const body = document.body;

const SUIT = { hearts: "♥", diamonds: "♦", clubs: "♣", spades: "♠" };

const PLAYERS = {
  alice: { name: "Bot Alice", short: "BA", cls: "avatar-a", you: false },
  bob: { name: "Bot Bob", short: "BB", cls: "avatar-b", you: false },
  me: { name: "player2320354", short: "ВЫ", cls: "avatar-me", you: true },
};

const SCORES = {
  bidding: { alice: 775, bob: 880, me: -225 },
  trick: { alice: 775, bob: 880, me: -225 },
  final: { alice: 775, bob: 1000, me: -165 },
};

const TRICKS = {
  bidding: { alice: 4, bob: 5, me: 1 },
  trick: { alice: 4, bob: 5, me: 1 },
  final: { alice: 4, bob: 5, me: 3 },
};

const HISTORY = [
  { round: 25, alice: 775, bob: 880, me: -225 },
  { round: 24, alice: 760, bob: 880, me: -125 },
  { round: 23, alice: 880, bob: 845, me: -155 },
  { round: 22, alice: 845, bob: 800, me: -205 },
  { round: 21, alice: 785, bob: 760, me: -105 },
  { round: 20, alice: 710, bob: 880, me: -130 },
  { round: 19, alice: 810, bob: 880, me: -165 },
  { round: 18, alice: 785, bob: 760, me: -185 },
  { round: 17, alice: 760, bob: 880, me: -205 },
  { round: 16, alice: 880, bob: 780, me: -205 },
  { round: 15, alice: 820, bob: 720, me: -140 },
];

const TRICK_CARDS = {
  alice: { rank: "10", suit: "hearts" },
  me: { rank: "Q", suit: "spades" },
  bob: { rank: "A", suit: "diamonds", winning: true },
};

const HAND = [
  { rank: "9", suit: "hearts", points: 0 },
  { rank: "J", suit: "hearts", points: 2 },
  { rank: "Q", suit: "hearts", points: 3 },
  { rank: "J", suit: "diamonds", points: 2 },
  { rank: "A", suit: "diamonds", points: 11 },
  { rank: "K", suit: "clubs", points: 4 },
  { rank: "Q", suit: "spades", points: 3 },
];

const RULES = [
  ["Победа", "1000 / 1005"],
  ["Золотой кон", "первые 3 раздачи ×2"],
  ["Бочка", "880 · 3 попытки"],
  ["Пересдачи", "4 девятки, < 14 очков"],
  ["Тузовый марьяж", "выключен"],
  ["Предел торгов", "120 + марьяжи"],
  ["Болты", "3 нулевых розыгрыша → −120"],
];

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

let view = "bidding";
let toastTimer = null;
let handOrder = HAND.map((_, i) => i);

function cardHTML(rank, suit, extraClass = "") {
  const sym = SUIT[suit];
  return `<div class="card play-card ${suit} ${extraClass}">
    <span class="corner"><b>${rank}</b><i>${sym}</i></span>
    <span class="big-suit">${sym}</span>
    <span class="corner bottom"><b>${rank}</b><i>${sym}</i></span>
  </div>`;
}

/* ---------- персональные зоны карт ---------- */

function renderZones() {
  $$(".play-slot").forEach((slot) => {
    const key = slot.dataset.player;
    const cardBox = slot.querySelector("[data-slot]");
    const tag = slot.querySelector("[data-tag]");
    const card = view === "bidding" ? null : TRICK_CARDS[key];

    slot.classList.toggle("is-winning", Boolean(card && card.winning));
    slot.classList.toggle("is-you", Boolean(PLAYERS[key] && PLAYERS[key].you));

    if (card) {
      cardBox.classList.add("has-card");
      cardBox.innerHTML = cardHTML(card.rank, card.suit);
      tag.textContent = card.winning ? "забирает" : "";
    } else {
      cardBox.classList.remove("has-card");
      cardBox.textContent = view === "bidding" ? "ждёт карту" : "—";
      tag.textContent = view === "bidding" ? "зона хода" : "";
    }
  });
}

/* ---------- счёт партии ---------- */

function standingsHTML() {
  const scores = SCORES[view];
  const tricks = TRICKS[view];
  const topScore = Math.max(...Object.values(scores));

  return Object.entries(PLAYERS)
    .map(([key, p]) => {
      const score = scores[key];
      const pct = Math.max(0, Math.min(100, (score / 1000) * 100));
      const cls = [
        "standing",
        score === topScore ? "is-leader" : "",
        score < 0 ? "is-negative" : "",
        p.you ? "is-you" : "",
      ]
        .filter(Boolean)
        .join(" ");

      return `<div class="${cls}">
      <div class="stand-avatar ${p.cls}">${p.short}</div>
      <div class="stand-body">
        <div class="stand-top">
          <span class="stand-name">${p.name}</span>
          <span class="stand-score">${score}</span>
        </div>
        <div class="stand-bar"><i style="width:${pct}%"></i></div>
      </div>
      <span class="stand-tricks" title="взятки">${tricks[key]}</span>
    </div>`;
    })
    .join("");
}

function roundsHTML() {
  const rows = [];
  const scores = SCORES[view];

  if (view === "final") {
    rows.push({ round: 26, ...scores, final: true });
  } else {
    rows.push({ round: 26, ...scores, current: true });
  }

  for (const h of HISTORY) {
    rows.push({ round: h.round, alice: h.alice, bob: h.bob, me: h.me });
  }

  const trs = rows
    .map((r) => {
      const cls = r.final ? "is-final" : r.current ? "is-current" : "";
      const label = r.final ? "#26 · финал" : r.current ? "#26 · идёт" : `#${r.round}`;
      return `<tr class="${cls}">
        <td>${label}</td>
        <td>${r.alice}</td>
        <td>${r.bob}</td>
        <td>${r.me}</td>
      </tr>`;
    })
    .join("");

  return `<table class="rounds-table">
    <thead><tr><th>#</th><th>Alice</th><th>Bob</th><th>Вы</th></tr></thead>
    <tbody>${trs}</tbody>
  </table>`;
}

function renderStandings() {
  $("#standings").innerHTML = standingsHTML();
}

function renderRounds() {
  $("#roundsScroll").innerHTML = roundsHTML();
}

/* ---------- зоны торга и руки ---------- */

function renderHand() {
  const legalSuit = view === "trick" ? "hearts" : null;
  const disabled = view === "final";

  $("#hand").innerHTML = handOrder
    .map((idx) => {
      const c = HAND[idx];
      const legal = !disabled && (!legalSuit || c.suit === legalSuit);
      const cls = [
        "hand-card",
        "card",
        c.suit,
        legal ? "is-legal" : "is-illegal",
      ].join(" ");
      return `<button class="${cls}" data-index="${idx}" data-suit="${c.suit}" data-rank="${c.rank}" data-points="${c.points}">
        <span class="corner"><b>${c.rank}</b><i>${SUIT[c.suit]}</i></span>
        <span class="big-suit">${SUIT[c.suit]}</span>
        <span class="corner bottom"><b>${c.rank}</b><i>${SUIT[c.suit]}</i></span>
      </button>`;
    })
    .join("");
}

function renderHud() {
  $("#phaseLabel").textContent = view === "final" ? "Финал" : view === "trick" ? "Розыгрыш" : "Торги";
  $("#bidValue").textContent = "120";
  $("#bidOwner").textContent = "Bot Bob";

  const state = $("#handState");
  state.textContent =
    view === "final"
      ? "партия завершена"
      : view === "trick"
        ? "можно ходить: 3 карты"
        : "торги: ваш ход";

  $("#turnText").textContent =
    view === "trick" ? "Взятка 3/8 · ваш ход" : "Ваш ход · выберите карту";
}

function setView(next) {
  view = next;
  body.dataset.view = next;

  $$(".proto-btn").forEach((b) => b.classList.toggle("is-active", b.dataset.view === next));

  const final = next === "final";
  $("#finalOverlay").setAttribute("aria-hidden", String(!final));

  $("#seatBob").classList.toggle("is-active", next === "bidding");
  $("#selfSeat").classList.toggle("is-active", next !== "final");

  const scores = SCORES[next];
  $("#aliceScore").textContent = scores.alice;
  $("#bobScore").textContent = scores.bob;
  $("#myScore").textContent = scores.me < 0 ? "−" + Math.abs(scores.me) : String(scores.me);

  renderHud();
  renderZones();
  renderStandings();
  renderRounds();
  renderHand();

  if (final) renderFinalTable();
}

function renderFinalTable() {
  const scores = SCORES.final;
  const order = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  $("#finalTable").innerHTML = `
    <table class="rounds-table">
      <thead><tr><th>#</th><th>Игрок</th><th>Очки</th></tr></thead>
      <tbody>
        ${order
          .map(
            ([key, score], i) =>
              `<tr class="${i === 0 ? "is-final" : ""}"><td>${i + 1}</td><td style="text-align:right">${PLAYERS[key].name}</td><td>${score}</td></tr>`
          )
          .join("")}
      </tbody>
    </table>`;
}

/* ---------- панели ---------- */

function renderDrawer(tab) {
  $$(".drawer-tab").forEach((b) => b.classList.toggle("is-active", b.dataset.tab === tab));

  const title = $("#drawerTitle");
  const body = $("#drawerBody");

  if (tab === "score") {
    title.textContent = "Счёт и история";
    body.innerHTML = `
      <p class="drawer-lead">Текущий счёт и последние раунды. На широком экране эта панель видна постоянно.</p>
      <div class="standings">${standingsHTML()}</div>
      <div class="drawer-rounds">${roundsHTML()}</div>`;
  } else {
    title.textContent = "Правила партии";
    body.innerHTML = `
      <p class="drawer-lead">Настройки создателя стола. До старта их можно менять.</p>
      <div class="rule-list">${RULES.map(
        ([k, v]) => `<div class="rule-row"><span>${k}</span><b>${v}</b></div>`
      ).join("")}</div>
      <p class="drawer-note">В прототипе это только визуальный блок; значения не подключены к движку.</p>`;
  }
}

function openDrawer(tab = "score") {
  renderDrawer(tab);
  $("#drawer").classList.add("is-open");
  $("#drawer").setAttribute("aria-hidden", "false");
}

function closeDrawer() {
  $("#drawer").classList.remove("is-open");
  $("#drawer").setAttribute("aria-hidden", "true");
}

function showToast(message) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.classList.add("is-show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("is-show"), 2200);
}

function selectCard(card) {
  if (!card) return;
  if (card.classList.contains("is-illegal")) {
    showToast("Эта карта сейчас не подходит");
    return;
  }
  $$(".hand-card").forEach((c) => c.classList.remove("is-selected"));
  card.classList.add("is-selected");
  const c = HAND[Number(card.dataset.index)];
  showToast(`Выбрана ${c.rank}${SUIT[c.suit]} · ${c.points} очков`);
}

/* ---------- события ---------- */

$$(".proto-btn").forEach((btn) =>
  btn.addEventListener("click", () => setView(btn.dataset.view))
);

$("#hand").addEventListener("click", (event) => {
  const card = event.target.closest(".hand-card");
  if (card) selectCard(card);
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") return closeDrawer();
  const index = Number(event.key) - 1;
  if (index >= 0 && index < handOrder.length) {
    const card = $$(".hand-card")[index];
    if (card) selectCard(card);
  }
});

$("#scoreBtn").addEventListener("click", () => openDrawer("score"));
$("#settingsBtn").addEventListener("click", () => openDrawer("rules"));
$("#drawerClose").addEventListener("click", closeDrawer);
$("#drawerBackdrop").addEventListener("click", closeDrawer);
$$(".drawer-tab").forEach((b) =>
  b.addEventListener("click", () => renderDrawer(b.dataset.tab))
);
$("#lobbyBtn").addEventListener("click", () => showToast("В прототипе переход в лобби отключён"));
$("#finalLobby").addEventListener("click", () => showToast("Здесь будет переход в лобби"));
$("#finalReplay").addEventListener("click", () => showToast("Здесь будет реплей партии"));

$("#sortBtn").addEventListener("click", () => {
  handOrder = [...handOrder].reverse();
  renderHand();
  showToast("Порядок карт изменён");
});

setView("bidding");
