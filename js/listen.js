import { TransitionPlayer, STYLES } from "./engine.js?v=14";
import { ytErrorText } from "./yt.js?v=9";
import { getStore, flip } from "./store.js?v=9";

const $ = (s, r = document) => r.querySelector(s);
// bind only if the element exists, so a stale cached page can't crash the script
const on = (sel, ev, fn) => { const el = document.querySelector(sel); if (el) el.addEventListener(ev, fn); };
const FIRE_MIN = 5;   // need at least this much love before anything can catch fire
const FIRE_SLOTS = 3; // how many can be on fire at once

const S = { items: [], tab: "hot", cur: null, busy: new Set(), autoplay: false };
let votes = {};
try { votes = JSON.parse(localStorage.getItem("su_votes")) || {}; } catch {}
const saveVotes = () => { try { localStorage.setItem("su_votes", JSON.stringify(votes)); } catch {} };

const store = await getStore();
if (store.mode === "demo") { const m = $("#mode"); m.hidden = false; m.textContent = "demo mode"; }
let ready = store.guest().catch((e) => { console.error(e); return null; });

// ---------- scoring ----------
const net = (it) => (it.likes || 0) + 2 * (it.hearts || 0) - (it.dislikes || 0);
const hot = (it) => net(it) / Math.pow((Date.now() - it.createdAt) / 36e5 + 2, 1.3);

function fireSet() {
  return new Set(S.items.filter((it) => net(it) >= FIRE_MIN).sort((a, b) => hot(b) - hot(a)).slice(0, FIRE_SLOTS).map((it) => it.id));
}

function sorted() {
  const l = [...S.items];
  if (S.tab === "new") return l.sort((a, b) => b.createdAt - a.createdAt);
  if (S.tab === "top") return l.sort((a, b) => net(b) - net(a) || (b.hearts || 0) - (a.hearts || 0) || a.createdAt - b.createdAt);
  const fire = fireSet();
  return l.sort((a, b) => (fire.has(b.id) - fire.has(a.id)) || hot(b) - hot(a) || b.createdAt - a.createdAt);
}

// ---------- icons ----------
const ICON = {
  like: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 21H4a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1h3m0 11V10m0 11h9.3a2 2 0 0 0 2-1.6l1.4-7A2 2 0 0 0 18.7 10H14V5.5A2.5 2.5 0 0 0 11.5 3L7 10"/></svg>',
  dislike: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17 3h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-3m0-11v11m0-11H7.7a2 2 0 0 0-2 1.6l-1.4 7A2 2 0 0 0 6.3 14H10v4.5a2.5 2.5 0 0 0 2.5 2.5L17 14"/></svg>',
  heart: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.5s-7.5-4.6-9.3-9.4C1.4 7.6 3.6 4 7.2 4c2 0 3.6 1.1 4.8 2.8C13.2 5.1 14.8 4 16.8 4c3.6 0 5.8 3.6 4.5 7.1-1.8 4.8-9.3 9.4-9.3 9.4Z"/></svg>',
  play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>',
};

// ---------- feed ----------
function card(it, rank, fire) {
  const li = document.createElement("li");
  li.className = "post" + (fire ? " fire" : "") + (it.id === S.cur ? " on" : "");
  li.dataset.id = it.id;
  const mine = votes[it.id] || {};

  const left = document.createElement("div"); left.className = "post-l";
  if (S.tab === "top") {
    const r = document.createElement("span"); r.className = "rank r" + Math.min(rank, 4); r.textContent = "#" + rank;
    left.append(r);
  }
  const play = document.createElement("button");
  play.type = "button"; play.className = "play"; play.dataset.act = "play";
  play.setAttribute("aria-label", "Play " + (it.title || "transition"));
  play.innerHTML = ICON.play;
  left.append(play);

  const mid = document.createElement("div"); mid.className = "post-m";
  const h = document.createElement("h3"); h.textContent = it.title || "Untitled";
  if (fire) { const f = document.createElement("span"); f.className = "fire-tag"; f.textContent = "🔥 on fire"; h.append(" ", f); }
  const by = document.createElement("p"); by.className = "post-by";
  if (it.avatar && it.avatar.startsWith("https://static-cdn.jtvnw.net/")) { const img = document.createElement("img"); img.src = it.avatar; img.alt = ""; by.append(img); }
  const who = document.createElement("span");
  who.textContent = (it.author || "anon") + " · " + (STYLES[it.style] ? STYLES[it.style].name : "Hard cut") + " · " + ago(it.createdAt);
  by.append(who);
  mid.append(h, by);
  if (it.status === "played" && it.score != null) {
    const s = document.createElement("span"); s.className = "stream-score"; s.textContent = `Rated ${it.score}/10 on stream`;
    mid.append(s);
  }

  const right = document.createElement("div"); right.className = "post-r";
  for (const k of ["like", "dislike", "heart"]) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "react " + k + (mine[k] ? " on" : ""); b.dataset.act = k;
    b.setAttribute("aria-pressed", !!mine[k]);
    b.setAttribute("aria-label", k);
    b.innerHTML = ICON[k];
    const n = document.createElement("span"); n.textContent = it[k + "s"] || 0;
    b.append(n);
    right.append(b);
  }
  li.append(left, mid, right);
  return li;
}

