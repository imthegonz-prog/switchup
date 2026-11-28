import { makePlayer, parseVideo, fmt, parseTime, ytErrorText } from "./yt.js";
import { TransitionPlayer, STYLES, styleIcon, getLead, setLead } from "./engine.js";
import { getStore } from "./store.js";
import { connectTwitch, savedTwitch, forgetTwitch, pendingTwitch } from "./twitch.js";

const $ = (s, r = document) => r.querySelector(s);
const r1 = (x) => Math.round(x * 10) / 10;
const MAX_CLIP = 600;
const COOLDOWN = 60e3;

const CUES = {
  a: [
    { k: "start", label: "Start at", hint: "Give it a few seconds of build-up" },
    { k: "end", label: "Switch at", hint: "The exact moment song B takes over" },
  ],
  b: [
    { k: "start", label: "Drop in at", hint: "Where song B starts" },
    { k: "end", label: "End at", hint: "Where the whole thing stops" },
  ],
};

let style = "cut";
let siteOpen = true;
let tw = null;

// ---------- who's submitting ----------
function renderWho() {
  const step = $("#twStep"), input = $("#author");
  step.classList.toggle("linked", !!tw);
  input.hidden = !!tw;
  $("#twBtn").hidden = !!tw;
  step.querySelector(".or").hidden = !!tw;
  const who = $("#who");
  who.replaceChildren();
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

$("#twBtn").addEventListener("click", async () => {
  const err = $("#twErr"); err.hidden = true;
  $("#twBtn").disabled = true;
  try { tw = await connectTwitch(); renderWho(); }
  catch (e) { if (e.message !== "timeout") { err.textContent = "Twitch didn't connect: " + e.message; err.hidden = false; } }
  finally { $("#twBtn").disabled = false; }
});

try { tw = pendingTwitch() || savedTwitch(); } catch (e) { tw = savedTwitch(); }
try { const a = localStorage.getItem("su_author"); if (a) $("#author").value = a; } catch {}
renderWho();

// ---------- decks ----------
const decks = { a: mkDeck("a"), b: mkDeck("b") };

function mkDeck(side) {
  const el = $(`.deck[data-side="${side}"]`);
  const d = { side, el, player: null, videoId: null, bad: false, title: "", start: 0, end: 0, vol: 100, token: 0 };
  const cues = $(".cues", el);
  cues.innerHTML = CUES[side].map((c) => `
    <div class="cue" data-k="${c.k}">
      <div class="cue-l"><b>${c.label}</b><small>${c.hint}</small></div>
      <div class="cue-c">
        <button type="button" class="nudge" data-n="-1" aria-label="Back 1 second">-1</button>
        <button type="button" class="nudge" data-n="-0.1" aria-label="Back a tenth">-.1</button>
        <input class="time" aria-label="${c.label}" inputmode="decimal" value="0:00.0">
        <button type="button" class="nudge" data-n="0.1" aria-label="Forward a tenth">+.1</button>
        <button type="button" class="nudge" data-n="1" aria-label="Forward 1 second">+1</button>
      </div>
      <div class="cue-r"><button type="button" class="btn sm now">Use current time</button><button type="button" class="btn sm ghost jump">Listen</button></div>
    </div>`).join("");
  cues.classList.add("off");

  const input = $("input[name=url]", el);
  $("form.load", el).addEventListener("submit", (e) => { e.preventDefault(); load(d, input.value); });
  input.addEventListener("paste", () => setTimeout(() => load(d, input.value), 0));

  cues.addEventListener("click", (e) => {
    const row = e.target.closest(".cue"); if (!row || !d.player) return;
    const k = row.dataset.k;
    if (e.target.matches(".nudge")) setCue(d, k, d[k] + parseFloat(e.target.dataset.n));
    else if (e.target.matches(".now")) setCue(d, k, d.player.getCurrentTime());
    else if (e.target.matches(".jump")) {
      const pre = k === "end" ? 4 : 0; // for end points, play the lead-up
      preview.stop();
      d.player.seekTo(Math.max(0, d[k] - pre), true); d.player.playVideo();
    }
  });
  cues.addEventListener("change", (e) => {
    if (!e.target.matches(".time")) return;
    const v = parseTime(e.target.value);
    if (isFinite(v)) setCue(d, e.target.closest(".cue").dataset.k, v); else renderCues(d);
  });

  const vol = $(".volrow input", el), out = $(".volrow output", el);
  vol.addEventListener("input", () => {
    d.vol = +vol.value; out.textContent = vol.value;
    try { d.player && d.player.setVolume(d.vol); } catch {}
  });
  return d;
}

function setCue(d, k, v) {
  v = r1(Math.max(0, v));
  const dur = d.player && d.player.getDuration ? d.player.getDuration() : 0;
  if (dur > 0) v = Math.min(v, r1(dur));
  d[k] = v;
  if (d.side === "a" && k === "end" && d.start >= d.end) d.start = Math.max(0, r1(d.end - 10));
  if (d.side === "b" && k === "start" && d.end <= d.start) d.end = r1(d.start + 20);
  renderCues(d);
}

function renderCues(d) {
  for (const row of d.el.querySelectorAll(".cue")) {
    const inp = $(".time", row);
    if (document.activeElement !== inp) inp.value = fmt(d[row.dataset.k]);
  }
  const len = d.end - d.start;
  const bad = d.videoId && (len <= 0 || len > MAX_CLIP);
  d.el.classList.toggle("warn", !!bad);
  if (bad) showErr(d, len <= 0 ? "The end has to come after the start." : "Keep each clip under 10 minutes.");
  else if (!d.bad) hideErr(d);
}

function showErr(d, msg) { const p = $(".err", d.el); p.textContent = msg; p.hidden = false; }
function hideErr(d) { $(".err", d.el).hidden = true; }

async function load(d, url) {
  const v = parseVideo(url);
  if (!v) { showErr(d, "That's not a YouTube link."); return; }
  if (v.id === d.videoId && !d.bad) return;
  const tok = ++d.token;
  hideErr(d);
  try { d.player && d.player.destroy(); } catch {}
  d.player = null; d.videoId = null; d.bad = false;
  const screen = $(".screen", d.el);
  screen.innerHTML = "<div></div>";
  $(".vt", d.el).textContent = "Loading…";
  const p = await makePlayer(screen.firstChild, {
    videoId: v.id, controls: 1, start: v.t || 0,
    onError: (code) => { if (tok !== d.token) return; d.bad = true; showErr(d, ytErrorText(code)); $(".vt", d.el).textContent = "Can't use this one"; },
  });
  if (tok !== d.token) { try { p.destroy(); } catch {} return; }
  d.player = p; d.videoId = v.id;
  try { p.setVolume(d.vol); } catch {}
  if (d.side === "a") { d.end = v.t != null ? v.t : 30; d.start = Math.max(0, d.end - 10); }
  else { d.start = v.t || 0; d.end = d.start + 20; }
  d.el.querySelector(".cues").classList.remove("off");
  renderCues(d);
  for (let i = 0; i < 30 && tok === d.token; i++) {
    const data = (p.getVideoData && p.getVideoData()) || {};
    if (data.title) { d.title = data.title; break; }
    await new Promise((r) => setTimeout(r, 200));
  }
  if (tok === d.token && !d.bad) $(".vt", d.el).textContent = d.title || "Loaded";
}

// ---------- switch style ----------
const stylesEl = $("#styles");
stylesEl.innerHTML = Object.entries(STYLES).map(([k, s]) => `
  <button type="button" class="style" role="radio" data-k="${k}" aria-checked="${k === style}">
    ${styleIcon(k)}<b>${s.name}</b><small>${s.help}</small>
  </button>`).join("");
stylesEl.addEventListener("click", (e) => {
  const b = e.target.closest(".style"); if (!b) return;
  style = b.dataset.k;
  for (const x of stylesEl.children) x.setAttribute("aria-checked", x.dataset.k === style);
  $("#fadeRow").hidden = style === "cut";
});
$("#fadeRow").hidden = true;
const fade = $("#fade");
fade.addEventListener("input", () => { $("#fadeOut").textContent = (+fade.value).toFixed(1) + "s"; });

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
    $("#previewBtn").textContent = playing(p) ? "Stop" : p === "done" ? "Play again" : "Play it";
  },
  onProgress: (pos, total, sw) => {
    $("#tlBar").style.width = (pos / total) * 100 + "%";
    $("#tlMark").style.left = (sw / total) * 100 + "%";
  },
  onError: (side, code) => {
    stageMsg.hidden = false;
    stageMsg.textContent = code === "stall"
      ? "Song B didn't start on its own. Hit play again."
      : `Song ${side.toUpperCase()}: ${ytErrorText(code)}`;
  },
});
let previewKey = "";
let previewed = false;

