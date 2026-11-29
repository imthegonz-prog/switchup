// Plays a transition with two YouTube players stacked on top of each other.
// A runs from a.start to a.end, then B kicks in at b.start and runs to b.end.
//   cut:       A stops, B hits
//   crossfade: A fades out while B fades in (over `fade` secs)
//   slam:      B hits full volume, A fades out under it
//   dip:       A fades out going into the switch, then B hits

import { makePlayer } from "./yt.js?v=9";

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const PLAYING = 1, ENDED = 0;

export const STYLES = {
  cut:       { name: "Hard cut",          help: "A stops dead and B hits right away.",
               a: "M2 8H60V34", b: "M60 34V8H118" },
  crossfade: { name: "Crossfade",         help: "A fades out while B fades in. Smooth, like a DJ mix.",
               a: "M2 8H60L90 34", b: "M60 34L90 8H118" },
  slam:      { name: "Slam in",           help: "B comes in full blast while A fades out under it.",
               a: "M2 8H60L90 34", b: "M60 34V8H118" },
  dip:       { name: "Fade out, then drop", help: "A fades away right before the switch, then B drops.",
               a: "M2 8H30L60 34", b: "M60 34V8H118" },
};

export function styleIcon(key) {
  const s = STYLES[key];
  return `<svg viewBox="0 0 120 42" aria-hidden="true"><line x1="60" y1="2" x2="60" y2="40" class="sw"/><path d="${s.a}" class="ca"/><path d="${s.b}" class="cb"/></svg>`;
}

export function getLead() {
  try { const v = parseFloat(localStorage.getItem("su_lead")); return isFinite(v) ? v : 0.12; } catch { return 0.12; }
}
export function setLead(v) { try { localStorage.setItem("su_lead", String(v)); } catch {} }

export function normalize(t) {
  const a = { vol: 100, ...t.a }, b = { vol: 100, ...t.b };
  if (!(b.end > b.start)) b.end = b.start + 20;
  if (!(a.end > a.start)) a.start = Math.max(0, a.end - 10);
  return { ...t, a, b, style: STYLES[t.style] ? t.style : "cut", fade: Math.max(0.1, +t.fade || 2) };
}

export class TransitionPlayer {
  constructor(root, { onPhase, onError, onProgress } = {}) {
    this.root = root;
    this.cb = { onPhase, onError, onProgress };
    root.classList.add("tp");
    root.innerHTML = '<div class="tp-layer tp-a"><div></div></div><div class="tp-layer tp-b"><div></div></div>';
    this.la = root.querySelector(".tp-a");
    this.lb = root.querySelector(".tp-b");
    this.st = { a: -1, b: -1 };
    this.phase = "idle";
    this.token = 0;
    this.iv = null;
  }

  setPhase(p) { this.phase = p; this.cb.onPhase && this.cb.onPhase(p); }

  destroyPlayers() {
    try { this.pa && this.pa.destroy(); } catch {}
    try { this.pb && this.pb.destroy(); } catch {}
    this.pa = this.pb = null;
  }

  async load(t) {
    this.halt();
    const tok = ++this.token;
    this.t = normalize(t);
    this.setPhase("loading");
    this.destroyPlayers();
    this.st = { a: -1, b: -1 };
    this.la.innerHTML = "<div></div>";
    this.lb.innerHTML = "<div></div>";
    this.show("a");
    this.failed = null;
    const err = (side) => (code) => {
      if (tok !== this.token) return;
      if (!this.failed) this.failed = { side, code };
      this.cb.onError && this.cb.onError(side, code);
    };
    let pa, pb;
    try {
      [pa, pb] = await Promise.all([
        makePlayer(this.la.firstChild, { videoId: this.t.a.videoId, controls: 0, start: this.t.a.start, onState: (s) => { this.st.a = s; }, onError: err("a") }),
        makePlayer(this.lb.firstChild, { videoId: this.t.b.videoId, controls: 0, start: this.t.b.start, onState: (s) => { this.st.b = s; }, onError: err("b") }),
      ]);
    } catch (e) {
      if (tok !== this.token) return false;
      err("a")("load");
      this.setPhase("error");
      return false;
    }
    if (tok !== this.token) { try { pa.destroy(); pb.destroy(); } catch {} return false; }
    this.pa = pa; this.pb = pb;
    // play both muted for a sec so they're buffered and the switch is instant
    await Promise.all([this.prime(pa, "a", this.t.a.start), this.prime(pb, "b", this.t.b.start)]);
    if (tok !== this.token) return false;
    this.reset();
    if (this.failed) { this.setPhase("error"); return false; }
    this.setPhase("ready");
    return true;
  }

  waitState(side, state, ms) {
    return new Promise((res) => {
      const t0 = Date.now();
      const iv = setInterval(() => {
        if (this.st[side] === state || Date.now() - t0 > ms) { clearInterval(iv); res(this.st[side] === state); }
      }, 50);
    });
  }

  async prime(p, side, start) {
    try {
      p.mute(); p.seekTo(start, true); p.playVideo();
      await this.waitState(side, PLAYING, 6000);
      if (this.failed) return;
      p.pauseVideo(); p.seekTo(start, true);
    } catch {}
  }

  show(side) {
    this.la.style.opacity = side === "a" ? 1 : 0;
    this.lb.style.opacity = side === "b" ? 1 : 0;
  }

