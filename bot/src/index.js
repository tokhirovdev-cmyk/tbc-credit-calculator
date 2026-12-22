// Telegram-бот кредитного калькулятора.
// 1) Пишете в чат «100 млн 24% 36 мес» — бот присылает график в PDF.
// 2) В мини-приложении кнопка «Скачать график» шлёт параметры на /api/pdf, бот присылает PDF в чат.
import http from 'node:http';
import { Bot, InputFile, InlineKeyboard, webhookCallback } from 'grammy';
import { createHash } from 'node:crypto';
import { normalize, summary, money, term, rateStr, KINDS, L } from './calc.js';
import { parseMessage } from './parse.js';
import { buildPdf, fileName } from './pdf.js';
import { checkInitData } from './telegram-auth.js';
import { addUser, removeUser, allUsers, userList, countPdf, storeKind, logEvent, events, leads, getKV, setKV, resetStats, statUsers } from './store.js';
import { setupLeads, leadButton } from './leads.js';
import { buildStats } from './stats.js';
import { buildReport, periodFor, dayStart } from './report.js';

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
const langs = new Map(); // язык, выбранный пользователем командой /ru или /uz
const ADMINS = new Set((process.env.ADMIN_IDS || '').split(',').map(s => s.trim()).filter(Boolean));

// запоминаем каждого, кто пишет боту, чтобы потом можно было сделать рассылку
bot.use(async (ctx, next) => { if (ctx.from?.id && !ctx.from.is_bot) addUser(ctx.from); await next(); });

// заявки уходят в группу менеджеров (LEADS_CHAT_ID), без неё — администраторам в личку
const LEADS_CHAT = process.env.LEADS_CHAT_ID || '';
// заявки, статусы и напоминания; выключены, пока бот работает только как калькулятор (LEADS_ENABLED=1 — включить)
const LEADS_ON = /^(1|true|yes|on)$/i.test(process.env.LEADS_ENABLED || '');
const userLangEarly = ctx => langs.get(ctx.from?.id) || (String(ctx.from?.language_code || '').startsWith('uz') ? 'uz' : 'ru');
let leadsApi;

const HELP = {
  ru: [
    'Калькулятор бизнес-кредитов TBC Bank. Напишите сумму и срок, а ставку при желании, и я пришлю график платежей в PDF.',
    '',
    'TBC Бизнес без залога: от 10 до 600 млн сум, 29–38%, от 3 до 36 месяцев.',
    'TBC Бизнес под залог: до 12 млрд сум, 22–28%, до 84 месяцев.',
    '',
    'Например:',
    '• 300 млн 30% 24 мес',
    '• без залога 100 млн 12 мес',
    '• залог 2 млрд 24% 5 лет дифф',
    '',
    'Без ставки возьму минимальную по продукту. «дифф» — дифференцированный платёж. Или откройте калькулятор кнопкой ниже.',
  ].join('\n'),
  uz: [
    'TBC Bank biznes kreditlari kalkulyatori. Summa va muddatni, xohlasangiz stavkani yozing, men to‘lovlar jadvalini PDF formatida yuboraman.',
    '',
    'TBC Biznes ta’minotsiz: 10 mln dan 600 mln so‘mgacha, 29–38%, 3 oydan 36 oygacha.',
    'TBC Biznes garovli: 12 mlrd so‘mgacha, 22–28%, 84 oygacha.',
    '',
    'Masalan:',
    '• 300 mln 30% 24 oy',
    '• ta’minotsiz 100 mln 12 oy',
    '• garov 2 mlrd 24% 5 yil diff',
    '',
    'Stavka yozilmasa, mahsulotning eng past stavkasi olinadi. «diff» — differensial to‘lov. Yoki quyidagi tugma orqali kalkulyatorni oching.',
  ].join('\n'),
};
const MISSING = {
  amount: { ru: 'сумму', uz: 'summa' },
  rate: { ru: 'ставку в %', uz: 'stavka (%)' },
  term: { ru: 'срок', uz: 'muddat' },
};

// язык пользователя: выбранный командой /ru или /uz, иначе язык Telegram
const userLang = userLangEarly;

const keyboard = lang => new InlineKeyboard()
  .webApp(L(lang, 'Открыть калькулятор', 'Kalkulyatorni ochish'), WEBAPP_URL).row()
  .text('Русский', 'lang:ru').text('O‘zbekcha', 'lang:uz');

