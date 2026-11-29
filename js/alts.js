// When a video is blocked from playing on other sites, look for another upload
// of the same song that isn't (lyric videos, "Topic" audio, etc).
import { YT_SEARCH_KEY } from "./config.js?v=10";
import { makePlayer } from "./yt.js?v=9";

const API = "https://www.googleapis.com/youtube/v3/";
// stuff that's technically the same song but not what anyone wants
const JUNK = /\b(reaction|reacts?|slowed|reverb|sped ?up|nightcore|8d|cover|karaoke|instrumental|1 hour|hour loop|tutorial|lesson|piano|guitar|bass boosted|remix|mashup|live at|live from|shorts?)\b/i;

// the full page URL has to go along, the key only works from this site
const get = (path, q) => fetch(API + path + "?" + new URLSearchParams({ ...q, key: YT_SEARCH_KEY }), { referrerPolicy: "no-referrer-when-downgrade" })
  .then((r) => r.json())
  .then((j) => { if (j.error) throw new Error(j.error.message); return j; });

const decode = (s) => { const t = document.createElement("textarea"); t.innerHTML = s; return t.value; };

function cleanTitle(t) {
  return String(t || "")
    .replace(/\s*[([][^)\]]*(official|video|audio|lyric|visuali[sz]er|explicit|clean|hd|4k|mv)[^)\]]*[)\]]/gi, "")
    .replace(/\s*\|.*$/, "")
    .replace(/\b(official (music )?video|official audio|music video)\b/gi, "")
    .replace(/\s+/g, " ").trim();
}

const artistFrom = (channel) => String(channel || "").replace(/\s*-\s*Topic$/i, "").replace(/VEVO$/i, "").replace(/\bofficial\b/i, "").trim();

async function info(id) {
  const j = await get("videos", { part: "snippet", id });
  const s = j.items && j.items[0] && j.items[0].snippet;
  return s ? { title: s.title, channel: s.channelTitle } : null;
}

// does it actually play here? (embeddable on paper isn't always true in practice)
let probeBox;
function plays(id) {
  if (!probeBox) {
    probeBox = document.createElement("div");
    probeBox.style.cssText = "position:absolute;left:-10000px;top:0;width:320px;overflow:hidden";
    probeBox.setAttribute("aria-hidden", "true");
    document.body.append(probeBox);
  }
  const wrap = document.createElement("div");
  wrap.style.cssText = "width:320px;height:180px";
  wrap.innerHTML = "<div></div>";
  probeBox.append(wrap);
  return new Promise(async (resolve) => {
    let st = -1, err = null, p = null;
    const done = (ok) => { try { p && p.destroy(); } catch {} wrap.remove(); resolve(ok); };
    try {
      p = await makePlayer(wrap.firstChild, { videoId: id, controls: 0, onState: (s) => { st = s; }, onError: (c) => { err = c; } });
      if (err) return done(false);
      p.mute(); p.playVideo();
      for (let i = 0; i < 80 && st !== 1 && !err; i++) await new Promise((r) => setTimeout(r, 100));
      done(st === 1 && !err);
    } catch { done(false); }
  });
}

const CACHE = "su_alts";
function cached(key) {
  try { const c = JSON.parse(localStorage.getItem(CACHE)) || {}; const v = c[key]; if (v && Date.now() - v.t < 864e5) return v.list; } catch {}
  return null;
}
function remember(key, list) {
  try {
    const c = JSON.parse(localStorage.getItem(CACHE)) || {};
    c[key] = { t: Date.now(), list };
    const keys = Object.keys(c); if (keys.length > 30) delete c[keys[0]];
    localStorage.setItem(CACHE, JSON.stringify(c));
  } catch {}
}

// returns { query, list: [{ id, title, channel, thumb }] }. Throws if the search itself fails.
export async function findAlternatives(blockedId, titleHint) {
  let title = titleHint, channel = "";
  const i = await info(blockedId).catch(() => undefined); // undefined = lookup failed, null = no such video
  if (i === null) { const e = new Error("gone"); e.gone = true; throw e; }
  if (i) { title = i.title || title; channel = i.channel; }
  if (!title) throw new Error("no title");
  let q = cleanTitle(title);
  const artist = artistFrom(channel);
  if (artist && !q.toLowerCase().includes(artist.toLowerCase())) q = artist + " " + q;
  const hit = cached(q);
  if (hit) return { query: q, list: hit };

  const j = await get("search", {
    part: "snippet", type: "video", maxResults: 15, q: q + " audio",
    videoEmbeddable: "true", videoSyndicated: "true", safeSearch: "none",
  });
  const words = q.toLowerCase().split(/\s+/).filter((w) => w.length > 2);
  const scored = (j.items || [])
    .map((it) => ({
      id: it.id.videoId,
      title: decode(it.snippet.title),
      channel: decode(it.snippet.channelTitle),
      thumb: (it.snippet.thumbnails.medium || it.snippet.thumbnails.default || {}).url || "",
    }))
    .filter((x) => x.id && x.id !== blockedId && !JUNK.test(x.title))
    .map((x) => {
      const t = (x.title + " " + x.channel).toLowerCase();
      let s = words.filter((w) => t.includes(w)).length;
      if (/ - topic$/i.test(x.channel)) s += 4;
      if (/lyric|audio/i.test(x.title)) s += 2;
      return { ...x, s };
    })
    .filter((x) => x.s >= Math.min(2, words.length))
    .sort((a, b) => b.s - a.s)
    .slice(0, 6);

  // check them for real, keep the ones that play
  const ok = await Promise.all(scored.map((x) => plays(x.id)));
  const list = scored.filter((_, i) => ok[i]).slice(0, 4).map(({ s, ...x }) => x);
  remember(q, list);
  return { query: q, list };
}

// "live" (24/7 streams), "upcoming" (premieres), "none", or null if we couldn't tell
export async function liveStatus(id) {
  try { const j = await get("videos", { part: "snippet", id }); const s = j.items && j.items[0] && j.items[0].snippet; return s ? s.liveBroadcastContent : null; }
  catch { return null; }
}

export const searchUrl = (q) => "https://www.youtube.com/results?search_query=" + encodeURIComponent(q + " lyrics");
