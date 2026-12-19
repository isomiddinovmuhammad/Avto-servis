// AvtoServis API (Vercel serverless funksiyasi) — baza: Upstash Redis (REST).
// Barcha so'rovlar: POST /api  {op: "...", ...maydonlar}
const crypto = require("crypto");

const RURL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const RTOK = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
const POSTS = 2, OPEN = 540, CLOSE = 1080, MAX_PLANNED = 5;
const SVC = [["Moy almashtirish", 30], ["Kompyuter diagnostikasi", 45], ["Tormoz kolodkalari", 60], ["Gʻildirak balansirovkasi", 40], ["Texnik koʻrik", 90]];
const SESSION_SEC = 7 * 24 * 3600;

/* ---------- Redis (Upstash REST) ---------- */
async function rc(args) {
  const r = await fetch(RURL, { method: "POST", headers: { Authorization: "Bearer " + RTOK }, body: JSON.stringify(args) });
  const j = await r.json();
  if (j.error) throw new Error(j.error);
  return j.result;
}
async function pipe(list) {
  const r = await fetch(RURL + "/pipeline", { method: "POST", headers: { Authorization: "Bearer " + RTOK }, body: JSON.stringify(list) });
  const j = await r.json();
  return j.map((x) => { if (x.error) throw new Error(x.error); return x.result; });
}
function pairs(a) {
  if (!a) return {};
  if (!Array.isArray(a)) return a;
  const o = {};
  for (let i = 0; i < a.length; i += 2) o[a[i]] = a[i + 1];
  return o;
}

/* ---------- yordamchilar ---------- */
class Err extends Error { constructor(code, msg, extra) { super(msg); this.code = code; this.extra = extra || {}; } }
const hm = (m) => ("0" + Math.floor(m / 60)).slice(-2) + ":" + ("0" + (m % 60)).slice(-2);
function tashkentToday() { return new Date(Date.now() + 5 * 3600 * 1000).toISOString().slice(0, 10); }
function addDays(iso, n) { return new Date(new Date(iso + "T00:00:00Z").getTime() + n * 864e5).toISOString().slice(0, 10); }
function hashPw(pw, salt) { return crypto.scryptSync(pw, salt, 32).toString("hex"); }
function makePw(pw) { const salt = crypto.randomBytes(16).toString("hex"); return { salt, h: hashPw(pw, salt) }; }
function checkPw(pw, u) {
  const a = Buffer.from(hashPw(pw, u.salt), "hex"), b = Buffer.from(u.h, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const pub = (u) => ({ u: u.u, role: u.role, name: u.name, phone: u.phone || "" });
const normPlate = (p) => String(p || "").toUpperCase().replace(/\s/g, "");
function normPhone(p) { let d = String(p || "").replace(/\D/g, ""); if (d.length === 9) d = "998" + d; return d; }
const str = (v, max) => String(v == null ? "" : v).trim().slice(0, max);

async function seedAdmin() {
  if (await rc(["HEXISTS", "users", "admin"])) return;
  const pw = makePw(process.env.ADMIN_PASSWORD || "admin123");
  const u = { u: "admin", role: "admin", name: "Administrator", phone: "", ...pw };
  await rc(["HSETNX", "users", "admin", JSON.stringify(u)]);
}
async function getUser(login) {
  const j = await rc(["HGET", "users", login]);
  return j ? JSON.parse(j) : null;
}
async function auth(req, role) {
  const m = /^Bearer ([a-f0-9]{48})$/.exec(req.headers.authorization || "");
  if (!m) throw new Err(401, "Tizimga kiring.");
  const login = await rc(["GET", "sess:" + m[1]]);
  const u = login && (await getUser(login));
  if (!u) throw new Err(401, "Sessiya tugagan. Qayta kiring.");
  if (role && u.role !== role) throw new Err(403, "Bu amal uchun ruxsat yo‘q.");
  return u;
}
async function limit(key, cap, sec) {
  const n = await rc(["INCR", key]);
  if (n === 1) await rc(["EXPIRE", key, sec]);
  if (n > cap) throw new Err(429, "Juda ko‘p urinish. Birozdan keyin qayta urinib ko‘ring.");
}
const ipOf = (req) => (String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "?");

function checkDate(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "")) throw new Err(400, "Sana noto‘g‘ri.");
  const t = tashkentToday();
  if (date < t || date > addDays(t, 14)) throw new Err(400, "Bu sanaga yozilib bo‘lmaydi.");
  if (new Date(date + "T00:00:00Z").getUTCDay() === 0) throw new Err(400, "Yakshanba — dam olish kuni.");
}
function checkSvc(svc) {
  if (!Number.isInteger(svc) || svc < 0 || svc >= SVC.length) throw new Err(400, "Xizmat turi noto‘g‘ri.");
  return SVC[svc][1];
}
function freeMap(entries, dur) {
  const out = {};
  const list = Object.values(entries).map((v) => v.split(":").map(Number));
  for (let s = OPEN; s < CLOSE; s += 30) {
    const used = list.filter(([bs, bd]) => bs < s + dur && s < bs + bd).length;
    out[s] = Math.max(0, POSTS - used);
  }
  return out;
}
async function dayFree(date, dur) {
  return freeMap(pairs(await rc(["HGETALL", "day:" + date])), dur);
}
const fits = (s, dur) => s + dur <= CLOSE;
function suggest(free, start, dur) {
  return Object.keys(free).map(Number).filter((s) => fits(s, dur) && free[s] > 0)
    .sort((a, b) => Math.abs(a - start) - Math.abs(b - start)).slice(0, 2).sort((a, b) => a - b);
}
async function getBooking(id) {
  const j = await rc(["HGET", "bookings", id]);
  return j ? JSON.parse(j) : null;
}
async function closeBooking(b, status, km) {
  b.status = status; if (km) b.km = km;
  await pipe([["HSET", "bookings", b.id, JSON.stringify(b)], ["HDEL", "day:" + b.date, b.id], ["SREM", "uplan:" + b.owner, b.id]]);
}

