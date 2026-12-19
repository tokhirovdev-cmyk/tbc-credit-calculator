// Расчёт графика платежей: те же формулы, что на сайте.
export const KINDS = {
  cons: { name: { ru: 'Потребительский кредит', uz: 'Iste’mol krediti' }, max: 12e9 },
  auto: { name: { ru: 'Автокредит', uz: 'Avtokredit' }, price: { ru: 'Стоимость автомобиля', uz: 'Avtomobil narxi' }, max: 5e9 },
  mort: { name: { ru: 'Ипотека', uz: 'Ipoteka' }, price: { ru: 'Стоимость жилья', uz: 'Uy-joy narxi' }, max: 20e9 },
};

/** Выбор строки по языку: L(lang, 'по-русски', 'o‘zbekcha'). */
export const L = (lang, ru, uz) => (lang === 'uz' ? uz : ru);

const pad = n => String(n).padStart(2, '0');

/** Дата k-го платежа (k от 0), день не позже последнего дня месяца. */
export function dateAt(start, k) {
  const [y, m, d] = start.split('-').map(Number);
  const last = new Date(Date.UTC(y, m - 1 + k + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + k, Math.min(d, last)));
}

/** Первый платёж через месяц от сегодняшнего дня по Ташкенту. */
export function nextMonth(now = new Date()) {
  const t = new Date(now.getTime() + 5 * 3600e3);
  const d = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, Math.min(t.getUTCDate(), 28)));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

export function schedule({ loan, months, rate, type = 'ann', extra = 0, mode = 'term', start }) {
  const i = rate / 1200, rows = [];
  let bal = loan;
  const ann = (b, k) => (i ? b * i / (1 - (1 + i) ** -k) : b / k);
  let A = ann(loan, months);
  const base = loan / months;
  for (let k = 0; bal > 0.005 && k < 1200; k++) {
    const left = Math.max(months - k, 1), int = bal * i;
    let pr;
    if (type === 'ann') { if (mode === 'pay' && extra > 0) A = ann(bal, left); pr = A - int; }
    else pr = (mode === 'pay' && extra > 0) ? bal / left : base;
    pr = Math.min(Math.max(pr, 0), bal);
    const ex = Math.min(extra, bal - pr);
    bal -= pr + ex;
    if (bal < 0.005) bal = 0;
    rows.push({ k: k + 1, d: dateAt(start, k), reg: pr + int, pay: pr + int + ex, pr: pr + ex, int, bal });
  }
  return rows;
}

/** Проверяет и дополняет параметры; бросает Error с понятным текстом. */
export function normalize(p) {
  const kind = KINDS[p.kind] ? p.kind : 'cons';
  const num = (v, def = 0) => (Number.isFinite(+v) ? +v : def);
  const lang = p.lang === 'uz' ? 'uz' : 'ru';
  const out = {
    lang,
    kind,
    months: Math.round(num(p.months ?? p.m)),
    rate: num(p.rate),
    type: p.type === 'dif' ? 'dif' : 'ann',
    extra: Math.max(0, num(p.extra)),
    mode: p.mode === 'pay' ? 'pay' : 'term',
    start: /^\d{4}-\d{2}-\d{2}$/.test(p.start || '') ? p.start : nextMonth(),
  };
  if (kind !== 'cons' && num(p.price) > 0) {
    out.price = num(p.price);
    out.dp = Math.min(90, Math.max(0, num(p.dp)));
    out.loan = Math.round(out.price * (1 - out.dp / 100));
  } else {
    out.loan = Math.round(num(p.loan ?? p.amt));
  }
  if (!(out.loan > 0)) throw new Error(L(lang, 'Не указана сумма кредита.', 'Kredit summasi ko‘rsatilmagan.'));
  if (out.loan > 50e9) throw new Error(L(lang, 'Сумма слишком большая.', 'Summa juda katta.'));
  if (!(out.months >= 1 && out.months <= 600)) throw new Error(L(lang, 'Срок должен быть от 1 до 600 месяцев.', 'Muddat 1 oydan 600 oygacha bo‘lishi kerak.'));
  if (!(out.rate >= 0 && out.rate <= 200)) throw new Error(L(lang, 'Ставка должна быть от 0 до 200%.', 'Stavka 0 dan 200% gacha bo‘lishi kerak.'));
  return out;
}

export function summary(p) {
  const rows = schedule(p);
  const sum = f => rows.reduce((a, x) => a + x[f], 0);
  return { rows, total: sum('pay'), interest: sum('int'), first: rows[0], last: rows.at(-1) };
}

const nf = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 });
export const money = (v, lang) => nf.format(Math.round(v)).replace(/[\u00a0\u202f]/g, ' ') + L(lang, ' сум', ' so‘m');
export const dstr = d => `${pad(d.getUTCDate())}.${pad(d.getUTCMonth() + 1)}.${d.getUTCFullYear()}`;
const pl = (n, f) => { const a = n % 100, b = n % 10; return f[a > 10 && a < 20 ? 2 : b === 1 ? 0 : b > 1 && b < 5 ? 1 : 2]; };
export const term = (m, lang) => {
  const y = Math.floor(m / 12), r = m % 12;
  return [y ? `${y} ${L(lang, pl(y, ['год', 'года', 'лет']), 'yil')}` : '', r ? `${r} ${L(lang, pl(r, ['месяц', 'месяца', 'месяцев']), 'oy')}` : ''].filter(Boolean).join(' ') || L(lang, '0 месяцев', '0 oy');
};
export const rateStr = r => String(Math.round(r * 100) / 100).replace('.', ',') + '%';
