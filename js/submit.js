import { makePlayer, parseVideo, fmt, ytErrorText } from "./yt.js?v=9";
import { TransitionPlayer, STYLES, styleIcon, getLead, setLead } from "./engine.js?v=14";
import { getStore } from "./store.js?v=9";
import { connectTwitch, savedTwitch, forgetTwitch, pendingTwitch } from "./twitch.js?v=9";
import { findAlternatives, searchUrl, liveStatus } from "./alts.js?v=12";

const $ = (s, r = document) => r.querySelector(s);
// bind only if the element exists, so a stale cached page can't crash the script
const on = (sel, ev, fn) => { const el = document.querySelector(sel); if (el) el.addEventListener(ev, fn); };
const r1 = (x) => Math.round(x * 10) / 10;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const COOLDOWN = 60e3;
const ZOOMS = [3, 6, 12, 24, 48, 96]; // pixels per second
let zoom = 2;

let style = "cut";
let siteOpen = true;
let tw = null;

// ---------- who's submitting ----------
function renderWho() {
  const step = $("#twStep"), input = $("#author");
  input.hidden = !!tw;
  $("#twBtn").hidden = !!tw;
  step.querySelector(".or").hidden = !!tw;
  let chip = step.querySelector(".tw-chip");
  if (chip) chip.remove();
  if (!tw) return;
  chip = document.createElement("div");
  chip.className = "tw-chip";
  if (tw.pic) { const img = document.createElement("img"); img.src = tw.pic; img.alt = ""; chip.append(img); }
  const name = document.createElement("b"); name.textContent = tw.name || "Twitch user";
  const out = document.createElement("button");
  out.type = "button"; out.className = "link"; out.textContent = "not you?";
  out.addEventListener("click", () => { forgetTwitch(); tw = null; renderWho(); });
  chip.append(name, out);
  step.querySelector(".tw-actions").prepend(chip);
}

on("#twBtn", "click", async () => {
  const err = $("#twErr"); err.hidden = true;
  $("#twBtn").disabled = true;
  try { tw = await connectTwitch(); renderWho(); }
  catch (e) { if (e.message !== "timeout") { err.textContent = "Twitch didn't connect: " + e.message; err.hidden = false; } }
  finally { $("#twBtn").disabled = false; }
});

try { tw = pendingTwitch() || savedTwitch(); } catch (e) { tw = savedTwitch(); }
try { const a = localStorage.getItem("su_author"); if (a) $("#author").value = a; } catch {}
renderWho();

// ---------- the two songs ----------
// t = the moment in that song that sits on the switch line.
// A plays [t - lead, t], B plays [t, t + tail].
const songs = {
  a: { side: "a", videoId: null, bad: false, title: "", dur: 0, t: 0, lead: 8, tail: 0, vol: 100, token: 0, player: null },
  b: { side: "b", videoId: null, bad: false, title: "", dur: 0, t: 0, lead: 0, tail: 15, vol: 100, token: 0, player: null },
};

function times(s) {
  if (s.side === "a") return { start: r1(Math.max(0, s.t - s.lead)), end: r1(s.t) };
  return { start: r1(s.t), end: r1(Math.min(s.dur, s.t + s.tail)) };
}

function setErr(msg) { const e = $("#songErr"); e.textContent = msg || ""; e.hidden = !msg; }