function caption(p) {
  const s = summary(p), lg = p.lang;
  return [
    `${KINDS[p.kind].name[lg]}: ${money(p.loan, lg)}, ${rateStr(p.rate)}, ${term(s.rows.length, lg)}`,
    `${p.type === 'ann' ? L(lg, 'Ежемесячный платёж', 'Oylik to‘lov') : L(lg, 'Первый платёж', 'Birinchi to‘lov')}: ${money(s.first.reg, lg)}`,
    `${L(lg, 'Переплата', 'Ortiqcha to‘lov')}: ${money(s.interest, lg)}`,
    `${L(lg, 'Всего выплат', 'Jami to‘lovlar')}: ${money(s.total, lg)}`,
  ].join('\n');
}

async function sendSchedule(chatId, p, src = 'chat') {
  const pdf = await buildPdf(p);
  await bot.api.sendDocument(chatId, new InputFile(pdf, fileName(p)), { caption: caption(p), ...(LEADS_ON ? { reply_markup: leadButton(p, p.lang) } : {}) });
  countPdf(chatId);
  logEvent({ kind: p.kind, loan: p.loan, months: p.months, rate: p.rate, type: p.type, src, lang: p.lang, uid: chatId });
}

// Текст рассылки об обновлении (два языка в одном сообщении)
const ANNOUNCE = [
  '🔄 <b>Бот обновлён!</b>',
  'Теперь калькулятор полностью для бизнеса TBC Bank: рассчитайте кредит и получите готовый график платежей в PDF.',
  '',
  '💼 <b>TBC Бизнес без залога</b>: от 10 до 600 млн сум, 29–38%, от 3 до 36 месяцев',
  '🏦 <b>TBC Бизнес под залог</b>: до 12 млрд сум, 22–28%, до 84 месяцев',
  '',
  'Чтобы обновить бота, нажмите /start',
  '',
  '—',
  '',
  '🔄 <b>Bot yangilandi!</b>',
  'Endi kalkulyator to‘liq TBC Bank biznes kreditlari uchun: kreditni hisoblang va tayyor to‘lov jadvalini PDF formatida oling.',
  '',
  '💼 <b>TBC Biznes ta’minotsiz</b>: 10 mln dan 600 mln so‘mgacha, 29–38%, 3 oydan 36 oygacha',
  '🏦 <b>TBC Biznes garovli</b>: 12 mlrd so‘mgacha, 22–28%, 84 oygacha',
  '',
  'Botni yangilash uchun /start ni bosing',
].join('\n');

const isAdmin = ctx => ADMINS.has(String(ctx.from?.id));
if (LEADS_ON) leadsApi = setupLeads(bot, { leadsChat: LEADS_CHAT, admins: ADMINS, userLang });
else {
  // старые кнопки заявок под прежними PDF и команды заявок, пока заявки выключены
  const off = ctx => L(userLang(ctx), 'Заявки через бота сейчас не принимаются. Бот работает как кредитный калькулятор.', 'Hozircha bot orqali arizalar qabul qilinmaydi. Bot kredit kalkulyatori sifatida ishlaydi.');
  bot.command(['ariza', 'zayavka', 'lead', 'cancel'], ctx => ctx.reply(off(ctx)));
  bot.callbackQuery(/^(app:|ls:|lead:|et:|reg:)/, ctx => ctx.answerCallbackQuery({ text: off(ctx), show_alert: true }));
}

// /chatid — узнать id группы для LEADS_CHAT_ID (добавьте бота в группу и отправьте там /chatid)
bot.command('chatid', ctx => (isAdmin(ctx) ? ctx.reply(`Chat ID: <code>${ctx.chat.id}</code>`, { parse_mode: 'HTML' }) : undefined));

