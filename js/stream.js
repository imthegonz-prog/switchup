import { TransitionPlayer, STYLES, getLead, setLead } from "./engine.js?v=14";
import { ytErrorText } from "./yt.js?v=9";
import { getStore } from "./store.js?v=9";

const $ = (s, r = document) => r.querySelector(s);
// bind only if the element exists, so a stale cached page can't crash the script
const on = (sel, ev, fn) => { const el = document.querySelector(sel); if (el) el.addEventListener(ev, fn); };
const S = { items: [], cur: null, tab: "new", unsub: null, playWhenReady: false, delArm: null };
const store = await getStore();

// ---------- header ----------
if (store.mode === "demo") { const m = $("#mode"); m.hidden = false; m.textContent = "Demo mode"; }
const lead = $("#lead");
lead.value = getLead(); $("#leadOut").textContent = (+lead.value).toFixed(2) + "s";
lead.addEventListener("input", () => { setLead(+lead.value); $("#leadOut").textContent = (+lead.value).toFixed(2) + "s"; });

const submitUrl = new URL("./", location.href).href;
$("#submitUrl").textContent = submitUrl;
on("#copyBtn", "click", async (e) => {
  try { await navigator.clipboard.writeText(submitUrl); e.target.textContent = "Copied"; }
  catch { e.target.textContent = "Copy failed"; }
  setTimeout(() => (e.target.textContent = "Copy"), 1500);
});

const toggleClean = () => document.body.classList.toggle("clean");

// hide the mouse in clean view when it sits still
let idle;
document.addEventListener("mousemove", () => {
  document.body.classList.remove("idle");
  clearTimeout(idle);
  idle = setTimeout(() => document.body.classList.add("idle"), 2000);
});
on("#cleanBtn", "click", toggleClean);

// ---------- login ----------
const login = (kind) => store.signIn(kind).catch((e) => { $("#gateMsg").textContent = "Login didn't finish: " + (e.code || e.message); });
on("#inBtn", "click", () => login("twitch"));
on("#inGoogle", "click", () => login("google"));
on("#outBtn", "click", () => store.signOut());

function gate(msg) {
  $("#app").hidden = true; $("#gate").hidden = false;
  $("#gateMsg").textContent = msg;
  $("#inBtn").hidden = false;
  $("#outBtn").hidden = true;
}

// ---------- player ----------
const stageBox = document.createElement("div");
stageBox.className = "stage-inner";
$("#stage").prepend(stageBox);

const tp = new TransitionPlayer(stageBox, {
  onPhase: (p) => {
    const playing = p === "A" || p === "X" || p === "B";
    $("#card").classList.toggle("gone", playing);
    $("#playBtn").firstChild.textContent = playing ? "Stop " : p === "done" ? "Replay " : "Play ";
    if (p === "loading") status("Loading…");
    if (p === "ready") { status("Ready"); if (S.playWhenReady) { S.playWhenReady = false; tp.play(); } }
    if (p === "error") S.playWhenReady = false;
    if (p === "done") status(curItem() && curItem().status === "played" ? "Rated. N for the next one" : "Rate it 1-10, or R to run back the switch");
  },
  onProgress: (pos, total, sw) => {
    $("#tlBar").style.width = (pos / total) * 100 + "%";
    $("#tlMark").style.left = (sw / total) * 100 + "%";
  },
  onError: (side, code) => {
    $("#card").classList.remove("gone");
    if (code === "stall") { status(`Song ${side.toUpperCase()} is stuck. Press B to push it`); return; }
    if (code === "load") { status(ytErrorText(code)); return; }
    status(`Song ${side.toUpperCase()} won't play here (the uploader blocks it). Press S to skip it.`);
  },
});

const status = (m) => { $("#cStatus").textContent = m; };
const curItem = () => S.items.find((x) => x.id === S.cur);

function select(id, autoplay = false) {
  const it = S.items.find((x) => x.id === id);
  if (!it) return;
  S.cur = id; S.delArm = null; $("#delBtn").textContent = "Delete";
  renderCard(); renderList();
  $("#tlBar").style.width = "0";
  S.playWhenReady = autoplay;
  tp.load(it);
}