const BOOK_LUA = `
local es=redis.call('HGETALL',KEYS[1]); local s=tonumber(ARGV[1]); local d=tonumber(ARGV[2]); local c=0
for i=1,#es,2 do
  local bs,bd=string.match(es[i+1],'(%d+):(%d+)'); bs=tonumber(bs); bd=tonumber(bd)
  if bs<s+d and s<bs+bd then c=c+1 end
end
if c>=tonumber(ARGV[3]) then return 0 end
local n=redis.call('INCR',KEYS[3]); local id='AS-'..(1000+n)
local js=string.gsub(ARGV[4],'__ID__',id)
redis.call('HSET',KEYS[1],id,ARGV[1]..':'..ARGV[2])
redis.call('HSET',KEYS[2],id,js)
redis.call('SADD',KEYS[4],id); redis.call('SADD',KEYS[5],id)
return id`;

async function sendSms(phone, text) {
  const email = process.env.ESKIZ_EMAIL, password = process.env.ESKIZ_PASSWORD;
  if (!email || !password) return "none";
  try {
    const login = async () => {
      const r = await fetch("https://notify.eskiz.uz/api/auth/login", { method: "POST", body: new URLSearchParams({ email, password }), signal: AbortSignal.timeout(6000) });
      const j = await r.json(); const t = j.data.token;
      await rc(["SET", "eskiz:tok", t, "EX", 2000000]); return t;
    };
    const send = (t) => fetch("https://notify.eskiz.uz/api/message/sms/send", {
      method: "POST", headers: { Authorization: "Bearer " + t },
      body: new URLSearchParams({ mobile_phone: phone, message: text, from: process.env.ESKIZ_FROM || "4546" }), signal: AbortSignal.timeout(6000) });
    let tok = (await rc(["GET", "eskiz:tok"])) || (await login());
    let r = await send(tok);
    if (r.status === 401) { tok = await login(); r = await send(tok); }
    return r.ok ? "ok" : "err";
  } catch (e) { return "err"; }
}