async function load(side, url) {
  const s = songs[side];
  const v = parseVideo(url);
  const label = $(side === "a" ? "#titleA" : "#titleB");
  if (!url.trim()) return;
  if (!v) {
    s.token++; s.tried = null;
    Object.assign(s, { player: null, videoId: null, bad: true, title: "", dur: 0 });
    altsBox(side).hidden = true;
    label.textContent = badLinkText(url); label.classList.add("bad");
    renderLane(side); markEdited();
    return;
  }
  if (v.id === s.videoId && !s.bad) return;
  // same blocked link again (focus leaving the box fires "change") - leave the suggestions alone
  if (v.id === s.tried && s.bad) return;
  s.tried = v.id;
  const tok = ++s.token;
  label.classList.remove("bad");
  label.textContent = "Loading…";
  altsBox(side).hidden = true;
  setErr("");
  try { s.player && s.player.destroy(); } catch {}
  Object.assign(s, { player: null, videoId: null, bad: false, title: "", dur: 0 });
  renderLane(side);
  const box = $(side === "a" ? "#probeA" : "#probeB");
  box.innerHTML = "<div></div>";
  let p;
  try {
    p = await makePlayer(box.firstChild, {
      videoId: v.id, controls: 0,
      onError: (code, pl) => {
        if (tok !== s.token) return;
        s.bad = true; label.classList.add("bad"); renderLane(side);
        if (BLOCKED.has(code)) {
          label.textContent = "This upload is blocked from playing on other sites.";
          let hint = ""; try { hint = (pl.getVideoData() || {}).title || ""; } catch {}
          showAlts(side, v.id, hint, tok);
        } else label.textContent = ytErrorText(code);
      },
    });
  } catch (e) {
    if (tok === s.token) { label.textContent = ytErrorText("load"); label.classList.add("bad"); }
    return;
  }
  if (tok !== s.token) { try { p.destroy(); } catch {} return; }
  s.player = p; s.videoId = v.id;
  // duration + title show up a beat after the player is ready
  for (let i = 0; i < 40 && tok === s.token && !s.bad; i++) {
    const d = p.getDuration ? p.getDuration() : 0;
    const data = (p.getVideoData && p.getVideoData()) || {};
    if (d > 0 && data.title) { s.dur = d; s.title = data.title; break; }
    if (d > 0) s.dur = d;
    await new Promise((r) => setTimeout(r, 150));
  }
  if (tok !== s.token || s.bad) return;
  if (!s.dur) {
    s.bad = true; label.classList.add("bad"); renderLane(side);
    label.textContent = "Couldn't read that video's length. Try another link.";
    // no length usually means a live stream or a premiere that hasn't started
    const kind = await liveStatus(v.id);
    if (tok !== s.token) return;
    if (kind === "live") label.textContent = "That's a live stream. Use a regular upload of the song instead.";
    else if (kind === "upcoming") label.textContent = "That video hasn't premiered yet. Use a regular upload of the song instead.";
    return;
  }
  if (side === "a") s.t = clamp(v.t != null ? v.t : Math.min(45, s.dur / 2), 1, s.dur);
  else s.t = clamp(v.t || 0, 0, Math.max(0, s.dur - 2));
  label.textContent = s.title || "Loaded";
  markEdited();
  renderLane(side);
  preload();
}

// what people actually paste when it isn't a video link
function badLinkText(url) {
  if (/spotify\.com|apple\.com\/.*music|music\.apple|soundcloud\.com|tiktok\.com/i.test(url)) return "That link isn't from YouTube. Find the song on YouTube and paste that link.";
  if (/youtube\.com\/playlist|[?&]list=/i.test(url)) return "That's a playlist link. Open one song from it and copy that link.";
  if (/youtube\.com\/(@|channel\/|c\/|user\/)/i.test(url)) return "That's a channel link. Open the song's video and copy that link.";
  return "That's not a YouTube link.";
}

// ---------- blocked videos: offer uploads of the same song that do play ----------
const BLOCKED = new Set([101, 150, 152]);
const altsBox = (side) => $(side === "a" ? "#altsA" : "#altsB");

async function showAlts(side, id, hint, tok) {
  const box = altsBox(side), s = songs[side];
  box.hidden = false;
  box.innerHTML = '<p class="alts-msg">Looking for a version that plays here…</p>';
  const fallback = (msg, q) => {
    box.innerHTML = "";
    const p = document.createElement("p"); p.className = "alts-msg"; p.textContent = msg + " ";
    const a = document.createElement("a"); a.href = searchUrl(q || hint || ""); a.target = "_blank"; a.rel = "noopener";
    a.textContent = "Search YouTube for another upload";
    p.append(a, document.createTextNode(" and paste that link instead."));
    box.append(p);
  };
  let res;
  try { res = await findAlternatives(id, hint); }
  catch (e) {
    if (tok !== s.token) return;
    if (e.gone) { box.hidden = true; $(side === "a" ? "#titleA" : "#titleB").textContent = ytErrorText(100); return; }
    console.error(e); fallback("Couldn't search right now.", hint); return;
  }
  if (tok !== s.token) return;
  if (!res.list.length) { fallback("Couldn't find another version that plays here.", res.query); return; }
  box.innerHTML = "";
  const p = document.createElement("p"); p.className = "alts-msg"; p.textContent = "These versions of the song play fine. Pick one:";
  const list = document.createElement("div"); list.className = "alts-list";
  for (const alt of res.list) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "alt";
    if (alt.thumb) { const img = document.createElement("img"); img.src = alt.thumb; img.alt = ""; img.loading = "lazy"; b.append(img); }
    const t = document.createElement("span");
    const tt = document.createElement("b"); tt.textContent = alt.title;
    const ch = document.createElement("small"); ch.textContent = alt.channel;
    t.append(tt, ch); b.append(t);
    b.addEventListener("click", () => {
      const input = $(side === "a" ? "#urlA" : "#urlB");
      input.value = "https://youtu.be/" + alt.id;
      box.hidden = true;
      load(side, input.value);
    });
    list.append(b);
  }
  box.append(p, list);
}