function playToggle() {
  if (!S.cur) return;
  if (["A", "X", "B"].includes(tp.phase)) { tp.stop(); return; }
  if (tp.phase === "loading") { S.playWhenReady = true; return; }
  tp.play();
}

function replaySwitch() {
  if (!S.cur || ["loading", "idle", "error"].includes(tp.phase)) return;
  tp.play(3);
}

// a clicked button keeps focus, so the next Space would press it again on top of our shortcut
document.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) b.blur(); });

function listFor(tab) {
  const l = S.items.filter((x) => (tab === "played" ? x.status === "played" : x.status !== "played"));
  return tab === "played" ? l.sort((a, b) => (b.playedAt || 0) - (a.playedAt || 0)) : l.sort((a, b) => a.createdAt - b.createdAt);
}

function next() {
  const q = listFor("new").filter((x) => x.id !== S.cur);
  if (!q.length) { status("That's everything in the queue."); return; }
  const cur = curItem();
  const after = cur ? q.find((x) => x.createdAt > cur.createdAt) : null;
  select((after || q[0]).id, false);
}

async function score(n) {
  const it = curItem(); if (!it) return;
  await store.update(it.id, { status: "played", score: n, playedAt: "now" }).catch(fail);
  status(`${n}/10. N for the next one`);
}
async function skip() {
  const it = curItem(); if (!it) return;
  await store.update(it.id, { status: "played", score: null, playedAt: "now" }).catch(fail);
  next();
}
async function requeue() {
  const it = curItem(); if (!it) return;
  await store.update(it.id, { status: "new", score: null }).catch(fail);
}
async function del() {
  const it = curItem(); if (!it) return;
  if (S.delArm !== it.id) { S.delArm = it.id; $("#delBtn").textContent = "Click again to delete"; return; }
  S.delArm = null; $("#delBtn").textContent = "Delete";
  tp.halt();
  await store.remove(it.id).catch(fail);
  S.cur = null; next();
}
const fail = (e) => { console.error(e); status("Didn't save: " + (e.code || e.message)); };

// ---------- rendering ----------
function onItems(items) {
  S.items = items;
  if (S.cur && !curItem()) S.cur = null;
  renderList(); renderCard();
  if (!S.cur) { const q = listFor("new"); if (q.length) select(q[0].id); }
}

function ago(ms) {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return Math.floor(s / 60) + "m ago";
  if (s < 86400) return Math.floor(s / 3600) + "h ago";
  return Math.floor(s / 86400) + "d ago";
}

function renderList() {
  const nNew = listFor("new").length, nPlayed = listFor("played").length;
  $("#nNew").textContent = nNew; $("#nPlayed").textContent = nPlayed;
  const list = listFor(S.tab);
  const ol = $("#queue");
  ol.replaceChildren(...list.map((it) => {
    const li = document.createElement("li");
    const b = document.createElement("button");
    b.type = "button"; b.dataset.id = it.id;
    if (it.id === S.cur) b.classList.add("on");
    const t = document.createElement("b"); t.textContent = it.title || "Untitled";
    const m = document.createElement("small");
    m.textContent = `${it.author || "anon"} · ${STYLES[it.style] ? STYLES[it.style].name : "Cut"} · ${ago(it.createdAt)}`;
    b.append(t, m);
    if (it.status === "played") {
      const sc = document.createElement("span"); sc.className = "badge";
      sc.textContent = it.score != null ? it.score : "skip";
      b.append(sc);
    }
    li.append(b); return li;
  }));
  $("#empty").hidden = list.length > 0;
}

