import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { parseMessage } from '../src/parse.js';
import { normalize, summary } from '../src/calc.js';
import { checkInitData } from '../src/telegram-auth.js';
import { buildPdf } from '../src/pdf.js';

test('разбор сообщений', () => {
  assert.deepEqual(parseMessage('300 млн 30% 24 мес').params, { lang: 'ru', rate: 30, months: 24, loan: 300e6 });
  assert.equal(parseMessage('50 000 000 30%, 3 года').params.loan, 50e6);
  assert.equal(parseMessage('500 млн 30,5% 24').params.months, 24);
  assert.equal(parseMessage('без залога 100 млн 12 мес').params.kind, 'unsec');
  const m = parseMessage('залог 2 млрд 24% 5 лет дифф').params;
  assert.deepEqual([m.kind, m.loan, m.rate, m.months, m.type], ['sec', 2e9, 24, 60, 'dif']);
  assert.deepEqual(parseMessage('привет').missing, ['amount', 'term']);
});

test('выбор продукта и лимиты', () => {
  assert.equal(normalize({ loan: 300e6, months: 24 }).kind, 'unsec');
  assert.equal(normalize({ loan: 300e6, months: 24 }).rate, 29);
  assert.equal(normalize({ loan: 2e9, months: 60 }).kind, 'sec');
  assert.equal(normalize({ loan: 2e9, months: 60 }).rate, 22);
  assert.throws(() => normalize({ kind: 'unsec', loan: 700e6, months: 12 }), /600 млн/);
  assert.throws(() => normalize({ kind: 'sec', loan: 1e9, months: 90 }), /84/);
  assert.throws(() => normalize({ kind: 'unsec', loan: 100e6, months: 12, rate: 20 }), /29 до 38/);
  assert.throws(() => normalize({ loan: 13e9, months: 12 }), /12 млрд/);
});

test('аннуитет совпадает со стандартной формулой', () => {
  const s = summary(normalize({ kind: 'unsec', loan: 100e6, months: 36, rate: 30 }));
  const i = 30 / 1200, A = 100e6 * i / (1 - (1 + i) ** -36);
  assert.equal(Math.round(s.first.reg), Math.round(A));
  assert.equal(s.rows.length, 36);
  assert.equal(s.last.bal, 0);
});

test('проверка initData', () => {
  const token = '123:abc';
  const p = new URLSearchParams({ auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify({ id: 42 }) });
  const dc = [...p.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(token).digest();
  p.set('hash', createHmac('sha256', secret).update(dc).digest('hex'));
  assert.equal(checkInitData(p.toString(), token).id, 42);
  assert.equal(checkInitData(p.toString(), '999:zzz'), null);
});

test('PDF создаётся', async () => {
  const buf = await buildPdf(normalize({ loan: 50e6, months: 12, rate: 30 }));
  assert.equal(buf.subarray(0, 4).toString(), '%PDF');
});

test('узбекский: язык сообщения и PDF', async () => {
  const { params, missing } = parseMessage('garov 2 mlrd 24 foiz 5 yil');
  assert.equal(params.lang, 'uz');
  assert.equal(params.kind, 'sec');
  assert.equal(missing.length, 0);
  assert.equal(parseMessage('300 млн 30% 24 мес').params.lang, 'ru');
  const p = normalize(params);
  assert.equal(p.lang, 'uz');
  const buf = await buildPdf(p);
  assert.equal(buf.subarray(0, 4).toString(), '%PDF');
});

test('заявка: данные кнопки помещаются в 64 байта', async () => {
  const { leadData } = await import('../src/leads.js');
  const p = normalize({ kind: 'sec', loan: 12e9, months: 84, rate: 27.5, type: 'dif' });
  assert.ok(Buffer.byteLength(leadData(p)) <= 64);
  assert.match(leadData(p), /^app:sec:12000000000:84:27.5:d:ru$/);
  assert.match(leadData({ ...p, lang: 'uz' }), /:uz$/);
});

test('статистика считается', async () => {
  const { buildStats } = await import('../src/stats.js');
  const now = Date.now();
  const events = [{ t: now, kind: 'unsec', loan: 300e6, months: 24, rate: 30, src: 'chat', lang: 'ru' }, { t: now - 2 * 864e5, kind: 'sec', loan: 2e9, months: 60, rate: 22, src: 'miniapp', lang: 'uz', type: 'dif' }];
  const leads = [{ t: now, calc: { kind: 'unsec' } , region: 'sam' }];
  const users = [{ first: now, last: now }];
  const txt = buildStats({ events, leads, users, now });
  assert.match(txt, /Всё время: 2 · 1 · 50%/);
  assert.match(txt, /мини-приложение 1 · чат 1/);
  assert.match(txt, /Самаркандская обл\.: 1 \/ 1/);
});