  vol(side, k) {
    const p = side === "a" ? this.pa : this.pb;
    const base = this.t[side].vol;
    try { p.setVolume(Math.round(clamp(k) * base)); } catch {}
  }

  reset() {
    this.show("a");
    try { this.pb.pauseVideo(); this.pb.mute(); this.pb.seekTo(this.t.b.start, true); } catch {}
    try { this.pa.pauseVideo(); this.pa.seekTo(this.t.a.start, true); } catch {}
  }

  // before = start this many seconds before the switch instead of from the top
  play(before) {
    if (!this.pa || !this.pb || ["loading", "idle", "error"].includes(this.phase)) return false;
    this.halt();
    this.reset();
    if (before > 0) try { this.pa.seekTo(Math.max(this.t.a.start, this.t.a.end - before), true); } catch {}
    this.vol("a", 1);
    this.st.a = -1; // forget "ended" from the last run so a replay doesn't skip ahead
    try { this.pa.unMute(); this.pa.playVideo(); } catch {}
    this.startAt = Date.now();
    this.stalled = false;
    this.setPhase("A");
    this.iv = setInterval(() => this.tick(), 25);
    return true;
  }

  halt() {
    if (this.iv) { clearInterval(this.iv); this.iv = null; }
    try { this.pa && this.pa.pauseVideo(); } catch {}
    try { this.pb && this.pb.pauseVideo(); } catch {}
  }

  stop() { this.halt(); if (this.pa && this.phase !== "error") { this.reset(); this.setPhase("ready"); } }

  progress(pos) {
    const { a, b } = this.t;
    const lenA = a.end - a.start, total = lenA + (b.end - b.start);
    this.cb.onProgress && this.cb.onProgress(clamp(pos, 0, total), total, lenA);
  }

  tick() {
    const { a, b, style, fade } = this.t;
    const ph = this.phase;
    // a fade can't run longer than the clip it happens in
    const fadeA = Math.min(fade, Math.max(0.1, a.end - a.start)), fadeB = Math.min(fade, Math.max(0.1, b.end - b.start));
    if (ph === "A") {
      if (this.st.a !== PLAYING && this.st.a !== ENDED && !this.stalled && Date.now() - this.startAt > 3500) {
        this.stalled = true;
        this.cb.onError && this.cb.onError("a", "stall");
      } else if (this.stalled && this.st.a === PLAYING) {
        this.stalled = false;
        this.setPhase("A"); // got going after all, clear the warning
      }
      const t = this.pa.getCurrentTime();
      if (style === "dip") this.vol("a", (a.end - t) / fadeA);
      this.progress(t - a.start);
      // the video ending counts too, in case the cue sits right at the very end
      if (t >= a.end - getLead() || this.st.a === ENDED) {
        try { this.pb.unMute(); } catch {}
        this.vol("b", style === "crossfade" ? 0 : 1);
        this.st.b = -1;
        try { this.pb.playVideo(); } catch {}
        this.trigAt = Date.now();
        this.stalled = false;
        this.setPhase("X");
      }
    } else if (ph === "X") {
      // B ran out before the fade finished (very short clip): wrap up instead of hanging
      if (this.st.b === ENDED) { this.halt(); this.setPhase("done"); return; }
      if (this.st.b !== PLAYING) {
        if (!this.stalled && Date.now() - this.trigAt > 2500) {
          this.stalled = true;
          this.cb.onError && this.cb.onError("b", "stall");
        }
        return;
      }
      if (this.stalled) { this.stalled = false; this.setPhase("X"); }
      const tb = this.pb.getCurrentTime();
      this.progress(a.end - a.start + (tb - b.start));
      if (style === "cut" || style === "dip") {
        try { this.pa.pauseVideo(); } catch {}
        this.show("b"); this.setPhase("B"); return;
      }
      const e = clamp((tb - b.start) / fadeB);
      this.vol("a", 1 - e);
      if (style === "crossfade") { this.vol("b", e); this.lb.style.opacity = e; }
      else this.lb.style.opacity = 1;
      if (e >= 1 || tb >= b.end) { try { this.pa.pauseVideo(); } catch {} this.show("b"); this.setPhase("B"); }
    } else if (ph === "B") {
      const tb = this.pb.getCurrentTime();
      this.progress(a.end - a.start + (tb - b.start));
      if (this.st.b === ENDED) { this.halt(); this.setPhase("done"); return; }
      if (tb >= b.end) {
        const k = 1 - (tb - b.end) / 0.8;
        this.vol("b", k);
        if (k <= 0) { this.halt(); this.setPhase("done"); }
      }
    }
  }

  // same two videos, new cue points: skip reloading the players
  retime(t) {
    const n = normalize(t);
    if (!this.t || !this.pa || this.phase === "error" || this.phase === "loading"
      || n.a.videoId !== this.t.a.videoId || n.b.videoId !== this.t.b.videoId) return false;
    this.halt();
    this.t = n;
    this.reset();
    this.setPhase("ready");
    return true;
  }

  // if the browser blocked a song from starting, a keypress can push it
  kick() {
    const p = this.phase === "A" ? this.pa : this.pb;
    try { p.unMute(); p.playVideo(); } catch {}
  }
}