for (const side of ["a", "b"]) {
  const input = $(side === "a" ? "#urlA" : "#urlB");
  input.addEventListener("change", () => load(side, input.value));
  input.addEventListener("paste", () => setTimeout(() => load(side, input.value), 0));
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); load(side, input.value); } });
}

// ---------- timeline ----------
const tickKey = { a: "", b: "" };

function tickStep(pps) {
  // aim for a label roughly every 90px
  return [1, 2, 5, 10, 15, 30, 60, 120].find((s) => s * pps >= 90) || 120;
}

function renderLane(side) {
  const s = songs[side];
  const lane = $(`.lane[data-side="${side}"]`);
  const bar = $(".bar", lane), region = $(".region", lane), ticks = $(".ticks", lane);
  const ready = s.dur > 0 && !s.bad;
  lane.classList.toggle("empty", !ready);
  if (!ready) { readout(); return; }
  const pps = ZOOMS[zoom];
  const center = lane.clientWidth / 2;
  bar.style.width = s.dur * pps + "px";
  bar.style.transform = `translateX(${center - s.t * pps}px)`;
  const { start, end } = times(s);
  region.style.left = start * pps + "px";
  region.style.width = Math.max(2, (end - start) * pps) + "px";
  const key = s.dur + ":" + pps;
  if (tickKey[side] !== key) {
    tickKey[side] = key;
    const step = tickStep(pps);
    ticks.style.setProperty("--step", step * pps + "px");
    const labels = [];
    for (let x = 0; x <= s.dur; x += step) labels.push(`<span style="left:${x * pps}px">${fmt(x).replace(/\.0$/, "")}</span>`);
    ticks.innerHTML = labels.join("");
  }
  readout();
}

function readout() {
  const a = songs.a, b = songs.b;
  const ta = times(a), tb = times(b);
  $("#readA").textContent = a.dur && !a.bad ? `A plays ${fmt(ta.start)} to ${fmt(ta.end)}` : "";
  $("#readB").textContent = b.dur && !b.bad ? `B plays ${fmt(tb.start)} to ${fmt(tb.end)}` : "";
}

const renderAll = () => { renderLane("a"); renderLane("b"); };
new ResizeObserver(renderAll).observe($("#tl"));

