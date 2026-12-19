// Заявки: телефон → имя → ИП или компания → Ф.И.О. ИП / название компании → регион → ПИНФЛ (ИП) / ИНН (компания) (можно пропустить) → подтверждение → в группу менеджеров.
import { InlineKeyboard, Keyboard } from 'grammy';
import { KINDS, L, money, term, rateStr, summary, normalize } from './calc.js';
import { saveLead, getLead, updateLead, leads as allLeads } from './store.js';

const esc = s => String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
const tz = ts => { const d = new Date(ts + 5 * 3600e3), p = n => String(n).padStart(2, '0'); return `${p(d.getUTCDate())}.${p(d.getUTCMonth() + 1)}.${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`; };

/** Параметры расчёта и язык в callback_data (до 64 байт): app:<kind>:<loan>:<months>:<rate>:<a|d>:<ru|uz> */
export const leadData = p => `app:${p.kind}:${p.loan}:${p.months}:${p.rate}:${p.type === 'dif' ? 'd' : 'a'}:${p.lang === 'uz' ? 'uz' : 'ru'}`;
export const leadButton = (p, lg) => new InlineKeyboard().text(L(lg, '📝 Оставить заявку', '📝 Ariza qoldirish'), leadData(p));

// Регионы: 12 областей, г. Ташкент и Республика Каракалпакстан
export const REGIONS = [
  ['tsh', 'г. Ташкент', 'Toshkent shahri'], ['tshv', 'Ташкентская обл.', 'Toshkent viloyati'],
  ['and', 'Андижанская обл.', 'Andijon viloyati'], ['bux', 'Бухарская обл.', 'Buxoro viloyati'],
  ['far', 'Ферганская обл.', 'Farg‘ona viloyati'], ['jiz', 'Джизакская обл.', 'Jizzax viloyati'],
  ['xor', 'Хорезмская обл.', 'Xorazm viloyati'], ['nam', 'Наманганская обл.', 'Namangan viloyati'],
  ['nav', 'Навоийская обл.', 'Navoiy viloyati'], ['qash', 'Кашкадарьинская обл.', 'Qashqadaryo viloyati'],
  ['sam', 'Самаркандская обл.', 'Samarqand viloyati'], ['sir', 'Сырдарьинская обл.', 'Sirdaryo viloyati'],
  ['sur', 'Сурхандарьинская обл.', 'Surxondaryo viloyati'], ['qqr', 'Респ. Каракалпакстан', 'Qoraqalpog‘iston Resp.'],
];
export const regionName = (code, lg) => { const x = REGIONS.find(r => r[0] === code); return x ? x[lg === 'uz' ? 2 : 1] : '—'; };
const regionKb = lg => { const kb = new InlineKeyboard(); REGIONS.forEach((x, i) => { kb.text(x[lg === 'uz' ? 2 : 1], 'reg:' + x[0]); if (i % 2) kb.row(); }); return kb; };

const TXT = {
  region: ['Где ведёте деятельность? Выберите регион.', 'Faoliyat hududingizni tanlang.'],
  phone: ['Чтобы оставить заявку, отправьте номер телефона кнопкой ниже или напишите его, например +998 90 123 45 67.\nОтменить: /cancel',
    'Ariza qoldirish uchun quyidagi tugma orqali telefon raqamingizni yuboring yoki yozing, masalan +998 90 123 45 67.\nBekor qilish: /cancel'],
  phoneBtn: ['📱 Отправить номер', '📱 Raqamni yuborish'],
  badPhone: ['Не похоже на номер телефона. Напишите в формате +998 90 123 45 67.', 'Telefon raqamiga o‘xshamaydi. +998 90 123 45 67 ko‘rinishida yozing.'],
  name: ['Как к вам обращаться? Напишите имя и фамилию.', 'Ism va familiyangizni yozing.'],
  etype: ['Кто берёт кредит?', 'Kredit kim nomiga olinadi?'],
  ytt: ['ИП (индивидуальный предприниматель)', 'YaTT (yakka tartibdagi tadbirkor)'],
  firm: ['Компания (юридическое лицо)', 'Firma (yuridik shaxs)'],
  company: ['Название компании?', 'Firma nomi?'],
  yttName: ['Фамилия, имя и отчество ИП?', 'YaTT familiyasi, ismi va otasining ismi?'],
  pinfl: ['ПИНФЛ предпринимателя (14 цифр). Если не помните, нажмите «Пропустить».', 'Tadbirkorning JShShIR (PINFL) raqami (14 ta raqam). Esingizda bo‘lmasa, «O‘tkazib yuborish»ni bosing.'],
  badPinfl: ['ПИНФЛ — это 14 цифр. Напишите ещё раз или нажмите «Пропустить».', 'JShShIR (PINFL) 14 ta raqamdan iborat. Qayta yozing yoki «O‘tkazib yuborish»ni bosing.'],
  inn: ['ИНН компании (9 цифр). Если не помните, нажмите «Пропустить».', 'Kompaniya STIR (INN) raqami (9 ta raqam). Esingizda bo‘lmasa, «O‘tkazib yuborish»ni bosing.'],
  skip: ['Пропустить', 'O‘tkazib yuborish'],
  badInn: ['ИНН — это 9 цифр. Напишите ещё раз или нажмите «Пропустить».', 'STIR 9 ta raqamdan iborat. Qayta yozing yoki «O‘tkazib yuborish»ni bosing.'],
  check: ['Проверьте заявку:', 'Arizani tekshiring:'],
  send: ['✅ Отправить', '✅ Yuborish'],
  cancel: ['Отмена', 'Bekor qilish'],
  cancelled: ['Заявка отменена.', 'Ariza bekor qilindi.'],
  done: ['Спасибо! Заявка №{n} принята. Менеджер TBC Bank свяжется с вами в рабочее время.', 'Rahmat! №{n} ariza qabul qilindi. TBC Bank menejeri ish vaqtida siz bilan bog‘lanadi.'],
  fail: ['Не удалось отправить заявку. Попробуйте ещё раз чуть позже.', 'Arizani yuborib bo‘lmadi. Birozdan so‘ng qayta urinib ko‘ring.'],
};
const t = (k, lg) => TXT[k][lg === 'uz' ? 1 : 0];

