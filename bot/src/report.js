// Сводный отчёт за период: расчёты, заявки, статусы, менеджеры, регионы, необработанные заявки.
import { KINDS } from './calc.js';
import { STATUS, regionName } from './leads.js';

const DAY = 864e5, TZ = 5 * 3600e3;
const esc = s => String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
const d2 = ts => { const d = new Date(ts + TZ), p = n => String(n).padStart(2, '0'); return `${p(d.getUTCDate())}.${p(d.getUTCMonth() + 1)}.${d.getUTCFullYear()}`; };
const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '—');
const mins = ms => (ms < 3600e3 ? `${Math.round(ms / 60e3)} мин` : `${Math.round(ms / 3600e3 * 10) / 10} ч`);

/** Начало дня по Ташкенту, сдвинутое на shift дней. */
export const dayStart = (now, shift = 0) => { const t = now + TZ; return t - (t % DAY) - TZ + shift * DAY; };

/** Период по слову из команды: сегодня (по умолчанию), вчера/kecha, 7, 30. */
export function periodFor(arg, now = Date.now()) {
  const a = String(arg || '').trim().toLowerCase();
  if (/^(вчера|kecha|yesterday)$/.test(a)) return { from: dayStart(now, -1), to: dayStart(now), title: `за ${d2(dayStart(now, -1))} / ${d2(dayStart(now, -1))} kun uchun` };
  const n = parseInt(a, 10);
  if (n > 1 && n <= 90) return { from: now - n * DAY, to: now + 1, title: `за ${n} дней / ${n} kun uchun` };
  return { from: dayStart(now), to: now + 1, title: `за сегодня, ${d2(now)} / bugun` };
}

export function buildReport({ events, leads, users, from, to, title, now = Date.now() }) {
  const ev = events.filter(e => e.t >= from && e.t < to);
  const ld = leads.filter(l => l.t >= from && l.t < to);
  const out = [`📋 <b>Отчёт ${esc(title)}</b>`, ''];

  out.push(`👥 Новые пользователи / Yangi: <b>${users.filter(u => u.first >= from && u.first < to).length}</b> · активные / faol: <b>${users.filter(u => u.last >= from && u.last < to).length}</b>`);
  out.push(`🧮 Расчёты PDF / Hisoblar: <b>${ev.length}</b> (мини-приложение ${ev.filter(e => e.src === 'miniapp').length} · чат ${ev.filter(e => e.src !== 'miniapp').length})`);
  out.push(`📝 Заявки / Arizalar: <b>${ld.length}</b> · конверсия ${pct(ld.length, ev.length)}`);

  if (ev.length || ld.length) {
    out.push('', '<b>По продуктам (расчёты / заявки)</b>');
    for (const k of Object.keys(KINDS)) out.push(`${KINDS[k].name.ru}: ${ev.filter(e => e.kind === k).length} / ${ld.filter(l => l.calc?.kind === k).length}`);
  }

  if (ld.length) {
    out.push('', '<b>Статусы заявок периода</b>');
    for (const [s, label] of Object.entries(STATUS)) { const c = ld.filter(l => (l.status || 'new') === s).length; if (c) out.push(`${label}: ${c}`); }
    const regs = {};
    for (const l of ld) regs[l.region || '-'] = (regs[l.region || '-'] || 0) + 1;
    out.push('', '<b>Регионы</b>', ...Object.entries(regs).sort((a, b) => b[1] - a[1]).map(([r, c]) => `${esc(regionName(r, 'ru'))}: ${c}`));
  }

  // менеджеры: по всем действиям за период
  const acts = leads.flatMap(l => (l.history || []).map(h => ({ ...h, l }))).filter(h => h.t >= from && h.t < to);
  if (acts.length) {
    const m = {};
    for (const h of acts) {
      const x = (m[h.by] ||= { taken: 0, contacted: 0, approved: 0, rejected: 0, wait: [] });
      x[h.s] = (x[h.s] || 0) + 1;
      if (h.s === 'taken' && h.l.takenAt === h.t) x.wait.push(h.t - h.l.t);
    }
    out.push('', '<b>Менеджеры (взяли · связались · одобрено · отказ · среднее время до «взять»)</b>');
    for (const [by, x] of Object.entries(m)) out.push(`${esc(by)}: ${x.taken} · ${x.contacted} · ${x.approved} · ${x.rejected} · ${x.wait.length ? mins(x.wait.reduce((a, b) => a + b, 0) / x.wait.length) : '—'}`);
  }

  const open = leads.filter(l => (l.status || 'new') === 'new');
  out.push('', open.length ? `⚠️ <b>Не взяты в работу / Olinmagan: ${open.length}</b>` : '✅ Все заявки взяты в работу / Hamma arizalar olingan');
  for (const l of open.slice(0, 15)) out.push(`№${l.n} · ${esc(l.company || l.name)} · ${esc(l.phone)} · ждёт ${mins(now - l.t)}`);
  if (open.length > 15) out.push(`… и ещё ${open.length - 15}`);
  const inWork = leads.filter(l => l.status === 'taken' || l.status === 'contacted').length;
  if (inWork) out.push(`В работе без итога / Ishda: ${inWork}`);
  return out.join('\n');
}
