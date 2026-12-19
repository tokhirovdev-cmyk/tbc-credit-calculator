// Разбор сообщений вида «100 млн 24% 36 мес», «ипотека 800 млн взнос 25% 18% 15 лет дифф».
const MULT = [
  [/^(млрд|миллиард\S*|mlrd|milliard\S*)$/, 1e9],
  [/^(млн|миллион\S*|mln|million\S*|mil)$/, 1e6],
  [/^(тыс\S*|ming|k|к)$/, 1e3],
];

export function parseMessage(text) {
  let s = ` ${String(text).toLowerCase().replace(/ё/g, 'е')} `;
  const p = {};

  if (/ипотек|ipoteka|uy\s*joy|жиль/.test(s)) p.kind = 'mort';
  else if (/авто|avto|auto|машин|mashina/.test(s)) p.kind = 'auto';
  else p.kind = 'cons';
  if (/дифф|дифер|differ|diff/.test(s)) p.type = 'dif';

  // числа вида «50 000 000» → «50000000»
  s = s.replace(/(\d)[ \u00a0\u202f](?=\d{3}(?!\d))/g, '$1');

  const take = (re, fn) => { const m = s.match(re); if (m) { s = s.replace(m[0], ' '); fn(m); } };
  const n = x => parseFloat(x.replace(',', '.'));

  take(/(?:взнос\S*|vznos|boshlang\S*\s*to\S*lov)\s*:?\s*(\d+(?:[.,]\d+)?)\s*%/, m => { p.dp = n(m[1]); });
  take(/(\d+(?:[.,]\d+)?)\s*(?:%|процент\S*|foiz)/, m => { p.rate = n(m[1]); });
  take(/(\d+(?:[.,]\d+)?)\s*(?:год\S*|лет|г\.?(?=\s)|yil\S*|y(?=\s))/, m => { p.months = Math.round(n(m[1]) * 12); });
  take(/(\d+)\s*(?:мес\S*|м\.?(?=\s)|oy\S*|mo(?=\s)|m(?=\s))/, m => { p.months = Math.round(n(m[1])); });
  take(/(\d+(?:[.,]\d+)?)\s*([a-zа-я]+)?/, m => {
    let v = n(m[1]);
    const unit = (m[2] || '').trim();
    for (const [re, k] of MULT) if (re.test(unit)) { v *= k; break; }
    p.amount = Math.round(v);
  });

  // число без единиц после суммы считаем сроком в месяцах: «500 млн 22% 24»
  if (!p.months) take(/(\d+)/, m => { const v = +m[1]; if (v >= 1 && v <= 600) p.months = v; });

  if (p.kind !== 'cons' && p.dp !== undefined) { p.price = p.amount; }
  else p.loan = p.amount;
  delete p.amount;

  // язык сообщения: кириллица — русский, узбекские слова латиницей — узбекский
  const raw = String(text);
  if (/[а-яё]/i.test(raw)) p.lang = 'ru';
  else if (/\b(mln|mlrd|million|milliard|foiz|oy|yil|so['‘’`]?m|ming|ipoteka|avto|iste|vznos|boshlang)/i.test(raw)) p.lang = 'uz';

  const missing = [];
  if (!(p.loan > 0 || p.price > 0)) missing.push('amount');
  if (p.rate === undefined) missing.push('rate');
  if (!p.months) missing.push('term');
  return { params: p, missing };
}
