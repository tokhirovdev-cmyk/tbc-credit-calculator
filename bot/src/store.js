// Пользователи бота: профиль, последняя активность, число PDF.
// Если заданы UPSTASH_REDIS_REST_URL и UPSTASH_REDIS_REST_TOKEN — хранится в Upstash Redis (переживает перезапуски).
// Иначе — в файле data/users.json (на бесплатном Render стирается при каждом обновлении).
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const URL_ = process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN;
const SET = 'tbc-bot:users';       // множество id (для рассылки)
const SEEN = 'tbc-bot:seen';       // zset id → время последней активности
const PROF = id => `tbc-bot:u:${id}`; // hash профиля
const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '../data/users.json');

export const storeKind = URL_ && TOKEN ? 'redis' : 'file';

async function redis(...cmd) {
  const r = await fetch(URL_, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify(cmd) });
  const j = await r.json();
  if (j.error) throw new Error(j.error);
  return j.result;
}
async function pipeline(cmds) {
  const r = await fetch(URL_.replace(/\/$/, '') + '/pipeline', { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify(cmds) });
  const j = await r.json();
  if (!Array.isArray(j)) throw new Error(j.error || 'pipeline');
  return j.map(x => x.result);
}

// файловое хранилище: { id: {username, name, lang, first, last, pdf} }
let db = null;
async function load() {
  if (db) return db;
  try {
    const raw = JSON.parse(await fs.readFile(FILE, 'utf8'));
    db = Array.isArray(raw) ? Object.fromEntries(raw.map(id => [String(id), {}])) : raw;
  } catch { db = {}; }
  return db;
}
let writing = Promise.resolve();
function save() {
  writing = writing.then(async () => { await fs.mkdir(path.dirname(FILE), { recursive: true }); await fs.writeFile(FILE, JSON.stringify(db)); }).catch(e => console.error('users.json:', e.message));
  return writing;
}

const touched = new Map(); // id → когда последний раз писали в хранилище (не чаще раза в 10 минут)

/** Запомнить пользователя (from из Telegram или user из initData). */
export async function addUser(u) {
  if (!u?.id) return;
  const id = String(u.id), now = Date.now();
  if (now - (touched.get(id) || 0) < 10 * 60e3) return;
  touched.set(id, now);
  const name = [u.first_name, u.last_name].filter(Boolean).join(' ');
  try {
    if (storeKind === 'redis') {
      await pipeline([
        ['SADD', SET, id],
        ['ZADD', SEEN, String(now), id],
        ['HSET', PROF(id), 'username', u.username || '', 'name', name, 'lang', u.language_code || '', 'last', String(now)],
        ['HSETNX', PROF(id), 'first', String(now)],
      ]);
    } else {
      const d = await load();
      d[id] = { ...d[id], username: u.username || '', name, lang: u.language_code || '', last: now, first: d[id]?.first || now };
      await save();
    }
  } catch (e) { touched.delete(id); console.error('Не удалось сохранить пользователя:', e.message); }
}

/** +1 к счётчику PDF пользователя. */
export async function countPdf(id) {
  id = String(id);
  try {
    if (storeKind === 'redis') await redis('HINCRBY', PROF(id), 'pdf', '1');
    else { const d = await load(); d[id] = { ...d[id], pdf: (d[id]?.pdf || 0) + 1 }; await save(); }
  } catch (e) { console.error('Счётчик PDF:', e.message); }
}

export async function removeUser(id) {
  id = String(id);
  touched.delete(id);
  if (storeKind === 'redis') await pipeline([['SREM', SET, id], ['ZREM', SEEN, id], ['DEL', PROF(id)]]);
  else { const d = await load(); delete d[id]; await save(); }
}

export async function allUsers() {
  if (storeKind === 'redis') return (await redis('SMEMBERS', SET)) || [];
  return Object.keys(await load()).filter(k => !k.startsWith('_'));
}

/** Все пользователи с профилями, сначала самые недавние. */
export async function userList() {
  let list;
  if (storeKind === 'redis') {
    const ids = await allUsers();
    const res = ids.length ? await pipeline(ids.map(id => ['HGETALL', PROF(id)])) : [];
    list = ids.map((id, i) => {
      const a = res[i] || [], o = {};
      for (let j = 0; j < a.length; j += 2) o[a[j]] = a[j + 1];
      return { id, ...o };
    });
  } else {
    list = Object.entries(await load()).filter(([id]) => !id.startsWith('_')).map(([id, o]) => ({ id, ...o }));
  }
  return list
    .map(u => ({ id: u.id, username: u.username || '', name: u.name || '', lang: u.lang || '', first: +u.first || 0, last: +u.last || 0, pdf: +u.pdf || 0 }))
    .sort((a, b) => b.last - a.last);
}

