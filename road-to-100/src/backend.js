// Road to 100 backend: username + password accounts and private data storage on Supabase.
// It exposes the small document-style API the app was written against (doc / collection / onSnapshot),
// mapped onto three tables defined in supabase/schema.sql: profiles, scores and vault_items.
import { createClient } from "@supabase/supabase-js";
import { SUPABASE_URL, SUPABASE_ANON_KEY, AUTH_EMAIL_DOMAIN } from "./config.js";

export const USERNAME_RE = /^[a-z0-9_.-]{3,20}$/;
export const PASSWORD_MIN = 8;
export const normUser = u => String(u || "").trim().toLowerCase();
const emailFor = u => `${normUser(u)}@${AUTH_EMAIL_DOMAIN}`;

function friendly(err, fallback) {
  const m = String((err && (err.message || err.error_description)) || "");
  if (/invalid login credentials/i.test(m)) return "That username and password don't match.";
  if (/already registered|already been registered|duplicate key|username_taken/i.test(m)) return "That username is taken. Try another one.";
  if (/database error saving new user/i.test(m)) return "That username may already be taken. Try another one.";
  if (/rate limit|too many/i.test(m)) return "Too many tries. Wait a few minutes, then try again.";
  if (/password/i.test(m) && /(short|weak|characters)/i.test(m)) return `Use a stronger password (at least ${PASSWORD_MIN} characters).`;
  if (/fetch|network/i.test(m)) return "Can't reach the server. Check your connection and try again.";
  return fallback || "Something went wrong. Try again in a moment.";
}

