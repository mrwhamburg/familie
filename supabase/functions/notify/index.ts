// Familien-App · Server-Funktion "notify" für Supabase Edge Functions
// Aufgaben: Push-Nachrichten, Telegram (inkl. Chat-Spiegelung), Erinnerungen alle 5 Minuten,
// Kalender-Abo (ICS) für iPhone/Google-Kalender.
//
// Benötigte Secrets (Supabase → Edge Functions → Secrets):
//   CRON_SECRET, VAPID_PUBLIC, VAPID_PRIVATE, VAPID_SUBJECT,
//   TELEGRAM_BOT_TOKEN (optional), TG_WEBHOOK_SECRET (optional), ICS_KEY
// SUPABASE_URL und SUPABASE_SERVICE_ROLE_KEY stellt Supabase automatisch bereit.

import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import webpush from "npm:web-push@3.6.7";

type Doc = Record<string, any> & { id: string };
// Geheimschlüssel: zuerst aus den Edge-Function-Secrets, sonst aus der geschützten Tabelle app_secrets
const SEC: Record<string, string> = {};
const env = (k: string) => Deno.env.get(k) || SEC[k] || "";
let secLoaded = 0;
async function loadSecrets() {
  if (Deno.env.get("NOTIFY_TEST") || Date.now() - secLoaded < 60_000) return;
  try {
    const sb = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "", { auth: { persistSession: false } });
    const { data } = await sb.from("app_secrets").select("name,value");
    for (const r of data ?? []) SEC[r.name] = r.value;
    secLoaded = Date.now();
    if (SEC.VAPID_PUBLIC && SEC.VAPID_PRIVATE && !Deno.env.get("VAPID_PRIVATE")) webpush.setVapidDetails(SEC.VAPID_SUBJECT || "mailto:familie@example.com", SEC.VAPID_PUBLIC, SEC.VAPID_PRIVATE);
  } catch (e) { console.error("secrets", e); }
}

// ---------- Abhängigkeiten (für Tests austauschbar) ----------
export interface Deps {
  load(col: string): Promise<Doc[]>;
  get(col: string, id: string): Promise<Doc | null>;
  put(col: string, id: string, data: Record<string, unknown>): Promise<void>;
  merge(col: string, id: string, patch: Record<string, unknown>): Promise<void>;
  remove(col: string, id: string): Promise<void>;
  insertOnce(col: string, id: string, data: Record<string, unknown>): Promise<boolean>;
  push(sub: unknown, payload: string): Promise<{ gone?: boolean }>;
  tg(method: string, body: Record<string, unknown>): Promise<unknown>;
  now(): Date;
}