let drag = null;
for (const lane of document.querySelectorAll(".lane")) {
  const side = lane.dataset.side;
  lane.addEventListener("pointerdown", (e) => {
    const s = songs[side];
    if (!s.dur || s.bad || e.button > 0) return;
    e.preventDefault();
    lane.setPointerCapture(e.pointerId);
    lane.focus({ preventScroll: true });
    drag = { side, grip: !!e.target.closest(".grip"), x: e.clientX, t: s.t, lead: s.lead, tail: s.tail };
    lane.classList.add("dragging");
  });
  lane.addEventListener("pointermove", (e) => {
    if (!drag || drag.side !== side) return;
    const s = songs[side], dx = (e.clientX - drag.x) / ZOOMS[zoom];
    if (!drag.grip) s.t = side === "a" ? clamp(drag.t - dx, 1, s.dur) : clamp(drag.t - dx, 0, Math.max(0, s.dur - 2));
    else if (side === "a") s.lead = clamp(drag.lead - dx, 1, Math.min(60, s.t));
    else s.tail = clamp(drag.tail + dx, 1, Math.min(120, s.dur - s.t));
    s.t = r1(s.t); s.lead = r1(s.lead); s.tail = r1(s.tail);
    renderLane(side);
  });
  const end = () => { if (drag && drag.side === side) { drag = null; lane.classList.remove("dragging"); markEdited(); } };
  lane.addEventListener("pointerup", end);
  lane.addEventListener("pointercancel", end);
  lane.addEventListener("keydown", (e) => {
    const s = songs[side];
    if (!s.dur || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
    e.preventDefault();
    const step = (e.shiftKey ? 1 : 0.1) * (e.key === "ArrowLeft" ? 1 : -1); // left arrow slides the song left
    s.t = r1(side === "a" ? clamp(s.t + step, 1, s.dur) : clamp(s.t + step, 0, Math.max(0, s.dur - 2)));
    renderLane(side);
    markEdited();
  });
}

for (const b of document.querySelectorAll(".zoom button")) {
  b.addEventListener("click", () => { zoom = clamp(zoom + +b.dataset.z, 0, ZOOMS.length - 1); renderAll(); });
}

for (const side of ["a", "b"]) {
  const up = side.toUpperCase();
  const vol = $("#vol" + up), out = $("#vol" + up + "Out");
  vol.addEventListener("input", () => { songs[side].vol = +vol.value; out.textContent = vol.value; markEdited(); });
}

// ---------- switch style ----------
const stylesEl = $("#styles");
stylesEl.innerHTML = Object.entries(STYLES).map(([k, s]) => `
  <button type="button" class="style" role="radio" data-k="${k}" aria-checked="${k === style}" title="${s.help}">
    ${styleIcon(k)}<b>${s.name}</b><small>${s.help}</small>
  </button>`).join("");
stylesEl.addEventListener("click", (e) => {
  const b = e.target.closest(".style"); if (!b) return;
  style = b.dataset.k;
  for (const x of stylesEl.children) x.setAttribute("aria-checked", x.dataset.k === style);
  $("#fadeRow").hidden = style === "cut";
  markEdited();
});
$("#fadeRow").hidden = true;
const fade = $("#fade");
fade.addEventListener("input", () => { $("#fadeOut").textContent = (+fade.value).toFixed(1) + "s"; markEdited(); });

// ---------- preview ----------
const lead = $("#lead");
lead.value = getLead(); $("#leadOut").textContent = (+lead.value).toFixed(2) + "s";
lead.addEventListener("input", () => { setLead(+lead.value); $("#leadOut").textContent = (+lead.value).toFixed(2) + "s"; });

const stageMsg = $("#stageMsg");
const stageBox = document.createElement("div");
stageBox.className = "stage-inner";
$("#stage").prepend(stageBox);
const playing = (p) => p === "A" || p === "X" || p === "B";
const preview = new TransitionPlayer(stageBox, {
  onPhase: (p) => {
    stageMsg.hidden = !["loading", "idle", "error"].includes(p);
    if (p === "loading") stageMsg.textContent = "Loading both videos…";
    if (p === "ready" && pending !== null) { const b = pending; pending = null; previewed = true; preview.play(b); }
    if (p === "error") pending = null;
    $("#previewBtn").textContent = playing(p) ? "Stop" : p === "done" ? "Play again" : "Play it";
  },
  onProgress: (pos, total, sw) => {
    $("#tlBar").style.width = (pos / total) * 100 + "%";
    $("#tlMark").style.left = (sw / total) * 100 + "%";
  },
  onError: (side, code) => {
    stageMsg.hidden = false;
    stageMsg.textContent = code === "stall"
      ? `Song ${side.toUpperCase()} didn't start on its own. Hit play again, or tap the video.`
      : `Song ${side.toUpperCase()}: ${ytErrorText(code)}`;
  },
});
let previewed = false;
let pending = null; // play was hit while the videos were still loading

// load + buffer both videos as soon as both links are in, so Play starts instantly
function preload() {
  const t = build();
  if (t.error) return;
  $("#previewBox").hidden = false;
  if (preview.retime(t)) return; // same two videos already loaded, just re-cue
  if (preview.phase === "loading" && preview.t && preview.t.a.videoId === t.a.videoId && preview.t.b.videoId === t.b.videoId) return;
  preview.load(t);
}

// any change stops playback and re-cues the loaded players to the new spots
function markEdited() {
  if (playing(preview.phase)) preview.stop();
  if (preview.phase === "ready" || preview.phase === "done") { const t = build(); if (!t.error) preview.retime(t); }
}

async function runPreview(before) {
  if (playing(preview.phase)) { preview.stop(); return; }
  if (preview.phase === "loading") { pending = before || 0; return; } // starts the second it's ready
  const t = build();
  if (t.error) { setErr(t.error); stageMsg.hidden = false; stageMsg.textContent = t.error; return; }
  setErr("");
  $("#previewBox").hidden = false;
  if (!preview.retime(t)) { if (!(await preview.load(t))) return; }
  previewed = true;
  preview.play(before);
}
on("#previewBtn", "click", () => runPreview());
on("#hearBtn", "click", () => runPreview(3));

// ---------- submit ----------
function side(s) {
  const { start, end } = times(s);
  return { videoId: s.videoId, title: (s.title || "").slice(0, 150), start, end, vol: Math.round(s.vol) };
}

function build() {
  const { a, b } = songs;
  if (!a.videoId || a.bad || !a.dur) return { error: "Paste a working link for the first song." };
  if (!b.videoId || b.bad || !b.dur) return { error: "Paste a working link for the song it switches to." };
  const sa = side(a), sb = side(b);
  if (sa.end <= sa.start) return { error: "Slide song A to the left a little so there's some of it before the line." };
  if (sb.end - sb.start < 2) return { error: "Song B barely plays. Slide it right so more of it comes after the line." };
  return { a: sa, b: sb, style, fade: style === "cut" ? 0 : +fade.value };
}

// "Coldplay - Hymn For The Weekend (Official Video)" -> "Hymn For The Weekend"
function shortTitle(t, fallback) {
  let s = String(t || "").replace(/\s*[([][^)\]]*[)\]]/g, "").replace(/\s*\|.*$/, "").trim();
  const dash = s.split(" - ");
  if (dash.length > 1) s = dash.slice(1).join(" - ").trim();
  if (!s) s = fallback;
  return s.length > 37 ? s.slice(0, 36).trim() + "…" : s;
}