function render() {
  $("#loading").hidden = true;
  const list = sorted();
  const fire = fireSet();
  $("#feed").replaceChildren(...list.map((it, i) => card(it, i + 1, fire.has(it.id))));
  $("#empty").hidden = list.length > 0;
}

function ago(ms) {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return Math.floor(s / 60) + "m ago";
  if (s < 86400) return Math.floor(s / 3600) + "h ago";
  return Math.floor(s / 86400) + "d ago";
}

// ---------- reacting ----------
function burst(btn) {
  const r = btn.getBoundingClientRect();
  for (let i = 0; i < 6; i++) {
    const h = document.createElement("span");
    h.className = "float-heart"; h.innerHTML = ICON.heart;
    h.style.left = r.left + r.width / 2 + (Math.random() * 40 - 20) + "px";
    h.style.top = r.top + window.scrollY + "px";
    h.style.animationDelay = i * 60 + "ms";
    document.body.append(h);
    setTimeout(() => h.remove(), 1400);
  }
}

async function react(id, kind, btn) {
  if (S.busy.has(id)) return;
  S.busy.add(id);
  const prev = votes[id] || {};
  votes[id] = flip({ like: false, dislike: false, heart: false, ...prev }, kind);
  if (kind === "heart" && votes[id].heart) burst(btn);
  render();
  try {
    await ready;
    votes[id] = await store.react(id, kind);
  } catch (e) {
    console.error(e);
    votes[id] = prev;
  } finally {
    saveVotes();
    S.busy.delete(id);
    render();
  }
}

on("#feed", "click", (e) => {
  const b = e.target.closest("button[data-act]"); if (!b) return;
  const id = b.closest(".post").dataset.id;
  if (b.dataset.act === "play") playItem(id);
  else react(id, b.dataset.act, b);
});

// ---------- player ----------
const stageMsg = $("#stageMsg");
const stageBox = document.createElement("div");
stageBox.className = "stage-inner";
$("#stage").prepend(stageBox);
const playing = (p) => p === "A" || p === "X" || p === "B";
const tp = new TransitionPlayer(stageBox, {
  onPhase: (p) => {
    stageMsg.hidden = !["loading", "idle", "error"].includes(p);
    if (p === "loading") stageMsg.textContent = "Loading…";
    if (p === "ready" && S.autoplay) { S.autoplay = false; tp.play(); }
    $("#nowPlay").textContent = playing(p) ? "Stop" : p === "done" ? "Play again" : "Play";
  },
  onProgress: (pos, total, sw) => {
    $("#tlBar").style.width = (pos / total) * 100 + "%";
    $("#tlMark").style.left = (sw / total) * 100 + "%";
  },
  onError: (side, code) => {
    stageMsg.hidden = false;
    stageMsg.textContent = code === "stall" ? `Song ${side.toUpperCase()} didn't start. Hit play again, or tap the video.` : ytErrorText(code);
  },
});

function playItem(id) {
  const it = S.items.find((x) => x.id === id); if (!it) return;
  S.cur = id;
  $("#now").hidden = false;
  $("#nowRow").hidden = false;
  $("#nowTitle").textContent = it.title || "Untitled";
  $("#nowBy").textContent = "from " + (it.author || "anon");
  $("#tlBar").style.width = "0";
  S.autoplay = true;
  tp.load(it);
  render();
  $("#now").scrollIntoView({ behavior: "smooth", block: "start" });
}

// while it's still loading, just make sure it starts once it's ready
on("#nowPlay", "click", () => {
  if (playing(tp.phase)) tp.stop();
  else if (tp.phase === "loading") S.autoplay = true;
  else tp.play();
});
on("#nowReplay", "click", () => { if (!tp.play(3) && tp.phase === "loading") S.autoplay = true; });

// ---------- tabs ----------
for (const t of document.querySelectorAll(".feed-tabs [role=tab]")) {
  t.addEventListener("click", () => {
    S.tab = t.dataset.tab;
    for (const x of document.querySelectorAll(".feed-tabs [role=tab]")) x.setAttribute("aria-selected", x === t);
    render();
  });
}

store.watch((items) => { S.items = items; render(); }, (e) => {
  console.error(e);
  $("#loading").textContent = "Couldn't load transitions. Refresh to try again.";
});
setInterval(render, 60000);