// отчёт: каждый день в REPORT_TIME (по умолчанию 09:00 по Ташкенту) за вчера — в группу заявок и админам;
// /report — в любой момент: /report (сегодня), /report вчера|kecha, /report 7; /reporttime 09:00 — сменить время
async function reportText(arg, now = Date.now()) {
  const [ev, ld, us] = await Promise.all([events(), leads(), statUsers()]);
  return buildReport({ events: ev, leads: ld, users: us, now, ...periodFor(arg, now) });
}
bot.command('report', async ctx => {
  if (!isAdmin(ctx)) return ctx.reply('Эта команда только для администратора. / Bu buyruq faqat administrator uchun.');
  await ctx.reply(await reportText(ctx.match), { parse_mode: 'HTML' });
});
bot.command('reporttime', async ctx => {
  if (!isAdmin(ctx)) return;
  const m = String(ctx.match || '').match(/^(\d{1,2})[:.](\d{2})$/);
  if (!m || +m[1] > 23 || +m[2] > 59) return ctx.reply(`Сейчас отчёт приходит в ${(await getKV('reportTime')) || '09:00'}. Чтобы изменить: /reporttime 09:00`);
  const v = `${m[1].padStart(2, '0')}:${m[2]}`;
  await setKV('reportTime', v);
  return ctx.reply(`Готово: ежедневный отчёт будет приходить в ${v} по Ташкенту. / Hisobot har kuni ${v} da keladi.`);
});
async function dailyReport(now = Date.now()) {
  const t = new Date(now + 5 * 3600e3), hhmm = `${String(t.getUTCHours()).padStart(2, '0')}:${String(t.getUTCMinutes()).padStart(2, '0')}`;
  const when = (await getKV('reportTime')) || process.env.REPORT_TIME || '09:00';
  const today = String(dayStart(now));
  if (hhmm < when || (await getKV('reportSent')) === today) return;
  await setKV('reportSent', today);
  const text = await reportText('вчера', now);
  const targets = new Set([...(LEADS_ON && LEADS_CHAT ? [LEADS_CHAT] : []), ...ADMINS]);
  for (const chat of targets) await bot.api.sendMessage(chat, text, { parse_mode: 'HTML' }).catch(e => console.error('Отчёт', chat, e.description || e.message));
}
// раз в минуту: напоминания по заявкам и ежедневный отчёт (сервер не спит благодаря пингу каждые 5 минут)
setInterval(() => { leadsApi?.tick().catch(e => console.error('tick', e)); dailyReport().catch(e => console.error('report', e)); }, 60e3);

// /stats — статистика для администратора
bot.command('stats', async ctx => {
  if (!isAdmin(ctx)) return ctx.reply('Эта команда только для администратора. / Bu buyruq faqat administrator uchun.');
  const [ev, ld, us] = await Promise.all([events(), leads(), statUsers()]);
  await ctx.reply(buildStats({ events: ev, leads: ld, users: us }), { parse_mode: 'HTML' });
});
// /resetstats — обнулить статистику и отчёты (с подтверждением)
bot.command('resetstats', async ctx => {
  if (!isAdmin(ctx)) return ctx.reply('Эта команда только для администратора. / Bu buyruq faqat administrator uchun.');
  return ctx.reply('⚠️ Удалить все расчёты и заявки и начать статистику и отчёты с нуля? Нумерация заявок начнётся с №1. Список пользователей для рассылки останется.\n\n⚠️ Barcha hisoblar va arizalar o‘chirilib, statistika noldan boshlansinmi? Foydalanuvchilar ro‘yxati saqlanadi.', {
    reply_markup: new InlineKeyboard().text('🗑 Да, обнулить / Ha', 'rs:go').text('Отмена / Bekor', 'rs:no'),
  });
});
bot.callbackQuery('rs:no', async ctx => { await ctx.answerCallbackQuery(); await ctx.editMessageText('Отменено. / Bekor qilindi.'); });
bot.callbackQuery('rs:go', async ctx => {
  if (!isAdmin(ctx)) return ctx.answerCallbackQuery();
  await ctx.answerCallbackQuery('OK');
  // удалить карточки заявок и напоминания, которые бот отправил в группу и админам
  const old = (await leads()).flatMap(l => [...(l.msgs || []), ...(l.rmsg ? [l.rmsg] : [])]);
  let del = 0;
  for (const m of old) if (await bot.api.deleteMessage(m.chat, m.id).then(() => true, () => false)) del++;
  await resetStats();
  const left = old.length - del;
  await ctx.editMessageText(`✅ Статистика обнулена, отчёты считаются с этого момента. Удалено сообщений с заявками: ${del}.` + (left ? ` Не удалось удалить ${left} (Telegram позволяет боту удалять только сообщения младше 48 часов) — удалите их вручную.` : '') +
    `\n\n✅ Statistika tozalandi. O‘chirilgan ariza xabarlari: ${del}.` + (left ? ` ${left} tasini o‘chirib bo‘lmadi (bot faqat 48 soatdan yangi xabarlarni o‘chira oladi), ularni qo‘lda o‘chiring.` : ''));
});
const pending = new Map(); // админ → текст, ожидающий подтверждения

