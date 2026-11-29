// YouTube bits: loading the iframe API, reading links, time formatting.

let ytPromise;
export function loadYT() {
  if (ytPromise) return ytPromise;
  ytPromise = new Promise((resolve, reject) => {
    if (window.YT && window.YT.Player) return resolve(window.YT);
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => { prev && prev(); resolve(window.YT); };
    const s = document.createElement("script");
    s.src = "https://www.youtube.com/iframe_api";
    s.onerror = () => { ytPromise = null; reject(new Error("load")); };
    document.head.appendChild(s);
    setTimeout(() => { if (!(window.YT && window.YT.Player)) { ytPromise = null; reject(new Error("load")); } }, 15000);
  });
  return ytPromise;
}

const ID = /^[A-Za-z0-9_-]{11}$/;

// t=90, t=90s, t=1m30s
function parseT(t) {
  if (!t) return null;
  if (/^\d+(\.\d+)?$/.test(t)) return +t;
  const m = t.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/);
  if (!m || !m[0]) return null;
  return (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0);
}

// Works with watch, youtu.be, shorts, embed and live links (or just the id).
export function parseVideo(input) {
  input = (input || "").trim();
  if (ID.test(input)) return { id: input, t: null };
  let u;
  try { u = new URL(input.startsWith("http") ? input : "https://" + input); } catch { return null; }
  if (!/(^|\.)youtube\.com$|(^|\.)youtu\.be$|(^|\.)youtube-nocookie\.com$/.test(u.hostname)) return null;
  let id = null;
  if (u.hostname.endsWith("youtu.be")) id = u.pathname.slice(1, 12);
  else if (u.searchParams.get("v")) id = u.searchParams.get("v").slice(0, 11);
  else {
    const m = u.pathname.match(/\/(?:shorts|embed|live|v)\/([A-Za-z0-9_-]{11})/);
    if (m) id = m[1];
  }
  if (!id || !ID.test(id)) return null;
  return { id, t: parseT(u.searchParams.get("t") || u.searchParams.get("start")) };
}

export function fmt(sec) {
  if (!isFinite(sec)) return "";
  const tenths = Math.round(Math.max(0, sec) * 10);
  let m = Math.floor(tenths / 600);
  const s = ((tenths % 600) / 10).toFixed(1).padStart(4, "0");
  if (m >= 60) { const h = Math.floor(m / 60); m %= 60; return `${h}:${String(m).padStart(2, "0")}:${s}`; }
  return `${m}:${s}`;
}

// "1:23.4", "83.4" or "1:02:03" -> seconds
export function parseTime(str) {
  const parts = String(str).trim().split(":");
  if (!parts.length || parts.length > 3) return NaN;
  let total = 0;
  for (const p of parts) {
    if (!/^\d*\.?\d+$/.test(p.trim())) return NaN;
    total = total * 60 + parseFloat(p);
  }
  return total;
}

export function ytErrorText(code) {
  switch (code) {
    case 101: case 150: case 152:
      return "The uploader blocked this video from playing on other sites. Try another upload of the same song (lyric videos and \"Topic\" uploads usually work).";
    case 100: return "Couldn't find that video. It might be private or deleted.";
    case 2: return "That link looks broken.";
    case 5: return "This video won't play in the browser player.";
    case "load": return "YouTube didn't load. Check your connection, or turn off your ad blocker for this site.";
    case 153: return "YouTube won't play videos on a page opened straight from a file. Open the site from its web address instead.";
    default: return "YouTube couldn't play this one (error " + code + ").";
  }
}

// Builds a YT.Player in `el` (YouTube swaps el for an iframe). Resolves once it's ready.
export async function makePlayer(el, { videoId, controls = 1, start = 0, onState, onError } = {}) {
  const YT = await loadYT();
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (p) => { if (!done) { done = true; clearTimeout(timer); resolve(p); } };
    // some blocked videos never fire ready or error, don't hang on them forever
    const timer = setTimeout(() => { if (!done) { done = true; try { p.destroy(); } catch {} reject(new Error("load")); } }, 20000);
    const p = new YT.Player(el, {
      videoId,
      width: "100%",
      height: "100%",
      playerVars: {
        controls, rel: 0, playsinline: 1, modestbranding: 1, iv_load_policy: 3,
        fs: controls ? 1 : 0, disablekb: controls ? 0 : 1,
        start: Math.floor(start), origin: location.origin,
      },
      events: {
        onReady: () => finish(p),
        onStateChange: (e) => onState && onState(e.data, p),
        onError: (e) => { onError && onError(e.data, p); finish(p); },
      },
    });
  });
}
