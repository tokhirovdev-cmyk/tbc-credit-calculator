// Telegram-бот кредитного калькулятора.
// 1) Пишете в чат «100 млн 24% 36 мес» — бот присылает график в PDF.
// 2) В мини-приложении кнопка «Скачать график» шлёт параметры на /api/pdf, бот присылает PDF в чат.
import http from 'node:http';
import { Bot, InputFile, InlineKeyboard, webhookCallback } from 'grammy';
import { createHash } from 'node:crypto';
import { normalize, summary, money, term, rateStr, KINDS } from './calc.js';
import { parseMessage } from './parse.js';
import { buildPdf, fileName } from './pdf.js';
import { checkInitData } from './telegram-auth.js';

const TOKEN = process.env.BOT_TOKEN;
if (!TOKEN) { console.error('Нет переменной окружения BOT_TOKEN'); process.exit(1); }
const WEBAPP_URL = process.env.WEBAPP_URL || 'https://tokhirovdev-cmyk.github.io/tbc-credit-calculator/';
const ORIGINS = (process.env.ALLOWED_ORIGINS || 'https://tokhirovdev-cmyk.github.io').split(',').map(s => s.trim());
const PORT = Number(process.env.PORT || 3000);
// На Render адрес сервиса приходит сам в RENDER_EXTERNAL_URL: тогда бот работает через вебхук,
// который будит бесплатный сервер. Без адреса бот сам опрашивает Telegram (long polling).
const PUBLIC_URL = (process.env.WEBHOOK_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/$/, '');
const HOOK_PATH = '/tg/' + createHash('sha256').update(TOKEN).digest('hex').slice(0, 24);

const bot = new Bot(TOKEN);

const HELP = [
  'Напишите сумму, ставку и срок, и я пришлю график платежей в PDF. Например:',
  '',
  '• 100 млн 24% 36 мес',
  '• 50 000 000 26% 3 года дифф',
  '• авто 300 млн взнос 30% 24% 4 года',
  '• ипотека 800 млн взнос 25% 18% 15 лет',
  '',
  '«дифф» — дифференцированный платёж, без него считается аннуитетный.',
  'Или откройте калькулятор кнопкой ниже.',
].join('\n');
const appButton = () => new InlineKeyboard().webApp('Открыть калькулятор', WEBAPP_URL);

function caption(p) {
  const s = summary(p);
  return [
    `${KINDS[p.kind].name}: ${money(p.loan)}, ${rateStr(p.rate)}, ${term(s.rows.length)}`,
    `${p.type === 'ann' ? 'Ежемесячный платёж' : 'Первый платёж'}: ${money(s.first.reg)}`,
    `Переплата: ${money(s.interest)}`,
    `Всего выплат: ${money(s.total)}`,
  ].join('\n');
}

async function sendSchedule(chatId, p) {
  const pdf = await buildPdf(p);
  await bot.api.sendDocument(chatId, new InputFile(pdf, fileName(p)), { caption: caption(p) });
}

bot.command(['start', 'help'], ctx => ctx.reply(HELP, { reply_markup: appButton() }));

bot.on('message:text', async ctx => {
  const { params, missing } = parseMessage(ctx.message.text);
  if (missing.length === 3) return ctx.reply(HELP, { reply_markup: appButton() });
  if (missing.length) return ctx.reply(`Не хватает: ${missing.join(', ')}.\nНапример: 100 млн 24% 36 мес`);
  let p;
  try { p = normalize(params); } catch (e) { return ctx.reply(e.message); }
  await ctx.replyWithChatAction('upload_document');
  await sendSchedule(ctx.chat.id, p);
});

bot.catch(err => console.error('Ошибка бота:', err.error || err));

// HTTP: /api/pdf для мини-приложения и / для проверки, что сервер жив
const cors = (req, res) => {
  const o = req.headers.origin;
  if (o && ORIGINS.includes(o)) { res.setHeader('Access-Control-Allow-Origin', o); res.setHeader('Vary', 'Origin'); }
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
};
const json = (res, code, body) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(body)); };
const onUpdate = PUBLIC_URL ? webhookCallback(bot, 'http') : null;
const recent = new Map(); // простая защита от частых нажатий: не чаще раза в 3 секунды

http.createServer(async (req, res) => {
  cors(req, res);
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  if (onUpdate && req.method === 'POST' && req.url === HOOK_PATH) return onUpdate(req, res);
  if (req.method === 'GET' && req.url === '/') return json(res, 200, { ok: true });
  if (req.method !== 'POST' || req.url !== '/api/pdf') return json(res, 404, { ok: false });
  let body = '';
  for await (const c of req) { body += c; if (body.length > 20000) return json(res, 413, { ok: false }); }
  try {
    const { initData, params } = JSON.parse(body || '{}');
    const user = checkInitData(initData, TOKEN);
    if (!user?.id) return json(res, 401, { ok: false, error: 'Откройте калькулятор из бота в Telegram.' });
    const last = recent.get(user.id) || 0;
    if (Date.now() - last < 3000) return json(res, 429, { ok: false, error: 'Подождите пару секунд.' });
    recent.set(user.id, Date.now());
    const p = normalize(params || {});
    await sendSchedule(user.id, p);
    json(res, 200, { ok: true });
  } catch (e) {
    console.error('Ошибка /api/pdf:', e);
    const msg = /chat not found|bot was blocked|Forbidden/i.test(String(e?.description || e?.message))
      ? 'Сначала нажмите «Старт» в чате с ботом.' : (e instanceof Error && e.message.length < 80 ? e.message : 'Не удалось отправить PDF.');
    json(res, 400, { ok: false, error: msg });
  }
}).listen(PORT, () => console.log(`HTTP на порту ${PORT}`));

if (PUBLIC_URL) {
  await bot.init();
  await bot.api.setWebhook(PUBLIC_URL + HOOK_PATH, { drop_pending_updates: false });
  console.log(`Бот @${bot.botInfo.username} запущен, вебхук ${PUBLIC_URL}/tg/…`);
} else {
  bot.start({ onStart: me => console.log(`Бот @${me.username} запущен (long polling)`) });
}