function calcLines(p, lg) {
  if (!p) return [L(lg, 'Расчёт: не выбран', 'Hisob: tanlanmagan')];
  const s = summary(p);
  return [
    `${L(lg, 'Продукт', 'Mahsulot')}: ${KINDS[p.kind].name[lg]}`,
    `${L(lg, 'Сумма', 'Summa')}: ${money(p.loan, lg)} · ${term(p.months, lg)} · ${rateStr(p.rate)} · ${p.type === 'dif' ? L(lg, 'дифф.', 'differensial') : L(lg, 'аннуитет', 'annuitet')}`,
    `${p.type === 'dif' ? L(lg, 'Первый платёж', 'Birinchi to‘lov') : L(lg, 'Платёж в месяц', 'Oylik to‘lov')}: ${money(s.first.reg, lg)}`,
  ];
}

// ---- статусы заявки в группе менеджеров ----
export const STATUS = {
  new: '🆕 Новая / Yangi',
  taken: '✋ В работе / Ishda',
  contacted: '📞 Связались / Bog‘lanildi',
  approved: '✅ Одобрено / Ma’qullandi',
  rejected: '❌ Отказ / Rad etildi',
};
const SRC = { miniapp: 'мини-приложение', site: 'сайт', chat: 'чат', command: 'чат' };
const mgrName = u => (u.username ? '@' + u.username : [u.first_name, u.last_name].filter(Boolean).join(' ') || String(u.id));

/** Текст карточки заявки для менеджеров (по сохранённой заявке). */
export function cardText(l) {
  const calc = l.calc ? (() => { try { return normalize({ ...l.calc, lang: 'ru' }); } catch { return null; } })() : null;
  const who = l.username ? `@${esc(l.username)}` : `<a href="tg://user?id=${l.uid}">${esc(l.name)}</a>`;
  const lines = [
    `<b>Заявка / Ariza №${l.n}</b> · ${STATUS[l.status] || STATUS.new}`,
    ...calcLines(calc, 'ru').map(esc),
    `Имя: ${esc(l.name)}`,
    `Телефон: ${esc(l.phone)}`,
    `Тип: ${l.etype === 'ytt' ? 'ИП (YaTT)' : 'Компания (yuridik shaxs)'}`,
    `${l.etype === 'ytt' ? 'ИП (Ф.И.О.)' : 'Компания'}: ${esc(l.company)}`,
    `Регион: ${esc(regionName(l.region, 'ru'))}`,
    `${l.etype === 'ytt' ? 'ПИНФЛ' : 'ИНН'}: ${esc(l.inn || '—')}`,
    `Telegram: ${who} (id ${l.uid})`,
    `Язык: ${l.lang} · Источник: ${SRC[l.src] || 'чат'} · ${tz(l.t)}`,
  ];
  if (l.history?.length) lines.push('', ...l.history.map(h => `${tz(h.t).slice(11)} ${STATUS[h.s].split(' / ')[0]} — ${esc(h.by)}`));
  return lines.join('\n');
}

