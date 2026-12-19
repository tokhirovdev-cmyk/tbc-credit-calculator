// Расчёт графика платежей: те же формулы, что на сайте.
export const KINDS = {
  unsec: { name: { ru: 'TBC Бизнес без залога', uz: 'TBC Biznes ta’minotsiz' }, min: 10e6, max: 600e6, minM: 3, maxM: 36, rMin: 29, rMax: 38 },
  sec: { name: { ru: 'TBC Бизнес под залог', uz: 'TBC Biznes garovli' }, min: 10e6, max: 12e9, minM: 3, maxM: 84, rMin: 22, rMax: 28 },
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

/**
 * Проверяет и дополняет параметры; бросает Error с понятным текстом.
 * Продукт без явного выбора: под залог, если сумма или срок выходят за лимиты кредита без залога.
 * Ставка без явного указания — минимальная по продукту.
 */
export function normalize(p) {
  const lang = p.lang === 'uz' ? 'uz' : 'ru';
  const num = (v, def = 0) => (v !== undefined && v !== null && v !== '' && Number.isFinite(+v) ? +v : def);
  const loan = Math.round(num(p.loan ?? p.amt));
  const months = Math.round(num(p.months ?? p.m));
  let kind = KINDS[p.kind] ? p.kind : (loan > KINDS.unsec.max || months > KINDS.unsec.maxM ? 'sec' : 'unsec');
  const k = KINDS[kind];
  const out = {
    lang, kind, loan, months,
    rate: num(p.rate, k.rMin),
    type: p.type === 'dif' ? 'dif' : 'ann',
    extra: Math.max(0, num(p.extra)),
    mode: p.mode === 'pay' ? 'pay' : 'term',
    start: /^\d{4}-\d{2}-\d{2}$/.test(p.start || '') ? p.start : nextMonth(),
  };
  const nm = k.name[lang], sh = v => (v >= 1e9 ? `${v / 1e9} ${L(lang, 'млрд', 'mlrd')}` : `${v / 1e6} ${L(lang, 'млн', 'mln')}`);
  if (!(loan > 0)) throw new Error(L(lang, 'Не указана сумма кредита.', 'Kredit summasi ko‘rsatilmagan.'));
  if (loan < k.min || loan > k.max) throw new Error(L(lang, `${nm}: сумма от ${sh(k.min)} до ${sh(k.max)} сум.`, `${nm}: summa ${sh(k.min)} dan ${sh(k.max)} so‘mgacha.`));
  if (months < k.minM || months > k.maxM) throw new Error(L(lang, `${nm}: срок от ${k.minM} до ${k.maxM} месяцев.`, `${nm}: muddat ${k.minM} oydan ${k.maxM} oygacha.`));
  if (out.rate < k.rMin || out.rate > k.rMax) throw new Error(L(lang, `${nm}: ставка от ${k.rMin} до ${k.rMax}% годовых.`, `${nm}: stavka yillik ${k.rMin}–${k.rMax}%.`));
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
