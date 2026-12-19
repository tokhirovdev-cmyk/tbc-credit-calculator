// Список пользователей бота для рассылки.
// Если заданы UPSTASH_REDIS_REST_URL и UPSTASH_REDIS_REST_TOKEN — хранится в Upstash Redis (переживает перезапуски).
// Иначе — в файле data/users.json (на бесплатном Render стирается при каждом обновлении).
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const URL_ = process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN;
const KEY = 'tbc-bot:users';
const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '../data/users.json');

async function redis(...cmd) {
  const r = await fetch(URL_, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify(cmd) });
  const j = await r.json();
  if (j.error) throw new Error(j.error);
  return j.result;
}

let mem = null;
async function loadFile() {
  if (mem) return mem;
  try { mem = new Set(JSON.parse(await fs.readFile(FILE, 'utf8')).map(String)); } catch { mem = new Set(); }
  return mem;
}
async function saveFile() {
  await fs.mkdir(path.dirname(FILE), { recursive: true });
  await fs.writeFile(FILE, JSON.stringify([...mem]));
}

const seen = new Set(); // не писать в базу на каждое сообщение одного и того же человека
export const storeKind = URL_ && TOKEN ? 'redis' : 'file';

export async function addUser(id) {
  id = String(id);
  if (seen.has(id)) return;
  seen.add(id);
  try {
    if (storeKind === 'redis') await redis('SADD', KEY, id);
    else { (await loadFile()).add(id); await saveFile(); }
  } catch (e) { seen.delete(id); console.error('Не удалось сохранить пользователя:', e.message); }
}

export async function removeUser(id) {
  id = String(id);
  seen.delete(id);
  if (storeKind === 'redis') await redis('SREM', KEY, id);
  else { (await loadFile()).delete(id); await saveFile(); }
}

export async function allUsers() {
  if (storeKind === 'redis') return (await redis('SMEMBERS', KEY)) || [];
  return [...(await loadFile())];
}