const lastSent = () => { try { return +localStorage.getItem("su_last") || 0; } catch { return 0; } };

const form = $("#submitForm"), errEl = $("#submitErr"), btn = $("#submitBtn");
form.addEventListener("submit", async (e) => {
  e.preventDefault();
  errEl.hidden = true;
  const fail = (m) => { errEl.textContent = m; errEl.hidden = false; };
  if (!siteOpen) return fail("Submissions are closed right now.");
  const wait = Math.ceil((lastSent() + COOLDOWN - Date.now()) / 1000);
  if (wait > 0) return fail(`Hold up, you can send another in ${wait}s.`);
  const t = build();
  const author = (tw && tw.name) || $("#author").value.trim();
  if (t.error) return fail(t.error);
  if (!author) { fail("Connect Twitch or type a name up top so we know who made it."); $("#twStep").scrollIntoView({ behavior: "smooth" }); return; }
  if (!previewed && !btn.dataset.warned) { btn.dataset.warned = "1"; return fail("You haven't listened to it yet. Hit Send again if you're sure."); }
  btn.disabled = true; btn.textContent = "Sending…";
  try {
    const store = await getStore();
    const extra = tw ? { twitchId: tw.id, ...(tw.pic ? { avatar: tw.pic } : {}) } : {};
    const title = `${shortTitle(t.a.title, "Song A")} into ${shortTitle(t.b.title, "Song B")}`.slice(0, 80);
    await store.add({ title, author: author.slice(0, 40), note: "", ...t, ...extra });
    try { localStorage.setItem("su_last", String(Date.now())); if (!tw) localStorage.setItem("su_author", author); } catch {}
    preview.stop();
    $("#form").hidden = true; $("#twStep").hidden = true; $("#done").hidden = false;
    window.scrollTo({ top: 0, behavior: "smooth" });
  } catch (err) {
    console.error(err);
    fail(siteOpen ? "That didn't go through. Check your connection and try again." : "Submissions just closed, sorry.");
  } finally {
    btn.disabled = !siteOpen; btn.textContent = "Send it";
  }
});

on("#again", "click", () => location.reload());

getStore().then((s) => {
  if (s.mode === "demo") { const m = $("#mode"); m.hidden = false; m.textContent = "demo mode"; }
  s.watchSite((site) => {
    siteOpen = site.open !== false;
    $("#closed").hidden = siteOpen;
    btn.disabled = !siteOpen;
  });
});
renderAll();
