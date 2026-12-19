// Статистика для /stats: расчёты (PDF), заявки, пользователи, продукты, суммы и сроки.
import { KINDS } from './calc.js';
import { REGIONS } from './leads.js';

const DAY = 864e5;
const fmtM = v => (v >= 1e9 ? `${Math.round(v / 1e8) / 10} млрд` : `${Math.round(v / 1e6)} млн`);
const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '—');
const median = a => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const BUCKETS = [[0, 100e6, 'до 100 млн'], [100e6, 300e6, '100–300 млн'], [300e6, 600e6, '300–600 млн'], [600e6, 2e9, '0,6–2 млрд'], [2e9, 5e9, '2–5 млрд'], [5e9, Infinity, 'от 5 млрд']];
const bar = (n, max) => '▇'.repeat(max ? Math.max(n ? 1 : 0, Math.round((n / max) * 10)) : 0);

/** Начало сегодняшнего дня по Ташкенту, в мс UTC. */
const todayStart = now => { const t = now + 5 * 3600e3; return t - (t % DAY) - 5 * 3600e3; };

export function buildStats({ events, leads, users, now = Date.now() }) {
  const periods = [['Сегодня', todayStart(now)], ['7 дней', now - 7 * DAY], ['30 дней', now - 30 * DAY], ['Всё время', 0]];
  const out = ['📊 <b>Статистика / Statistika</b>', ''];

  out.push('<b>Период · расчёты PDF · заявки · конверсия · новые / активные пользователи</b>');
  for (const [name, from] of periods) {
    const ev = events.filter(e => e.t >= from).length, ld = leads.filter(l => l.t >= from).length;
    const nu = users.filter(u => u.first >= from).length, au = users.filter(u => u.last >= from).length;
    out.push(`${name}: ${ev} · ${ld} · ${pct(ld, ev)} · ${nu} / ${au}`);
  }

  const last30 = events.filter(e => e.t >= now - 30 * DAY);
  const leads30 = leads.filter(l => l.t >= now - 30 * DAY);
  out.push('', '<b>Продукты за 30 дней (расчёты / заявки)</b>');
  for (const k of Object.keys(KINDS)) {
    const e = last30.filter(x => x.kind === k), l = leads30.filter(x => x.calc?.kind === k);
    const loans = e.map(x => x.loan), months = e.map(x => x.months);
    out.push(`${KINDS[k].name.ru}: ${e.length} (${pct(e.length, last30.length)}) / ${l.length}` +
      (e.length ? `\n   медиана суммы ${fmtM(median(loans))}, средний срок ${Math.round(months.reduce((a, b) => a + b, 0) / months.length)} мес., ставка ${Math.round(e.reduce((a, b) => a + b.rate, 0) / e.length * 10) / 10}%` : ''));
  }

  if (leads.length) {
    const cnt = REGIONS.map(([c, ru]) => [ru, leads30.filter(l => l.region === c).length, leads.filter(l => l.region === c).length]).filter(x => x[2]).sort((a, b) => b[2] - a[2]);
    if (cnt.length) {
      const mx = Math.max(...cnt.map(x => x[2]));
      out.push('', '<b>Заявки по регионам (30 дней / всего)</b>', ...cnt.map(([n, a, b]) => `${n}: ${a} / ${b} ${bar(b, mx)}`));
    }
  }

  if (last30.length) {
    out.push('', '<b>Суммы за 30 дней</b>');
    const counts = BUCKETS.map(([a, b]) => last30.filter(e => e.loan >= a && e.loan < b).length), mx = Math.max(...counts);
    BUCKETS.forEach(([, , label], i) => out.push(`${label}: ${counts[i]} ${bar(counts[i], mx)}`));
    const src = s => last30.filter(e => e.src === s).length, lang = l => last30.filter(e => e.lang === l).length;
    out.push('', `<b>Откуда:</b> мини-приложение ${src('miniapp')} · чат ${src('chat')}`,
      `<b>Язык:</b> узбекский ${lang('uz')} · русский ${lang('ru')}`,
      `<b>Тип:</b> аннуитет ${last30.filter(e => e.type !== 'dif').length} · дифференцированный ${last30.filter(e => e.type === 'dif').length}`);

    const days = [...Array(14)].map((_, i) => { const from = todayStart(now) - (13 - i) * DAY; return [from, last30.concat().filter(e => e.t >= from && e.t < from + DAY).length]; });
    const dm = Math.max(...days.map(d => d[1]));
    out.push('', '<b>Расчёты по дням (14 дней)</b>');
    for (const [from, n] of days) { const d = new Date(from + 5 * 3600e3); out.push(`${String(d.getUTCDate()).padStart(2, '0')}.${String(d.getUTCMonth() + 1).padStart(2, '0')}: ${n} ${bar(n, dm)}`); }
  }
  return out.join('\n');
}