export function createBackend() {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) return null;
  const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false }
  });

  /* ---------- auth ---------- */
  const auth = {
    async current() {
      const { data } = await sb.auth.getSession();
      const u = data && data.session && data.session.user;
      return u ? { uid: u.id, username: (u.user_metadata && u.user_metadata.username) || "" } : null;
    },
    async signUp(username, password) {
      const name = normUser(username);
      if (!USERNAME_RE.test(name)) throw new Error("Use 3 to 20 letters, numbers, dots, dashes or underscores for your username.");
      if (String(password).length < PASSWORD_MIN) throw new Error(`Use at least ${PASSWORD_MIN} characters for your password.`);
      const avail = await sb.rpc("username_available", { u: name });
      if (avail.error) throw new Error(friendly(avail.error));
      if (avail.data === false) throw new Error("That username is taken. Try another one.");
      const { data, error } = await sb.auth.signUp({ email: emailFor(name), password, options: { data: { username: name } } });
      if (error) throw new Error(friendly(error, "Couldn't create your account. Try again in a moment."));
      if (!data.session) throw new Error("Your account was created, but the server is set to require email confirmation. Turn off \"Confirm email\" in Supabase (see the README), then sign in.");
      return { uid: data.session.user.id, username: name };
    },
    async signIn(username, password) {
      const name = normUser(username);
      if (!name || !password) throw new Error("Enter your username and password.");
      const { data, error } = await sb.auth.signInWithPassword({ email: emailFor(name), password });
      if (error) throw new Error(friendly(error));
      return { uid: data.user.id, username: name };
    },
    async signOut() { await sb.auth.signOut(); },
    async changePassword(username, current, next) {
      if (String(next).length < PASSWORD_MIN) throw new Error(`Use at least ${PASSWORD_MIN} characters for your new password.`);
      const check = await sb.auth.signInWithPassword({ email: emailFor(username), password: current });
      if (check.error) throw new Error("Your current password isn't right.");
      const { error } = await sb.auth.updateUser({ password: next });
      if (error) throw new Error(friendly(error, "Couldn't change your password. Try again in a moment."));
    },
    async deleteAccount() {
      const { error } = await sb.rpc("delete_my_account");
      if (error) throw new Error(friendly(error, "Couldn't delete your account. Try again in a moment."));
      await sb.auth.signOut();
    },
    onChange(fn) { return sb.auth.onAuthStateChange((event, session) => fn(event, session)); }
  };

  /* ---------- document-style data API ---------- */
  const bus = new Map(); // table -> Set(refetch fns), so a write re-runs the matching listeners right away
  const notify = t => (bus.get(t) || new Set()).forEach(f => { try { f(); } catch (e) {} });
  const listen = (t, f) => { if (!bus.has(t)) bus.set(t, new Set()); bus.get(t).add(f); return () => bus.get(t).delete(f); };
  const snap = (rows, idKey, body) => ({ docs: rows.map(r => ({ id: r[idKey], data: () => body(r) })) });
  const ok = r => { if (r.error) throw r.error; return r.data; };

  function live(table, filter, fetchRows, cb, onErr) {
    let stopped = false;
    const run = async () => { if (stopped) return; try { const s = await fetchRows(); if (!stopped) cb(s); } catch (e) { if (onErr) onErr(e); } };
    run();
    const off = listen(table, run);
    const ch = sb.channel(table + ":" + Math.random().toString(36).slice(2))
      .on("postgres_changes", { event: "*", schema: "public", table, ...(filter ? { filter } : {}) }, run)
      .subscribe();
    const vis = () => { if (!document.hidden) run(); };
    document.addEventListener("visibilitychange", vis);
    return () => { stopped = true; off(); document.removeEventListener("visibilitychange", vis); try { sb.removeChannel(ch); } catch (e) {} };
  }

  const profileDoc = uid => ({
    async get() {
      const row = ok(await sb.from("profiles").select("data").eq("user_id", uid).maybeSingle());
      const d = row && row.data;
      return { exists: !!(d && Object.keys(d).length), data: () => ({ ...(d || {}) }) };
    },
    async set(p) { ok(await sb.from("profiles").update({ data: p, updated_at: new Date().toISOString() }).eq("user_id", uid)); },
    async delete() { ok(await sb.from("profiles").update({ data: {}, updated_at: new Date().toISOString() }).eq("user_id", uid)); }
  });

  const scoreDoc = uid => ({
    async set(s) {
      ok(await sb.from("scores").upsert({ user_id: uid, callsign: s.callsign, branch: s.branch, best: Math.round(+s.best || 0), level: +s.level || 1, won: !!s.won, at: new Date(s.at || Date.now()).toISOString() }));
      notify("scores");
    },
    async delete() { ok(await sb.from("scores").delete().eq("user_id", uid)); notify("scores"); }
  });

  function scoresQuery(order, lim) {
    const fetchRows = async () => {
      let q = sb.from("scores").select("user_id,callsign,branch,best,level,won,at");
      if (order) q = q.order(order.field, { ascending: order.dir !== "desc" });
      if (lim) q = q.limit(lim);
      const rows = ok(await q);
      return snap(rows, "user_id", r => ({ callsign: r.callsign, branch: r.branch, best: r.best, level: r.level, won: r.won, at: Date.parse(r.at) }));
    };
    return {
      orderBy(field, dir) { return scoresQuery({ field, dir }, lim); },
      limit(n) { return scoresQuery(order, n); },
      onSnapshot(cb, onErr) { return live("scores", null, fetchRows, cb, onErr); }
    };
  }

  const vaultCollection = (uid, kind) => ({
    onSnapshot(cb, onErr) {
      return live("vault_items", "user_id=eq." + uid, async () => {
        const rows = ok(await sb.from("vault_items").select("id,data").eq("user_id", uid).eq("kind", kind));
        return snap(rows, "id", r => ({ ...(r.data || {}) }));
      }, cb, onErr);
    },
    doc(id) {
      return {
        async set(body) { ok(await sb.from("vault_items").upsert({ user_id: uid, kind, id, data: body, updated_at: new Date().toISOString() })); },
        async delete() { ok(await sb.from("vault_items").delete().eq("user_id", uid).eq("kind", kind).eq("id", id)); }
      };
    }
  });

  const parts = p => String(p).split("/").filter(Boolean);
  const db = {
    doc(path) {
      const s = parts(path);
      if (s[0] === "data" && s[1] === "users" && s[3] === "profile" && s.length === 4) return profileDoc(s[2]);
      if (s[0] === "data" && s[1] === "users" && s[3] === "vault" && s.length === 4) return { collection: kind => vaultCollection(s[2], kind) };
      if (s[0] === "scores" && s.length === 2) return scoreDoc(s[1]);
      throw new Error("Unknown document path: " + path);
    },
    collection(path) {
      if (path === "scores") return scoresQuery(null, 0);
      throw new Error("Unknown collection path: " + path);
    }
  };

  return { auth, db };
}