async function runPreview(before) {
  if (playing(preview.phase)) { preview.stop(); return; }
  const t = build();
  if (t.error) { stageMsg.hidden = false; stageMsg.textContent = t.error; return; }
  for (const d of Object.values(decks)) try { d.player.pauseVideo(); } catch {}
  const key = JSON.stringify([t.a, t.b, t.style, t.fade]);
  if (key !== previewKey || preview.phase === "idle" || preview.phase === "error") {
    previewKey = key;
    if (!(await preview.load(t))) return;
  }
  previewed = true;
  preview.play(before);
}
$("#previewBtn").addEventListener("click", () => runPreview());
$("#switchBtn").addEventListener("click", () => runPreview(3));

// ---------- submit ----------
function side(d) {
  return { videoId: d.videoId, title: (d.title || "").slice(0, 150), start: r1(d.start), end: r1(d.end), vol: Math.round(d.vol) };
}

function build() {
  const { a, b } = decks;
  if (!a.videoId || a.bad) return { error: "Load a video that works for song A first." };
  if (!b.videoId || b.bad) return { error: "Load a video that works for song B first." };
  for (const d of [a, b]) {
    const len = d.end - d.start;
    if (len <= 0) return { error: `Song ${d.side.toUpperCase()}: the end has to come after the start.` };
    if (len > MAX_CLIP) return { error: `Song ${d.side.toUpperCase()}: keep it under 10 minutes.` };
  }
  return { a: side(a), b: side(b), style, fade: style === "cut" ? 0 : +fade.value };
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
  if (!previewed && !btn.dataset.warned) { btn.dataset.warned = "1"; return fail("You haven't previewed it yet. Hit Send again if you're sure."); }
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

$("#again").addEventListener("click", () => location.reload());

getStore().then((s) => {
  if (s.mode === "demo") { const m = $("#mode"); m.hidden = false; m.textContent = "demo mode"; }
  s.watchSite((site) => {
    siteOpen = site.open !== false;
    $("#closed").hidden = siteOpen;
    btn.disabled = !siteOpen;
  });
});