function renderCard() {
  const it = curItem();
  const q = listFor("new");
  $("#requeueBtn").hidden = !it || it.status !== "played";
  for (const b of $("#score").querySelectorAll("button")) b.classList.toggle("on", !!it && it.score === +b.dataset.n);
  if (!it) {
    $("#cKicker").textContent = q.length ? "Pick one from the queue" : "Queue's empty";
    $("#cTitle").textContent = "No transitions yet";
    $("#cBy").replaceChildren(); $("#cA").textContent = "-"; $("#cB").textContent = "-";
    $("#cNote").hidden = true; status("");
    return;
  }
  const pos = q.findIndex((x) => x.id === it.id);
  $("#cKicker").textContent = it.status === "played"
    ? (it.score != null ? `Played · ${it.score}/10` : "Played · skipped")
    : `${pos + 1} of ${q.length} in the queue`;
  $("#cTitle").textContent = it.title || "Untitled";
  const by = $("#cBy"); by.replaceChildren();
  if (it.avatar && it.avatar.startsWith("https://static-cdn.jtvnw.net/")) {
    const img = document.createElement("img"); img.src = it.avatar; img.alt = ""; by.append(img);
  }
  const who = document.createElement("span");
  const crowd = (it.likes || it.dislikes || it.hearts) ? ` · ${it.likes || 0} likes, ${it.dislikes || 0} dislikes, ${it.hearts || 0} hearts` : "";
  who.textContent = "from " + (it.author || "anon") + (it.twitchId ? "" : " (not verified)") + " · " + (STYLES[it.style] ? STYLES[it.style].name : "Hard cut") + crowd;
  by.append(who);
  $("#cA").textContent = (it.a && it.a.title) || "Song A";
  $("#cB").textContent = (it.b && it.b.title) || "Song B";
  $("#cNote").hidden = !it.note; $("#cNote").textContent = it.note ? "\"" + it.note + "\"" : "";
}

// ---------- buttons ----------
const scoreEl = $("#score");
for (let n = 1; n <= 10; n++) {
  const b = document.createElement("button");
  b.type = "button"; b.dataset.n = n; b.textContent = n;
  b.setAttribute("aria-label", `Score ${n}`);
  scoreEl.append(b);
}
scoreEl.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) score(+b.dataset.n); });

for (const t of document.querySelectorAll(".tabs [role=tab]")) {
  t.addEventListener("click", () => {
    S.tab = t.dataset.tab;
    for (const x of document.querySelectorAll(".tabs [role=tab]")) x.setAttribute("aria-selected", x === t);
    renderList();
  });
}
on("#queue", "click", (e) => { const b = e.target.closest("button[data-id]"); if (b) select(b.dataset.id); });
on("#playBtn", "click", playToggle);
on("#replayBtn", "click", replaySwitch);
on("#nextBtn", "click", next);
on("#skipBtn", "click", skip);
on("#requeueBtn", "click", requeue);
on("#delBtn", "click", del);

// ---------- keys ----------
document.addEventListener("keydown", (e) => {
  if (e.target.matches("input:not([type=range]), textarea") || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
  const k = e.key.toLowerCase();
  if (k === " ") { e.preventDefault(); playToggle(); }
  else if (k === "n") next();
  else if (k === "r") replaySwitch();
  else if (k === "s") skip();
  else if (k === "h") toggleClean();
  else if (k === "b") tp.kick();
  else if (/^[0-9]$/.test(k)) score(k === "0" ? 10 : +k);
});

setInterval(renderList, 60000); // keeps the "5m ago" labels fresh

// submissions open / closed
let siteOpen = true;
store.watchSite((s) => {
  siteOpen = s.open !== false;
  const b = $("#openBtn");
  b.textContent = siteOpen ? "Submissions: open" : "Submissions: closed";
  b.classList.toggle("off", !siteOpen);
});
on("#openBtn", "click", () => store.setOpen(!siteOpen).catch(fail));

// start last so everything above exists before data shows up
// (guest accounts from the Listen page count as logged out here)
store.onAuth(async (u) => {
  if (S.unsub) { S.unsub(); S.unsub = null; }
  $("#uid").hidden = true;
  if (!u || u.anon) { gate("Only the host can open the queue."); return; }
  if (!(await store.isHost())) {
    gate("You're logged in, but this account isn't set as a host yet.");
    $("#outBtn").hidden = false;
    const id = $("#uid"); id.hidden = false; id.textContent = "Account ID: " + u.uid;
    return;
  }
  $("#outBtn").hidden = store.mode === "demo";
  $("#openBtn").hidden = false;
  $("#gate").hidden = true; $("#app").hidden = false;
  S.unsub = store.watch(onItems, (err) => { console.error(err); status("Lost connection to the queue. Refresh the page."); });
});