/* ---------- amallar ---------- */
const ops = {
  async avail(b) {
    checkDate(b.date); const dur = checkSvc(b.svc);
    return { ok: true, slots: await dayFree(b.date, dur) };
  },
  async register(b, req) {
    await limit("rl:reg:" + ipOf(req), 10, 3600);
    const name = str(b.name, 60), login = str(b.login, 20).toLowerCase(), pw = String(b.password || "").trim(), phone = normPhone(b.phone);
    if (name.length < 3) throw new Err(400, "Ism va familiyani kiriting.", { field: "rn" });
    if (!/^998\d{9}$/.test(phone)) throw new Err(400, "Telefon raqamini +998 90 123 45 67 ko‘rinishida kiriting.", { field: "rph" });
    if (!/^[\p{L}\d_.\-]{3,20}$/u.test(login)) throw new Err(400, "Login 3–20 belgidan iborat bo‘lsin: harf, raqam yoki _ . - (bo‘sh joysiz).", { field: "ru" });
    if (pw.length < 4 || pw.length > 64) throw new Err(400, "Parol kamida 4 belgidan iborat bo‘lsin.", { field: "rp" });
    const u = { u: login, role: "client", name, phone: "+" + phone, ...makePw(pw) };
    if (!(await rc(["HSETNX", "users", login, JSON.stringify(u)]))) throw new Err(409, "Bu login band. Boshqa login tanlang.", { field: "ru" });
    return { ok: true, token: await newSession(login), user: pub(u) };
  },
  async login(b, req) {
    const login = str(b.login, 20).toLowerCase(), pw = String(b.password || "").trim();
    if (!login) throw new Err(400, "Loginni kiriting.", { field: b.admin ? "au" : "lu" });
    if (!pw) throw new Err(400, "Parolni kiriting.", { field: b.admin ? "ap" : "lp" });
    await limit("rl:ip:" + ipOf(req), 20, 60);
    await limit("rl:lg:" + login, 5, 60);
    const u = await getUser(login);
    if (!u || !checkPw(pw, u)) throw new Err(401, "Login yoki parol noto‘g‘ri. Parolni qayta kiriting.", { field: b.admin ? "ap" : "lp", clear: true });
    if (b.admin && u.role !== "admin") throw new Err(403, "Bu hisob administrator emas. “Kirish” bo‘limidan foydalaning.", { field: "au" });
    if (!b.admin && u.role === "admin") throw new Err(403, "Administratorlar “Administrator” bo‘limidan kirishi kerak.", { field: "lu" });
    await rc(["DEL", "rl:lg:" + login]);
    return { ok: true, token: await newSession(login), user: pub(u) };
  },
  async me(b, req) { return { ok: true, user: pub(await auth(req)) }; },
  async logout(b, req) {
    const m = /^Bearer ([a-f0-9]{48})$/.exec(req.headers.authorization || "");
    if (m) await rc(["DEL", "sess:" + m[1]]);
    return { ok: true };
  },
  async book(b, req) {
    const u = await auth(req, "client");
    checkDate(b.date); const dur = checkSvc(b.svc);
    const start = Number(b.start);
    if (!Number.isInteger(start) || start < OPEN || start >= CLOSE || start % 30) throw new Err(400, "Vaqt noto‘g‘ri.");
    const plate = normPlate(b.plate), phone = normPhone(b.phone), model = str(b.model, 40) || "—";
    if (!/^(\d{2}[A-Z]\d{3}[A-Z]{2}|\d{5}[A-Z]{3})$/.test(plate)) throw new Err(400, "Avtomobil raqamini 01 A 777 AA ko‘rinishida kiriting.", { field: "pl" });
    if (!/^998\d{9}$/.test(phone)) throw new Err(400, "Telefon raqamini +998 90 123 45 67 ko‘rinishida kiriting.", { field: "ph" });
    await limit("rl:bk:" + u.u, 20, 3600);
    if ((await rc(["SCARD", "uplan:" + u.u])) >= MAX_PLANNED) throw new Err(400, "Sizda " + MAX_PLANNED + " ta kutilayotgan bandlov bor. Yangisini yozishdan oldin biri bajarilishi yoki bekor qilinishi kerak.");
    const reject = async (why) => ({ ok: false, rejected: true, why, suggest: suggest(await dayFree(b.date, dur), start, dur) });
    if (!fits(start, dur)) return reject("Xizmat davomiyligi (" + dur + " daqiqa) ish vaqti tugashidan (18:00) oshib ketadi.");
    const rec = { id: "__ID__", date: b.date, start, svc: b.svc, plate, model, phone: "+" + phone, owner: u.u, status: "Rejalashtirilgan", created: Date.now() };
    const id = await rc(["EVAL", BOOK_LUA, "5", "day:" + b.date, "bookings", "bk:seq", "ubk:" + u.u, "uplan:" + u.u, String(start), String(dur), String(POSTS), JSON.stringify(rec)]);
    if (id === 0) return reject(hm(start) + " vaqtida barcha ish oʻrinlari band.");
    rec.id = id;
    const text = (process.env.SMS_TEMPLATE || "AvtoServis: {date} soat {time} ga yozilishingiz tasdiqlandi. Bandlov N{id}.")
      .replace("{date}", b.date.split("-").reverse().join(".")).replace("{time}", hm(start)).replace("{id}", id.split("-")[1]);
    const sms = await sendSms(phone, text);
    return { ok: true, booking: rec, sms };
  },
  async my(b, req) {
    const u = await auth(req, "client");
    const ids = await rc(["SMEMBERS", "ubk:" + u.u]);
    const raw = ids.length ? await rc(["HMGET", "bookings", ...ids]) : [];
    return { ok: true, bookings: raw.filter(Boolean).map(JSON.parse) };
  },
  async cancelMine(b, req) {
    const u = await auth(req, "client");
    const bk = await getBooking(String(b.id || ""));
    if (!bk || bk.owner !== u.u) throw new Err(404, "Bandlov topilmadi.");
    if (bk.status !== "Rejalashtirilgan") throw new Err(400, "Bu bandlovni bekor qilib bo‘lmaydi.");
    await closeBooking(bk, "Bekor qilindi");
    return { ok: true };
  },
  async admin(b, req) {
    await auth(req, "admin");
    const [bk, us] = await pipe([["HGETALL", "bookings"], ["HGETALL", "users"]]);
    return { ok: true, bookings: Object.values(pairs(bk)).map(JSON.parse), users: Object.values(pairs(us)).map((j) => pub(JSON.parse(j))) };
  },
  async status(b, req) {
    await auth(req, "admin");
    const bk = await getBooking(String(b.id || ""));
    if (!bk) throw new Err(404, "Bandlov topilmadi.");
    if (bk.status !== "Rejalashtirilgan") throw new Err(400, "Bandlov holati allaqachon o‘zgargan.");
    if (!["Bajarildi", "Bekor qilindi"].includes(b.status)) throw new Err(400, "Holat noto‘g‘ri.");
    const km = parseInt(b.km, 10);
    await closeBooking(bk, b.status, km > 0 && km < 5e6 ? km : 0);
    return { ok: true };
  },
  async setpw(b, req) {
    await auth(req, "admin");
    const u = await getUser(str(b.login, 20).toLowerCase());
    if (!u || u.role !== "client") throw new Err(404, "Mijoz topilmadi.");
    const pw = String(b.password || "").trim();
    if (pw.length < 4 || pw.length > 64) throw new Err(400, "Yangi parol kamida 4 belgidan iborat bo‘lsin.");
    Object.assign(u, makePw(pw));
    await rc(["HSET", "users", u.u, JSON.stringify(u)]);
    return { ok: true, name: u.name };
  },
  async deluser(b, req) {
    await auth(req, "admin");
    const u = await getUser(str(b.login, 20).toLowerCase());
    if (!u || u.role !== "client") throw new Err(404, "Mijoz topilmadi.");
    const ids = await rc(["SMEMBERS", "ubk:" + u.u]);
    for (const id of ids) {
      const bk = await getBooking(id);
      if (!bk) continue;
      if (bk.status === "Rejalashtirilgan") await closeBooking(bk, "Bekor qilindi");
      bk.owner = ""; await rc(["HSET", "bookings", id, JSON.stringify(bk)]);
    }
    await pipe([["HDEL", "users", u.u], ["DEL", "ubk:" + u.u], ["DEL", "uplan:" + u.u]]);
    return { ok: true, name: u.name };
  },
};
async function newSession(login) {
  const t = crypto.randomBytes(24).toString("hex");
  await rc(["SET", "sess:" + t, login, "EX", SESSION_SEC]);
  return t;
}

let seeded = null;
module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    if (req.method !== "POST") throw new Err(405, "Faqat POST.");
    if (!RURL || !RTOK) throw new Err(500, "Baza ulanmagan: Vercelda Upstash Redis ni loyihaga ulang (README.md ga qarang).");
    let b = req.body; if (typeof b === "string") b = JSON.parse(b || "{}");
    b = b || {};
    const fn = ops[b.op];
    if (!fn) throw new Err(400, "Noma’lum amal.");
    seeded = seeded || seedAdmin().catch((e) => { seeded = null; throw e; });
    await seeded;
    const out = await fn(b, req);
    res.status(200).json(out);
  } catch (e) {
    if (e instanceof Err) return res.status(e.code).json({ ok: false, error: e.message, ...e.extra });
    console.error(e);
    res.status(500).json({ ok: false, error: "Server xatosi. Birozdan keyin qayta urinib ko‘ring." });
  }
};