/** Кнопки под карточкой в зависимости от статуса. */
export function cardKb(l) {
  const kb = new InlineKeyboard(), b = (txt, act) => kb.text(txt, `ls:${l.n}:${act}`);
  if (l.status === 'new') b('✋ Взять / Olish', 'taken');
  else if (l.status === 'taken') { b('📞 Связались / Bog‘landim', 'contacted').row(); b('✅ Одобрено', 'approved'); b('❌ Отказ', 'rejected'); }
  else if (l.status === 'contacted') { b('✅ Одобрено / Ma’qullandi', 'approved').row(); b('❌ Отказ / Rad etildi', 'rejected'); }
  else b('↩️ Вернуть в работу / Qayta ochish', 'taken');
  return kb;
}

/**
 * Подключает заявки к боту.
 * opts: { leadsChat, admins, userLang, onLead }
 */
export function setupLeads(bot, { leadsChat, admins, userLang, onLead }) {
  const state = new Map(); // userId → { step, lg, calc, phone, name, company, inn, src }

  const begin = async (chatId, from, lg, calc, src) => {
    state.set(from.id, { step: 'phone', lg, calc, src, chat: chatId, at: Date.now(), name: [from.first_name, from.last_name].filter(Boolean).join(' ') });
    const kb = new Keyboard().requestContact(t('phoneBtn', lg)).resized().oneTime();
    await bot.api.sendMessage(chatId, [L(lg, '📝 <b>Заявка на кредит</b>', '📝 <b>Kredit uchun ariza</b>'), ...calcLines(calc, lg).map(esc), '', esc(t('phone', lg))].join('\n'), { parse_mode: 'HTML', reply_markup: kb });
  };

  const ask = async (ctx, st) => {
    st.at = Date.now(); st.nudged = false;
    if (st.step === 'name') return ctx.reply(t('name', st.lg), { reply_markup: { remove_keyboard: true } });
    if (st.step === 'etype') return ctx.reply(t('etype', st.lg), { reply_markup: new InlineKeyboard().text(t('ytt', st.lg), 'et:ytt').row().text(t('firm', st.lg), 'et:firm') });
    if (st.step === 'company') return ctx.reply(t(st.etype === 'ytt' ? 'yttName' : 'company', st.lg), { reply_markup: { remove_keyboard: true } });
    if (st.step === 'region') return ctx.reply(t('region', st.lg), { reply_markup: regionKb(st.lg) });
    if (st.step === 'inn') return ctx.reply(t(st.etype === 'ytt' ? 'pinfl' : 'inn', st.lg), { reply_markup: new InlineKeyboard().text(t('skip', st.lg), 'lead:skip') });
    if (st.step === 'confirm') {
      const lg = st.lg;
      const lines = [`<b>${esc(t('check', lg))}</b>`, ...calcLines(st.calc, lg).map(esc),
        `${L(lg, 'Имя', 'Ism')}: ${esc(st.name)}`, `${L(lg, 'Телефон', 'Telefon')}: ${esc(st.phone)}`,
        `${L(lg, 'Тип', 'Turi')}: ${esc(t(st.etype, lg))}`, `${st.etype === 'ytt' ? L(lg, 'ИП', 'YaTT') : L(lg, 'Компания', 'Firma')}: ${esc(st.company)}`, `${L(lg, 'Регион', 'Hudud')}: ${esc(regionName(st.region, lg))}`, `${st.etype === 'ytt' ? L(lg, 'ПИНФЛ', 'JShShIR (PINFL)') : L(lg, 'ИНН', 'STIR (INN)')}: ${esc(st.inn || '—')}`];
      return ctx.reply(lines.join('\n'), { parse_mode: 'HTML', reply_markup: new InlineKeyboard().text(t('send', lg), 'lead:send').text(t('cancel', lg), 'lead:cancel') });
    }
  };

  // кнопка «Оставить заявку» под PDF
  bot.callbackQuery(/^app:(unsec|sec):(\d+):(\d+):([\d.]+):([ad])(?::(ru|uz))?$/, async ctx => {
    const [, kind, loan, months, rate, ty, lang] = ctx.match;
    const lg = lang || userLang(ctx);
    let calc = null;
    try { calc = normalize({ kind, loan: +loan, months: +months, rate: +rate, type: ty === 'd' ? 'dif' : 'ann', lang: lg }); } catch {}
    await ctx.answerCallbackQuery();
    await begin(ctx.chat.id, ctx.from, lg, calc, 'chat');
  });

  // /ariza, /zayavka и ссылка t.me/<bot>?start=lead
  bot.command(['ariza', 'zayavka', 'lead'], ctx => begin(ctx.chat.id, ctx.from, userLang(ctx), null, 'command'));
  bot.command('start', async (ctx, next) => (ctx.match === 'lead' ? begin(ctx.chat.id, ctx.from, userLang(ctx), null, 'site') : next()));

  bot.command('cancel', async (ctx, next) => {
    const st = state.get(ctx.from.id);
    if (!st) return next();
    state.delete(ctx.from.id);
    return ctx.reply(t('cancelled', st.lg), { reply_markup: { remove_keyboard: true } });
  });

  bot.on('message:contact', async (ctx, next) => {
    const st = state.get(ctx.from.id);
    if (!st || st.step !== 'phone') return next();
    st.phone = '+' + String(ctx.message.contact.phone_number).replace(/\D/g, '');
    st.step = st.name ? 'etype' : 'name';
    if (st.name) await ctx.reply(`${L(st.lg, 'Имя', 'Ism')}: ${st.name}. ${L(st.lg, 'Если нужно другое, отправьте /cancel и начните заново.', 'Boshqa bo‘lsa, /cancel yuborib qaytadan boshlang.')}`, { reply_markup: { remove_keyboard: true } });
    return ask(ctx, st);
  });

  // ответы на шаги анкеты перехватываются раньше разбора «сумма/ставка/срок»
  bot.on('message:text', async (ctx, next) => {
    const st = state.get(ctx.from.id);
    if (!st || ctx.message.text.startsWith('/')) return next();
    const v = ctx.message.text.trim().slice(0, 200);
    if (st.step === 'phone') {
      const d = v.replace(/\D/g, '');
      if (d.length < 9 || d.length > 15) return ctx.reply(t('badPhone', st.lg));
      st.phone = '+' + (d.length === 9 ? '998' + d : d);
      st.step = st.name ? 'etype' : 'name';
    } else if (st.step === 'name') { st.name = v; st.step = 'etype'; }
    else if (st.step === 'etype') return ask(ctx, st); // ждём кнопку «ИП / компания»
    else if (st.step === 'company') { st.company = v; st.step = 'region'; }
    else if (st.step === 'region') return ask(ctx, st); // ждём нажатия кнопки региона
    else if (st.step === 'inn') {
      const d = v.replace(/\D/g, ''), need = st.etype === 'ytt' ? 14 : 9;
      if (d.length !== need) return ctx.reply(t(st.etype === 'ytt' ? 'badPinfl' : 'badInn', st.lg), { reply_markup: new InlineKeyboard().text(t('skip', st.lg), 'lead:skip') });
      st.inn = d; st.step = 'confirm';
    } else return next();
    return ask(ctx, st);
  });

  bot.callbackQuery(/^et:(ytt|firm)$/, async ctx => {
    const st = state.get(ctx.from.id);
    await ctx.answerCallbackQuery();
    if (!st || st.step !== 'etype') return;
    st.etype = ctx.match[1]; st.step = 'company';
    await ctx.editMessageText(`${t('etype', st.lg)} ✅ ${t(st.etype, st.lg)}`).catch(() => {});
    return ask(ctx, st);
  });

  bot.callbackQuery(/^reg:([a-z]+)$/, async ctx => {
    const st = state.get(ctx.from.id);
    await ctx.answerCallbackQuery();
    if (!st || st.step !== 'region' || !REGIONS.some(x => x[0] === ctx.match[1])) return;
    st.region = ctx.match[1]; st.step = 'inn';
    await ctx.editMessageText(`${t('region', st.lg)} ✅ ${regionName(st.region, st.lg)}`).catch(() => {});
    return ask(ctx, st);
  });

  bot.callbackQuery('lead:skip', async ctx => {
    const st = state.get(ctx.from.id);
    await ctx.answerCallbackQuery();
    if (!st || st.step !== 'inn') return;
    st.inn = ''; st.step = 'confirm';
    return ask(ctx, st);
  });
  bot.callbackQuery('lead:cancel', async ctx => {
    const st = state.get(ctx.from.id);
    state.delete(ctx.from.id);
    await ctx.answerCallbackQuery();
    await ctx.editMessageReplyMarkup();
    return ctx.reply(t('cancelled', st?.lg));
  });
  bot.callbackQuery('lead:send', async ctx => {
    const st = state.get(ctx.from.id);
    await ctx.answerCallbackQuery();
    if (!st || st.step !== 'confirm') return;
    state.delete(ctx.from.id);
    await ctx.editMessageReplyMarkup();
    const u = ctx.from, lg = st.lg;
    try {
      const n = await saveLead({ uid: u.id, username: u.username || '', name: st.name, phone: st.phone, etype: st.etype, company: st.company, region: st.region || '', inn: st.inn || '', lang: lg, src: st.src,
        calc: st.calc && { kind: st.calc.kind, loan: st.calc.loan, months: st.calc.months, rate: st.calc.rate, type: st.calc.type } });
      const lead = await getLead(n);
      const targets = leadsChat ? [leadsChat] : [...admins];
      const msgs = [];
      for (const chat of targets) {
        const m = await bot.api.sendMessage(chat, cardText(lead), { parse_mode: 'HTML', link_preview_options: { is_disabled: true }, reply_markup: cardKb(lead) }).catch(e => console.error('Заявка в чат', chat, e.description || e.message));
        if (m) msgs.push({ chat: String(chat), id: m.message_id });
      }
      await updateLead(n, { msgs });
      onLead?.(st);
      await ctx.reply(t('done', lg).replace('{n}', n), { reply_markup: { remove_keyboard: true } });
    } catch (e) {
      console.error('Заявка:', e);
      await ctx.reply(t('fail', lg));
    }
  });

  // менеджер меняет статус кнопкой под карточкой
  bot.callbackQuery(/^ls:(\d+):(taken|contacted|approved|rejected)$/, async ctx => {
    const n = +ctx.match[1], s2 = ctx.match[2], chatOk = String(ctx.chat?.id) === String(leadsChat) || admins.has(String(ctx.from.id));
    if (!chatOk) return ctx.answerCallbackQuery({ text: 'Нет доступа', show_alert: true });
    const by = mgrName(ctx.from);
    const l = await updateLead(n, l => ({
      status: s2,
      manager: s2 === 'taken' ? by : l.manager || by,
      managerId: s2 === 'taken' ? ctx.from.id : l.managerId || ctx.from.id,
      takenAt: s2 === 'taken' && !l.takenAt ? Date.now() : l.takenAt,
      history: [...(l.history || []), { s: s2, by, t: Date.now() }],
    }));
    if (!l) return ctx.answerCallbackQuery('Заявка не найдена');
    await ctx.answerCallbackQuery(STATUS[s2]);
    for (const m of l.msgs || [{ chat: ctx.chat.id, id: ctx.callbackQuery.message.message_id }]) {
      await bot.api.editMessageText(m.chat, m.id, cardText(l), { parse_mode: 'HTML', link_preview_options: { is_disabled: true }, reply_markup: cardKb(l) }).catch(() => {});
    }
  });

  // мижоз продолжает брошенную анкету
  bot.callbackQuery('lead:resume', async ctx => {
    const st = state.get(ctx.from.id);
    await ctx.answerCallbackQuery();
    await ctx.editMessageReplyMarkup().catch(() => {});
    if (!st) return;
    if (st.step === 'phone') return begin(ctx.chat.id, ctx.from, st.lg, st.calc, st.src);
    return ask(ctx, st);
  });

  /** Раз в минуту: напомнить клиенту о брошенной анкете (через 1 час) и менеджерам о не взятой заявке (через 30 минут). */
  async function tick(now = Date.now()) {
    for (const [uid, st] of state) {
      if (now - st.at > 24 * 3600e3) { state.delete(uid); continue; }
      if (!st.nudged && now - st.at > 3600e3) {
        st.nudged = true;
        await bot.api.sendMessage(st.chat || uid, L(st.lg, '👋 Вы не закончили заявку на кредит. Продолжим с того места, где остановились?', '👋 Kredit uchun arizangiz yakunlanmadi. To‘xtagan joydan davom ettiramizmi?'), {
          reply_markup: new InlineKeyboard().text(L(st.lg, '▶️ Продолжить', '▶️ Davom ettirish'), 'lead:resume').text(t('cancel', st.lg), 'lead:cancel'),
        }).catch(() => {});
      }
    }
    if (!leadsChat) return;
    for (const l of (await allLeads()).filter(l => l.status === 'new' && !l.reminded && now - l.t > 30 * 60e3 && now - l.t < 24 * 3600e3)) {
      await updateLead(l.n, { reminded: now });
      const m = l.msgs?.find(x => x.chat === String(leadsChat));
      const r = await bot.api.sendMessage(leadsChat, `⏰ Заявку №${l.n} никто не взял уже ${Math.round((now - l.t) / 60e3)} мин. / №${l.n} arizani hali hech kim olmadi.`,
        m ? { reply_parameters: { message_id: m.id, allow_sending_without_reply: true } } : {}).catch(() => null);
      if (r) await updateLead(l.n, { rmsg: { chat: String(leadsChat), id: r.message_id } });
    }
  }

  return { begin, tick };
}