function realDeps(): Deps {
  const sb = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
  if (env("VAPID_PUBLIC") && env("VAPID_PRIVATE")) {
    webpush.setVapidDetails(env("VAPID_SUBJECT") || "mailto:familie@example.com", env("VAPID_PUBLIC"), env("VAPID_PRIVATE"));
  }
  const rows = (d: any[] | null) => (d ?? []).map((r) => ({ ...(r.data ?? {}), id: r.id }));
  return {
    async load(col) { const { data, error } = await sb.from("docs").select("id,data").eq("col", col).limit(5000); if (error) throw error; return rows(data); },
    async get(col, id) { const { data } = await sb.from("docs").select("id,data").eq("col", col).eq("id", id).maybeSingle(); return data ? { ...(data.data ?? {}), id: data.id } : null; },
    async put(col, id, data) { const { error } = await sb.from("docs").upsert({ col, id, data, updated_at: new Date().toISOString() }); if (error) throw error; },
    async merge(col, id, patch) { const { error } = await sb.rpc("doc_merge", { p_col: col, p_id: id, p_patch: patch }); if (error) throw error; },
    async remove(col, id) { await sb.from("docs").delete().eq("col", col).eq("id", id); },
    async insertOnce(col, id, data) { const { error } = await sb.from("docs").insert({ col, id, data }); return !error; },
    async push(sub, payload) {
      if (!env("VAPID_PRIVATE")) return {};
      try { await webpush.sendNotification(sub as any, payload, { TTL: 6 * 3600, urgency: "high" }); return {}; }
      catch (e: any) { return { gone: e?.statusCode === 404 || e?.statusCode === 410 }; }
    },
    async tg(method, body) {
      const tok = env("TELEGRAM_BOT_TOKEN"); if (!tok) return null;
      const r = await fetch(`https://api.telegram.org/bot${tok}/${method}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      return r.json().catch(() => null);
    },
    now: () => new Date(),
  };
}
let D: Deps;
export function setDeps(d: Deps) { D = d; }

// ---------- Hilfen ----------
const TZ = "Europe/Berlin";
const pad = (n: number) => String(n).padStart(2, "0");
export function berlin(d: Date) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false, weekday: "short" }).formatToParts(d).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, min: (Number(p.hour) % 24) * 60 + Number(p.minute), wd: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday) };
}
const hhmm = (ts: number) => new Date(ts).toLocaleTimeString("de-DE", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
const eur = (n: number) => new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" }).format(n || 0);
const mins = (h: string) => { const [a, b] = String(h).split(":").map(Number); return a * 60 + (b || 0); };
const hmStr = (n: number) => pad(Math.floor(n / 60)) + ":" + pad(n % 60);
const addDays = (date: string, n: number) => { const d = new Date(date + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const wdOf = (date: string) => new Date(date + "T12:00:00Z").getUTCDay();

export function slots(t: any): string[] {
  if (!t.time) return [];
  const st = mins(t.time), ev = Number(t.every);
  if (!ev) return [t.time];
  const end = Math.max(st, mins(t.until || "20:00")), out: string[] = [];
  for (let x = st; x <= end && out.length < 12; x += ev) out.push(hmStr(x));
  return out;
}
export function occurs(t: any, date: string) {
  if (t.active === false) return false;
  if (t.repeat === "daily") return true;
  if (t.repeat === "weekly") return (t.weekdays || []).includes(wdOf(date));
  return !t.due || t.due <= date;
}
const periodOf = (t: any, date: string) => (t.repeat === "once" ? "once" : date);
const isDone = (t: any, date: string, done: Doc[]) => done.some((d) => d.taskId === t.id && d.period === periodOf(t, date) && d.status !== "no");

// ---------- Versand ----------
interface Ctx { members: Doc[]; subs: Doc[]; config: Doc | null }
async function ctx(): Promise<Ctx> {
  const [members, subs, config] = await Promise.all([D.load("members"), D.load("pushsubs"), D.get("config", "main")]);
  return { members, subs, config };
}
const nm = (c: Ctx, id: string) => c.members.find((m) => m.id === id)?.name || "Jemand";
const parents = (c: Ctx) => c.members.filter((m) => m.role === "admin" || m.role === "parent").map((m) => m.id);
const kids = (c: Ctx) => c.members.filter((m) => m.role === "kid").map((m) => m.id);
const everyone = (c: Ctx) => c.members.filter((m) => m.role !== "guest").map((m) => m.id);

export async function notify(c: Ctx, to: string[], title: string, body: string, opt: { tag?: string; url?: string; tg?: boolean } = {}) {
  const ids = [...new Set(to)].filter(Boolean);
  const payload = JSON.stringify({ title, body, tag: opt.tag || title, url: opt.url || "./" });
  for (const s of c.subs.filter((s) => ids.includes(s.member))) {
    const r = await D.push(s.sub, payload);
    if (r.gone) await D.remove("pushsubs", s.id);
  }
  if (opt.tg !== false) {
    for (const id of ids) {
      const m = c.members.find((x) => x.id === id);
      if (m?.tgChatId) await D.tg("sendMessage", { chat_id: m.tgChatId, text: `${title}\n${body}`.trim() });
    }
  }
  return ids.length;
}

// ---------- Ereignisse aus der Datenbank ----------
export async function onEvent(ev: { type: string; col: string; id: string; record: any; old: any }) {
  const c = await ctx(); const r = ev.record || {}, o = ev.old || {}; const ins = ev.type === "INSERT";
  switch (ev.col) {
    case "chat": {
      if (!ins) return;
      const who = r.by === "tg" ? (r.tgName || "Telegram") : nm(c, r.by);
      const what = r.text || (r.audio ? "🎤 Sprachnachricht" : r.gifId || r.gif ? "GIF" : r.hasImg ? "📷 Foto" : "");
      await notify(c, everyone(c).filter((id) => id !== r.by), `${who} · Familien-Chat`, what, { tag: "chat", url: "./#chat", tg: false });
      if (r.src !== "tg" && c.config?.tgGroup) await D.tg("sendMessage", { chat_id: c.config.tgGroup, text: `${who}: ${what}` });
      return;
    }
    case "play": {
      const k = r.kid, kn = nm(c, k);
      if (ins && r.status === "requested") return void await notify(c, parents(c), "Spielzeit-Anfrage", `${kn} möchte ${r.minutes} Min ${r.what || ""} spielen${r.note ? ` – „${r.note}“` : ""}`, { tag: "play-" + ev.id });
      if (!ins && o.status === "requested" && r.status === "approved") return void await notify(c, [k], "Spielzeit erlaubt 🎮", `${[r.minutes + " Min", r.what].filter(Boolean).join(" ")} – bis ${hhmm(r.endAt)} Uhr`, { tag: "play-" + ev.id });
      if (!ins && o.status === "requested" && r.status === "denied") return void await notify(c, [k], "Spielzeit abgelehnt", r.reason || "Frag später nochmal.", { tag: "play-" + ev.id });
      if (!ins && r.ping && r.ping.at !== o.ping?.at) return void await notify(c, [k], `Nachricht von ${nm(c, r.ping.by)}`, r.ping.text, { tag: "ping-" + ev.id });
      return;
    }
    case "done": {
      if (ins && r.kind === "penalty") return void await notify(c, [r.memberId], "Strafe", `${r.title}: ${r.unit === "min" ? `−${r.minutes} Min Spielzeit` : `${r.points} Punkte`}${r.note ? ` – ${r.note}` : ""}`);
      if (ins && r.status === "pending") return void await notify(c, parents(c), "Bitte prüfen ✅", `${nm(c, r.memberId)} hat „${r.title}“ erledigt${r.hasPhoto ? " (mit Foto)" : ""}`, { tag: "review" });
      if (!ins && o.status === "pending" && r.status === "ok") return void await notify(c, [r.memberId], "Bestätigt 🎉", `+${r.points} Punkte für „${r.title}“${r.partial ? " (teilweise)" : ""}`);
      if (!ins && o.status === "pending" && r.status === "no") return void await notify(c, [r.memberId], "Nicht anerkannt", `„${r.title}“${r.note ? ` – ${r.note}` : ""}`);
      return;
    }
    case "redeem": {
      if (ins && r.status === "pending") return void await notify(c, parents(c), "Belohnung einlösen", `${nm(c, r.memberId)} möchte „${r.title}“ (${r.cost} Punkte)`);
      if (!ins && o.status === "pending" && r.status === "ok") return void await notify(c, [r.memberId], "Belohnung freigegeben 🎁", r.title);
      return;
    }
    case "nudges": {
      if (ins) await notify(c, [r.to], "Zahlungs-Erinnerung", `${nm(c, r.from)} erinnert dich: ${eur(r.amount)} bezahlen`);
      return;
    }
    case "expenses": {
      if (r.kind !== "settle") return;
      const to = Object.keys(r.shares || {})[0];
      if (ins && r.status === "pending") return void await notify(c, [to], "Zahlung bitte bestätigen", `${nm(c, r.payer)} hat ${eur(r.amount)} an dich bezahlt${r.payNote ? ` (${r.payNote})` : ""}`);
      if (!ins && o.status === "pending" && (r.status === "ok" || r.status === "no")) return void await notify(c, [r.payer], r.status === "ok" ? "Zahlung bestätigt 👍" : "Zahlung nicht bestätigt", `${nm(c, to)}: ${eur(r.amount)}${r.confirmNote ? ` – ${r.confirmNote}` : ""}`);
      return;
    }
  }
}

// ---------- Alle 5 Minuten ----------
const TYPES: Record<string, string> = { termin: "Termin", geburtstag: "Geburtstag", klassenarbeit: "Klassenarbeit" };
function eventsOn(events: Doc[], members: Doc[], date: string) {
  const all = events.concat(members.filter((m) => m.birthday).map((m) => ({ id: "b-" + m.id, title: "Geburtstag " + m.name, type: "geburtstag", date: m.birthday, yearly: true })) as any);
  return all.filter((e: any) => (e.yearly ? e.date?.slice(5) === date.slice(5) && e.date <= date : e.date === date));
}
export async function onTick() {
  const now = D.now(), b = berlin(now), c = await ctx();
  const [tasks, done, play, events] = await Promise.all([D.load("tasks"), D.load("done"), D.load("play"), D.load("events")]);
  let sent = 0;
  // Aufgaben-Erinnerungen
  for (const t of tasks) {
    if (!t.time || !occurs(t, b.date) || isDone(t, b.date, done)) continue;
    const overdue = t.repeat === "once" && t.due && t.due < b.date;
    const due = (overdue ? [t.time] : slots(t)).filter((s) => { const m = mins(s); return m <= b.min && m > b.min - 10; });
    for (const s of due) {
      if (!(await D.insertOnce("notilog", `task|${t.id}|${b.date}|${s}`, { at: now.getTime() }))) continue;
      const to = t.assignee === "all" ? (kids(c).length ? kids(c) : everyone(c)) : [t.assignee];
      sent += await notify(c, to, "Erinnerung ⏰", `${t.title} (${Number(t.points) || 0} Punkte)${t.photo ? " – mit Foto abhaken" : ""}`, { tag: "task-" + t.id });
    }
  }
  // Spielzeit: 5 Minuten vorher und Ende
  for (const p of play) {
    if (p.status !== "approved" || !p.endAt) continue;
    const left = p.endAt - now.getTime();
    if (left > 0 && left <= 5 * 60e3 && (await D.insertOnce("notilog", `play5|${p.id}`, { at: now.getTime() })))
      sent += await notify(c, [p.kid], "Noch 5 Minuten ⏳", `Deine Spielzeit endet um ${hhmm(p.endAt)} Uhr.`, { tag: "play-" + p.id });
    if (left <= 0 && left > -20 * 60e3 && (await D.insertOnce("notilog", `playend|${p.id}`, { at: now.getTime() }))) {
      sent += await notify(c, [p.kid], "Spielzeit ist um! 🛑", "Bitte jetzt aufhören.", { tag: "play-" + p.id });
      sent += await notify(c, parents(c), "Spielzeit vorbei", `${nm(c, p.kid)}: ${p.minutes} Min ${p.what || ""} sind um.`, { tag: "play-" + p.id, tg: false });
    }
  }
  // Morgens um 7: Tagesübersicht
  if (b.min >= 420 && b.min < 430 && (await D.insertOnce("notilog", `morning|${b.date}`, { at: now.getTime() }))) {
    const today = eventsOn(events, c.members, b.date), tom = eventsOn(events, c.members, addDays(b.date, 1)).filter((e: any) => e.type === "klassenarbeit" || e.type === "geburtstag");
    const lines = today.map((e: any) => `• ${e.time ? e.time + " " : ""}${TYPES[e.type] || "Termin"}: ${e.title}${e.memberId ? " (" + nm(c, e.memberId) + ")" : ""}`)
      .concat(tom.map((e: any) => `• Morgen: ${e.type === "geburtstag" ? e.title : TYPES[e.type] + " " + e.title}${e.memberId && e.type !== "geburtstag" ? " (" + nm(c, e.memberId) + ")" : ""}`));
    if (lines.length) sent += await notify(c, everyone(c), "Guten Morgen ☀️ Heute in der Familie", lines.join("\n"), { tag: "morning" });
  }
  // Abends um 19: offene Prüfungen
  if (b.min >= 1140 && b.min < 1150) {
    const pend = done.filter((d) => d.status === "pending").length;
    if (pend && (await D.insertOnce("notilog", `evening|${b.date}`, { at: now.getTime() })))
      sent += await notify(c, parents(c), "Noch zu prüfen", `${pend} erledigte Aufgabe(n) warten auf dein OK.`, { tag: "review" });
  }
  // Aufräumen: alte Protokoll-Einträge
  if (b.min < 10) for (const l of await D.load("notilog")) if (now.getTime() - (l.at || 0) > 3 * 86400e3) await D.remove("notilog", l.id);
  return sent;
}

// ---------- Telegram-Bot ----------
export async function onTelegram(update: any) {
  const msg = update?.message; if (!msg?.chat) return;
  const chat = msg.chat, text: string = (msg.text || msg.caption || "").trim(), from = msg.from || {};
  const reply = (t: string) => D.tg("sendMessage", { chat_id: chat.id, text: t });
  const code = (text.match(/^\/(?:start|link)\s+(\d{6})$/) || text.match(/^(\d{6})$/))?.[1];
  if (code && chat.type === "private") {
    const link = await D.get("tglink", code);
    if (!link || Date.now() - (link.at || 0) > 30 * 60e3) return void await reply("Dieser Code ist ungültig oder abgelaufen. Erstelle in der App unter „Mein Profil → Telegram verbinden“ einen neuen.");
    await D.merge("members", link.member, { tgChatId: chat.id, tgUserId: from.id });
    await D.remove("tglink", code);
    const m = await D.get("members", link.member);
    return void await reply(`✅ Verbunden mit dem Profil „${m?.name || "?"}“. Ab jetzt bekommst du hier Erinnerungen aus der Familien-App.`);
  }
  if (text.startsWith("/start")) return void await reply("Hallo! 👋 Ich bin der Familien-Bot.\n\nUm mich mit deinem Profil zu verbinden: Öffne die Familien-App → oben rechts dein Profil → „Mein Profil“ → „Telegram verbinden“.\n\nFür eure Familiengruppe: Füge mich der Gruppe hinzu und schreibe dort /familie");
  if (text.startsWith("/familie") && chat.type !== "private") {
    await D.merge("config", "main", { tgGroup: chat.id });
    return void await reply("✅ Diese Gruppe ist jetzt mit der Familien-App verbunden. Nachrichten aus dem App-Chat erscheinen hier – und was ihr hier schreibt, landet im App-Chat.");
  }
  if (text.startsWith("/")) return;
  const cfg = await D.get("config", "main");
  if (cfg?.tgGroup && String(cfg.tgGroup) === String(chat.id) && !from.is_bot && text) {
    const members = await D.load("members"); const m = members.find((x) => String(x.tgUserId) === String(from.id));
    const id = "tg" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    await D.put("chat", id, { by: m ? m.id : "tg", tgName: [from.first_name, from.last_name].filter(Boolean).join(" ") || "Telegram", text: text.slice(0, 4000), at: (msg.date || Math.floor(Date.now() / 1000)) * 1000, src: "tg", thumb: "", hasImg: false });
  }
}

// ---------- Kalender-Abo (ICS) ----------
const ie = (s: string) => String(s || "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");
const cd = (s: string) => s.replace(/-/g, "");
function vev(o: any, stamp: string) {
  const L = ["BEGIN:VEVENT", "UID:" + o.uid + "@familien-app", "DTSTAMP:" + stamp, "SUMMARY:" + ie(o.title)];
  if (o.time) {
    const s = mins(o.time), e = s + (o.dur || 60), ed = e >= 1440 ? addDays(o.date, 1) : o.date;
    L.push(`DTSTART;TZID=${TZ}:${cd(o.date)}T${o.time.replace(":", "")}00`, `DTEND;TZID=${TZ}:${cd(ed)}T${hmStr(e % 1440).replace(":", "")}00`);
  } else L.push("DTSTART;VALUE=DATE:" + cd(o.date), "DTEND;VALUE=DATE:" + cd(addDays(o.date, 1)));
  if (o.rrule) L.push("RRULE:" + o.rrule);
  if (o.desc) L.push("DESCRIPTION:" + ie(o.desc));
  for (const a of o.alarms || []) L.push("BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:" + ie(o.title), "TRIGGER:" + a, "END:VALARM");
  return L.concat("END:VEVENT");
}
export async function buildIcs(who: string) {
  const [members, events, tasks, cfg] = await Promise.all([D.load("members"), D.load("events"), D.load("tasks"), D.get("config", "main")]);
  const nmm = (id: string) => (id === "all" ? "Alle" : members.find((m) => m.id === id)?.name || "?");
  const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z", today = berlin(D.now()).date;
  let L = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Familien-App//DE", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", "X-WR-CALNAME:" + ie(cfg?.name || "Familie"), "X-WR-TIMEZONE:" + TZ, "REFRESH-INTERVAL;VALUE=DURATION:PT1H", "X-PUBLISHED-TTL:PT1H"];
  const all = events.concat(members.filter((m) => m.birthday).map((m) => ({ id: "b-" + m.id, title: "Geburtstag " + m.name, type: "geburtstag", date: m.birthday, yearly: true, memberId: m.id })) as any);
  for (const e of all as any[]) {
    if (who && e.memberId && e.memberId !== who && e.type !== "geburtstag") continue;
    const al = e.type === "geburtstag" ? ["-PT15H", "PT9H"] : e.type === "klassenarbeit" ? (e.time ? ["-P2D", "-P1D"] : ["-PT39H", "-PT15H"]) : e.time ? ["-PT1H"] : ["-PT15H"];
    L = L.concat(vev({ uid: e.id, title: (e.type === "klassenarbeit" ? "Klassenarbeit: " : "") + e.title + (e.memberId && e.type !== "geburtstag" ? " (" + nmm(e.memberId) + ")" : ""), date: e.date, time: e.time, rrule: e.yearly ? "FREQ=YEARLY" : "", alarms: al, desc: e.note }, stamp));
  }
  const by = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
  for (const t of tasks) {
    if (t.active === false || (who && t.assignee !== "all" && t.assignee !== who)) continue;
    let date = today, rr = "";
    if (t.repeat === "daily") rr = "FREQ=DAILY";
    else if (t.repeat === "weekly") { if (!(t.weekdays || []).length) continue; rr = "FREQ=WEEKLY;BYDAY=" + t.weekdays.map((w: number) => by[w]).join(","); while (!t.weekdays.includes(wdOf(date))) date = addDays(date, 1); }
    else { date = t.due && t.due > today ? t.due : today; if (t.every === "day") rr = "FREQ=DAILY;COUNT=7"; }
    (t.time ? slots(t) : ["17:00"]).forEach((tm, i) => { L = L.concat(vev({ uid: "t-" + t.id + "-" + i, title: (i ? "Erinnerung: " : "Aufgabe: ") + t.title + " (" + nmm(t.assignee) + ")", date, time: tm, dur: 5, rrule: rr, alarms: ["PT0M"] }, stamp)); });
  }
  L.push("END:VCALENDAR");
  return L.join("\r\n");
}

// ---------- Einstieg ----------
const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, x-client-info, apikey, content-type", "access-control-allow-methods": "GET,POST,OPTIONS" };
export async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  await loadSecrets();
  const url = new URL(req.url), route = url.searchParams.get("route") || "";
  try {
    if (route === "event" || route === "tick") {
      if (!env("CRON_SECRET") || req.headers.get("x-cron-secret") !== env("CRON_SECRET")) return new Response("forbidden", { status: 403 });
      if (route === "tick") return Response.json({ sent: await onTick() });
      await onEvent(await req.json()); return Response.json({ ok: true });
    }
    if (route === "tg") {
      if (!env("TG_WEBHOOK_SECRET") || req.headers.get("x-telegram-bot-api-secret-token") !== env("TG_WEBHOOK_SECRET")) return new Response("forbidden", { status: 403 });
      await onTelegram(await req.json()); return Response.json({ ok: true });
    }
    if (route === "ics") {
      const key = url.searchParams.get("key") || "";
      if (!env("ICS_KEY") || key !== env("ICS_KEY")) return new Response("forbidden", { status: 403 });
      return new Response(await buildIcs(url.searchParams.get("who") || ""), { headers: { "content-type": "text/calendar; charset=utf-8", "cache-control": "no-cache", ...cors } });
    }
    if (route === "vapid") return Response.json({ key: env("VAPID_PUBLIC") }, { headers: cors });
    return new Response("Familien-App notify ok", { headers: cors });
  } catch (e) {
    console.error(e);
    return new Response("error", { status: 500 });
  }
}

if (!Deno.env.get("NOTIFY_TEST")) { D = realDeps(); Deno.serve(handle); }
