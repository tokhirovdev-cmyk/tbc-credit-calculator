// Заявки: телефон → имя → ИП или компания → Ф.И.О. ИП / название компании → регион → ПИНФЛ (ИП) / ИНН (компания) (можно пропустить) → подтверждение → в группу менеджеров.
import { InlineKeyboard, Keyboard } from 'grammy';
import { KINDS, L, money, term, rateStr, summary, normalize } from './calc.js';
import { saveLead } from './store.js';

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

/**
 * Подключает заявки к боту.
 * opts: { leadsChat, admins, userLang, onLead }
 */
export function setupLeads(bot, { leadsChat, admins, userLang, onLead }) {
  const state = new Map(); // userId → { step, lg, calc, phone, name, company, inn, src }

  const begin = async (chatId, from, lg, calc, src) => {
    state.set(from.id, { step: 'phone', lg, calc, src, name: [from.first_name, from.last_name].filter(Boolean).join(' ') });
    const kb = new Keyboard().requestContact(t('phoneBtn', lg)).resized().oneTime();
    await bot.api.sendMessage(chatId, [L(lg, '📝 <b>Заявка на кредит</b>', '📝 <b>Kredit uchun ariza</b>'), ...calcLines(calc, lg).map(esc), '', esc(t('phone', lg))].join('\n'), { parse_mode: 'HTML', reply_markup: kb });
  };

  const ask = async (ctx, st) => {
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
      const who = u.username ? `@${esc(u.username)}` : `<a href="tg://user?id=${u.id}">${esc(st.name)}</a>`;
      const card = [
        `🆕 <b>Новая заявка / Yangi ariza №${n}</b>`,
        ...calcLines(st.calc, 'ru').map(esc),
        `Имя: ${esc(st.name)}`,
        `Телефон: ${esc(st.phone)}`,
        `Тип: ${st.etype === 'ytt' ? 'ИП (YaTT)' : 'Компания (yuridik shaxs)'}`,
        `${st.etype === 'ytt' ? 'ИП (Ф.И.О.)' : 'Компания'}: ${esc(st.company)}`,
        `Регион: ${esc(regionName(st.region, 'ru'))}`,
        `${st.etype === 'ytt' ? 'ПИНФЛ' : 'ИНН'}: ${esc(st.inn || '—')}`,
        `Telegram: ${who} (id ${u.id})`,
        `Язык: ${lg} · Источник: ${st.src === 'miniapp' ? 'мини-приложение' : st.src === 'site' ? 'сайт' : 'чат'} · ${tz(Date.now())}`,
      ].join('\n');
      const targets = leadsChat ? [leadsChat] : [...admins];
      for (const chat of targets) await bot.api.sendMessage(chat, card, { parse_mode: 'HTML', link_preview_options: { is_disabled: true } }).catch(e => console.error('Заявка в чат', chat, e.description || e.message));
      onLead?.(st);
      await ctx.reply(t('done', lg).replace('{n}', n), { reply_markup: { remove_keyboard: true } });
    } catch (e) {
      console.error('Заявка:', e);
      await ctx.reply(t('fail', lg));
    }
  });

  return { begin };
}
