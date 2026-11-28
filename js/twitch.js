// "Connect Twitch" for viewers. Uses Twitch's own login to grab their
// username + avatar. No account gets created on our side.
import { TWITCH_CLIENT_ID } from "./config.js?v=8";

const KEY = "su_twitch";
const HASH = "su_tw_hash";
const REQ = "su_tw_req";

const rand = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");

function decodeJwt(jwt) {
  let p = (jwt.split(".")[1] || "").replace(/-/g, "+").replace(/_/g, "/");
  p += "=".repeat((4 - (p.length % 4)) % 4);
  const bin = atob(p);
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
}

export function savedTwitch() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY));
    if (v && v.exp > Date.now()) return v;
  } catch {}
  return null;
}

export function forgetTwitch() { try { localStorage.removeItem(KEY); } catch {} }

// Turns the #hash Twitch sends back into a saved user. Safe to call more than once.
export function finishTwitch(hash) {
  const p = new URLSearchParams(String(hash).replace(/^#/, ""));
  if (p.get("error")) throw new Error(p.get("error_description") || p.get("error"));
  let req = {};
  try { req = JSON.parse(localStorage.getItem(REQ)) || {}; } catch {}
  if (!req.state || p.get("state") !== req.state) {
    const already = savedTwitch();
    if (already) return already;
    throw new Error("Login expired, try again.");
  }
  const c = decodeJwt(p.get("id_token") || "");
  if (c.aud !== TWITCH_CLIENT_ID || c.nonce !== req.nonce) throw new Error("Twitch login didn't check out, try again.");
  const pic = typeof c.picture === "string" && c.picture.startsWith("https://static-cdn.jtvnw.net/") ? c.picture : "";
  const name = String(c.preferred_username || "").slice(0, 40);
  if (!name) throw new Error("Twitch didn't send your username, type a name instead.");
  const user = { id: String(c.sub), name, pic, exp: Date.now() + 30 * 864e5 };
  try {
    localStorage.setItem(KEY, JSON.stringify(user));
    localStorage.removeItem(REQ);
    localStorage.removeItem(HASH);
  } catch {}
  return user;
}

// Picks up a login that finished in another tab/popup.
export function pendingTwitch() {
  try {
    const raw = JSON.parse(localStorage.getItem(HASH));
    if (raw && Date.now() - raw.t < 5 * 60e3) return finishTwitch(raw.hash);
  } catch {}
  return null;
}

export function connectTwitch() {
  const state = rand(), nonce = rand();
  try { localStorage.setItem(REQ, JSON.stringify({ state, nonce })); } catch {}
  const q = new URLSearchParams({
    client_id: TWITCH_CLIENT_ID,
    redirect_uri: new URL("twitch.html", location.href).href,
    response_type: "id_token",
    scope: "openid",
    state, nonce,
    force_verify: "false",
    claims: JSON.stringify({ id_token: { preferred_username: null, picture: null } }),
  });
  const url = "https://id.twitch.tv/oauth2/authorize?" + q;

  return new Promise((resolve, reject) => {
    const w = window.open(url, "su-twitch", "width=520,height=720");
    if (!w) { location.assign(url); return; }
    const bc = "BroadcastChannel" in window ? new BroadcastChannel("su-twitch") : null;
    const done = (fn) => { clearTimeout(timer); bc && bc.close(); window.removeEventListener("storage", onStore); fn(); };
    const handle = (hash) => done(() => { try { resolve(finishTwitch(hash)); } catch (e) { reject(e); } });
    const onStore = (e) => { if (e.key === HASH && e.newValue) { try { handle(JSON.parse(e.newValue).hash); } catch {} } };
    if (bc) bc.onmessage = (e) => handle(e.data);
    window.addEventListener("storage", onStore);
    const timer = setTimeout(() => done(() => reject(new Error("timeout"))), 5 * 60e3);
  });
}