bot.command('myid', ctx => ctx.reply(`Ваш Telegram ID / Sizning Telegram ID: <code>${ctx.from.id}</code>`, { parse_mode: 'HTML' }));

// /broadcast — разослать объявление об обновлении; /broadcast текст — разослать свой текст
bot.command('broadcast', async ctx => {
  if (!isAdmin(ctx)) return ctx.reply('Эта команда только для администратора. / Bu buyruq faqat administrator uchun.');
  const custom = ctx.match?.trim();
  const text = custom ? custom.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]) : ANNOUNCE;
  const users = await allUsers();
  pending.set(ctx.from.id, text);
  await ctx.reply(text, { parse_mode: 'HTML' });
  return ctx.reply(`Вот так будет выглядеть сообщение. Отправить его ${users.length} пользователям?\nХранилище: ${storeKind === 'redis' ? 'Upstash Redis' : 'файл на сервере (сбрасывается при обновлении)'}`, {
    reply_markup: new InlineKeyboard().text(`Отправить (${users.length})`, 'bc:go').text('Отмена', 'bc:no'),
  });
});

bot.callbackQuery('bc:no', async ctx => { pending.delete(ctx.from.id); await ctx.answerCallbackQuery('Отменено'); await ctx.editMessageText('Рассылка отменена.'); });

bot.callbackQuery('bc:go', async ctx => {
  if (!isAdmin(ctx)) return ctx.answerCallbackQuery();
  const text = pending.get(ctx.from.id);
  if (!text) return ctx.answerCallbackQuery('Нет сообщения: отправьте /broadcast ещё раз');
  pending.delete(ctx.from.id);
  await ctx.answerCallbackQuery('Отправляю…');
  await ctx.editMessageText('Рассылка идёт…');
  const users = await allUsers();
  let ok = 0, gone = 0, failed = 0;
  for (const id of users) {
    try { await bot.api.sendMessage(id, text, { parse_mode: 'HTML' }); ok++; }
    catch (e) {
      const code = e?.error_code;
      if (code === 403 || /chat not found|blocked|deactivated/i.test(String(e?.description))) { gone++; await removeUser(id).catch(() => {}); }
      else if (code === 429) { await new Promise(r => setTimeout(r, (e.parameters?.retry_after || 3) * 1000)); try { await bot.api.sendMessage(id, text, { parse_mode: 'HTML' }); ok++; } catch { failed++; } }
      else failed++;
    }
    await new Promise(r => setTimeout(r, 40)); // не больше ~25 сообщений в секунду
  }
  await ctx.reply(`Рассылка завершена.\nДоставлено: ${ok}\nЗаблокировали бота: ${gone}\nОшибки: ${failed}`);
});