// ---- события (расчёты) и заявки: для статистики и нумерации заявок ----
const EV = 'tbc-bot:ev', LEADS = 'tbc-bot:leads', LEAD_N = 'tbc-bot:lead-n', MAX_EV = 20000;

/** Записать расчёт: {t, kind, loan, months, rate, type, src, lang, uid}. */
export async function logEvent(ev) {
  const e = { t: Date.now(), ...ev };
  try {
    if (storeKind === 'redis') await pipeline([['LPUSH', EV, JSON.stringify(e)], ['LTRIM', EV, '0', String(MAX_EV - 1)]]);
    else { const d = await load(); (d._ev ||= []).unshift(e); d._ev.length = Math.min(d._ev.length, MAX_EV); await save(); }
  } catch (err) { console.error('Событие:', err.message); }
}

const LEAD_MAP = 'tbc-bot:leadmap'; // hash: номер заявки → JSON (заявка со статусом)

/** Сохранить заявку и вернуть её номер. */
export async function saveLead(lead) {
  const l = { t: Date.now(), status: 'new', ...lead };
  if (storeKind === 'redis') {
    const [n] = await pipeline([['INCR', LEAD_N]]);
    l.n = n;
    await redis('HSET', LEAD_MAP, String(n), JSON.stringify(l));
  } else {
    const d = await load();
    d._leadN = (d._leadN || 0) + 1; l.n = d._leadN;
    (d._leadMap ||= {})[l.n] = l;
    await save();
  }
  return l.n;
}

export async function getLead(n) {
  if (storeKind === 'redis') { const v = await redis('HGET', LEAD_MAP, String(n)); return v ? JSON.parse(v) : null; }
  return (await load())._leadMap?.[n] || null;
}

/** Изменить заявку: patch — объект или функция (lead) => объект. */
export async function updateLead(n, patch) {
  const l = await getLead(n);
  if (!l) return null;
  const next = { ...l, ...(typeof patch === 'function' ? patch(l) : patch) };
  if (storeKind === 'redis') await redis('HSET', LEAD_MAP, String(n), JSON.stringify(next));
  else { (await load())._leadMap[n] = next; await save(); }
  return next;
}

/** Простое хранилище настроек (время отчёта и т. п.). */
export async function getKV(key) {
  if (storeKind === 'redis') return redis('GET', 'tbc-bot:kv:' + key);
  return (await load())._kv?.[key] ?? null;
}
export async function setKV(key, val) {
  if (storeKind === 'redis') return redis('SET', 'tbc-bot:kv:' + key, String(val));
  const d = await load(); (d._kv ||= {})[key] = String(val); await save();
}

export async function events() {
  if (storeKind === 'redis') return ((await redis('LRANGE', EV, '0', '-1')) || []).map(s => JSON.parse(s));
  return (await load())._ev || [];
}
/** Все заявки, сначала новые. Заявки из старого списка (до статусов) тоже учитываются. */
export async function leads() {
  let map = {}, old = [];
  if (storeKind === 'redis') {
    const [h, l] = await pipeline([['HGETALL', LEAD_MAP], ['LRANGE', LEADS, '0', '-1']]);
    for (let i = 0; i < (h || []).length; i += 2) map[h[i]] = JSON.parse(h[i + 1]);
    old = (l || []).map(x => JSON.parse(x));
  } else {
    const d = await load();
    map = { ...(d._leadMap || {}) }; old = d._leads || [];
  }
  for (const l of old) if (!map[l.n]) map[l.n] = { status: 'new', ...l };
  return Object.values(map).sort((a, b) => b.t - a.t);
}

/** Обнулить статистику: удаляет расчёты и заявки, нумерация заявок с 1. Список пользователей остаётся (для рассылки), а отсчёт пользователей в статистике идёт с момента сброса. */
export async function resetStats(now = Date.now()) {
  if (storeKind === 'redis') await pipeline([['DEL', EV], ['DEL', LEADS], ['DEL', LEAD_MAP], ['DEL', LEAD_N], ['SET', 'tbc-bot:kv:statsFrom', String(now)]]);
  else { const d = await load(); d._ev = []; d._leads = []; d._leadMap = {}; d._leadN = 0; (d._kv ||= {}).statsFrom = String(now); await save(); }
}
/** Пользователи для статистики: только активные после последнего сброса. */
export async function statUsers() {
  const [list, from] = await Promise.all([userList(), getKV('statsFrom')]);
  return from ? list.filter(u => u.last >= +from) : list;
}
