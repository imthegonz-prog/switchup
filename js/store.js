// Data layer. Firestore when there's a config, otherwise localStorage (demo mode).
import { FIREBASE_CONFIG } from "./config.js";

const FB = "https://www.gstatic.com/firebasejs/10.12.2/";
let storePromise;

export function getStore() {
  if (!storePromise) storePromise = FIREBASE_CONFIG.apiKey ? firebaseStore() : demoStore();
  return storePromise;
}

async function firebaseStore() {
  const [{ initializeApp }, fs, au] = await Promise.all([
    import(FB + "firebase-app.js"), import(FB + "firebase-firestore.js"), import(FB + "firebase-auth.js"),
  ]);
  const app = initializeApp(FIREBASE_CONFIG);
  const db = fs.getFirestore(app);
  const auth = au.getAuth(app);
  const col = fs.collection(db, "transitions");
  const site = fs.doc(db, "settings", "site");
  const ms = (v) => (v && v.toMillis ? v.toMillis() : v || Date.now());
  const fix = (patch) => {
    const out = { ...patch };
    if (out.playedAt === "now") out.playedAt = fs.serverTimestamp();
    return out;
  };
  return {
    mode: "live",
    add: (t) => fs.addDoc(col, { ...t, status: "new", createdAt: fs.serverTimestamp() }),
    watch: (cb, onErr) => fs.onSnapshot(fs.query(col, fs.orderBy("createdAt", "asc")),
      (snap) => cb(snap.docs.map((d) => { const x = d.data(); return { ...x, id: d.id, createdAt: ms(x.createdAt), playedAt: ms(x.playedAt) }; })),
      onErr),
    update: (id, patch) => fs.updateDoc(fs.doc(db, "transitions", id), fix(patch)),
    remove: (id) => fs.deleteDoc(fs.doc(db, "transitions", id)),
    watchSite: (cb) => fs.onSnapshot(site, (s) => cb({ open: true, ...(s.exists() ? s.data() : {}) }), () => cb({ open: true })),
    setOpen: (open) => fs.setDoc(site, { open }, { merge: true }),
    onAuth: (cb) => au.onAuthStateChanged(auth, (u) => cb(u ? {
      uid: u.uid,
      email: u.email || "",
      name: u.displayName || (u.providerData[0] && u.providerData[0].displayName) || "",
    } : null)),
    signIn: (kind) => au.signInWithPopup(auth, kind === "google" ? new au.GoogleAuthProvider() : new au.OAuthProvider("oidc.twitch")),
    signOut: () => au.signOut(auth),
  };
}

async function demoStore() {
  const KEY = "su_demo_transitions", SITE = "su_demo_site";
  const get = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const put = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} emit(); };
  const subs = new Set(), siteSubs = new Set();
  const emit = () => { subs.forEach((cb) => cb(get(KEY, []))); siteSubs.forEach((cb) => cb({ open: true, ...get(SITE, {}) })); };
  window.addEventListener("storage", (e) => { if (e.key === KEY || e.key === SITE) emit(); });
  return {
    mode: "demo",
    add: async (t) => { const l = get(KEY, []); l.push({ ...t, id: "d" + Date.now().toString(36), status: "new", createdAt: Date.now() }); put(KEY, l); },
    watch: (cb) => { subs.add(cb); cb(get(KEY, [])); return () => subs.delete(cb); },
    update: async (id, patch) => {
      const p = { ...patch }; if (p.playedAt === "now") p.playedAt = Date.now();
      put(KEY, get(KEY, []).map((x) => (x.id === id ? { ...x, ...p } : x)));
    },
    remove: async (id) => put(KEY, get(KEY, []).filter((x) => x.id !== id)),
    watchSite: (cb) => { siteSubs.add(cb); cb({ open: true, ...get(SITE, {}) }); return () => siteSubs.delete(cb); },
    setOpen: async (open) => put(SITE, { open }),
    onAuth: (cb) => { cb({ uid: "demo", email: "", name: "demo" }); return () => {}; },
    signIn: async () => {},
    signOut: async () => {},
  };
}