// /users — активные пользователи: сводка, последние 30 в сообщении и полный список файлом CSV
const tz = ts => { const d = new Date(ts + 5 * 3600e3), p = n => String(n).padStart(2, '0'); return `${p(d.getUTCDate())}.${p(d.getUTCMonth() + 1)}.${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`; };
const escH = s => String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
bot.command('users', async ctx => {
  if (!isAdmin(ctx)) return ctx.reply('Эта команда только для администратора. / Bu buyruq faqat administrator uchun.');
  const list = await userList(), now = Date.now();
  const act = days => list.filter(u => now - u.last < days * 864e5).length;
  const head = [
    `👥 <b>Пользователи / Foydalanuvchilar: ${list.length}</b>`,
    `Активны за сутки / 1 kunda: <b>${act(1)}</b>`,
    `За 7 дней / 7 kunda: <b>${act(7)}</b>`,
    `За 30 дней / 30 kunda: <b>${act(30)}</b>`,
    `PDF всего / jami: <b>${list.reduce((a, u) => a + u.pdf, 0)}</b>`,
    storeKind === 'redis' ? '' : '⚠️ Хранилище — файл, сбрасывается при обновлении. Подключите Upstash Redis.',
  ].filter(Boolean);
  const rows = list.slice(0, 30).map((u, i) =>
    `${i + 1}. ${u.username ? '@' + escH(u.username) : `<a href="tg://user?id=${u.id}">${escH(u.name || u.id)}</a>`}${u.username && u.name ? ` (${escH(u.name)})` : ''} · ${u.last ? tz(u.last) : '—'} · PDF ${u.pdf}`);
  await ctx.reply([...head, '', rows.length ? `<b>Последние активные / Oxirgi faollar:</b>` : 'Пока никого нет. / Hozircha hech kim yo‘q.', ...rows].join('\n'), { parse_mode: 'HTML', link_preview_options: { is_disabled: true } });
  if (list.length) {
    const q = v => `"${String(v).replace(/"/g, '""')}"`;
    const csv = '\ufeff' + ['id;username;name;lang;first_seen;last_seen;pdf', ...list.map(u => [u.id, u.username ? '@' + u.username : '', u.name, u.lang, u.first ? tz(u.first) : '', u.last ? tz(u.last) : '', u.pdf].map(q).join(';'))].join('\n');
    await ctx.replyWithDocument(new InputFile(Buffer.from(csv, 'utf8'), `users-${tz(now).slice(0, 10)}.csv`), { caption: 'Полный список (открывается в Excel) / To‘liq ro‘yxat (Excel’da ochiladi)' });
  }
});

bot.command(['start', 'help'], ctx => { const lg = userLang(ctx); return ctx.reply(HELP[lg], { reply_markup: keyboard(lg) }); });
bot.command(['ru', 'uz'], ctx => {
  const lg = ctx.message.text.slice(1, 3);
  langs.set(ctx.from.id, lg);
  return ctx.reply(HELP[lg], { reply_markup: keyboard(lg) });
});
bot.callbackQuery(/^lang:(ru|uz)$/, async ctx => {
  const lg = ctx.match[1];
  langs.set(ctx.from.id, lg);
  await ctx.answerCallbackQuery(L(lg, 'Язык: русский', 'Til: o‘zbekcha'));
  await ctx.reply(HELP[lg], { reply_markup: keyboard(lg) });
});

bot.on('message:text', async ctx => {
  const { params, missing } = parseMessage(ctx.message.text);
  const lg = params.lang || userLang(ctx);
  params.lang = lg;
  langs.set(ctx.from.id, lg); // дальше (заявка, подсказки) бот говорит на том же языке
  if (missing.length === 2 && params.rate === undefined) return ctx.reply(HELP[lg], { reply_markup: keyboard(lg) });
  if (missing.length) {
    return ctx.reply(L(lg, 'Не хватает: ', 'Yetishmayapti: ') + missing.map(k => MISSING[k][lg]).join(', ') + '.\n' + L(lg, 'Например: 300 млн 30% 24 мес', 'Masalan: 300 mln 30% 24 oy'));
  }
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
    const lg = params?.lang === 'uz' ? 'uz' : 'ru';
    if (!user?.id) return json(res, 401, { ok: false, error: L(lg, 'Откройте калькулятор из бота в Telegram.', 'Kalkulyatorni Telegram’dagi botdan oching.') });
    const last = recent.get(user.id) || 0;
    if (Date.now() - last < 3000) return json(res, 429, { ok: false, error: L(lg, 'Подождите пару секунд.', 'Bir necha soniya kuting.') });
    recent.set(user.id, Date.now());
    addUser(user);
    const p = normalize(params || {});
    langs.set(user.id, p.lang);
    if (LEADS_ON && body.includes('"lead":true')) await leadsApi.begin(user.id, user, p.lang, p, 'miniapp');
    else await sendSchedule(user.id, p, 'miniapp');
    json(res, 200, { ok: true });
  } catch (e) {
    console.error('Ошибка /api/pdf:', e);
    const lg = /"lang"\s*:\s*"uz"/.test(body) ? 'uz' : 'ru';
    const msg = /chat not found|bot was blocked|Forbidden/i.test(String(e?.description || e?.message))
      ? L(lg, 'Сначала нажмите «Старт» в чате с ботом.', 'Avval bot bilan chatda «Start» tugmasini bosing.')
      : (e instanceof Error && e.message.length < 80 ? e.message : L(lg, 'Не удалось отправить PDF.', 'PDF yuborib bo‘lmadi.'));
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
