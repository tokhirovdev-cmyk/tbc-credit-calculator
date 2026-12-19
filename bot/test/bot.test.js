import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { parseMessage } from '../src/parse.js';
import { normalize, summary } from '../src/calc.js';
import { checkInitData } from '../src/telegram-auth.js';
import { buildPdf } from '../src/pdf.js';

test('разбор сообщений', () => {
  assert.deepEqual(parseMessage('100 млн 24% 36 мес').params, { kind: 'cons', lang: 'ru', rate: 24, months: 36, loan: 100e6 });
  assert.equal(parseMessage('50 000 000 26% 3 года').params.loan, 50e6);
  assert.equal(parseMessage('500 млн 22,5% 24').params.months, 24);
  const m = parseMessage('ипотека 800 млн взнос 25% 18% 15 лет дифф').params;
  assert.deepEqual([m.kind, m.price, m.dp, m.rate, m.months, m.type], ['mort', 800e6, 25, 18, 180, 'dif']);
  assert.deepEqual(parseMessage('привет').missing.length, 3);
});

test('аннуитет совпадает со стандартной формулой', () => {
  const s = summary(normalize({ loan: 100e6, months: 36, rate: 26 }));
  assert.equal(Math.round(s.first.reg), 4029062);
  assert.equal(s.rows.length, 36);
  assert.equal(s.last.bal, 0);
});

test('взнос уменьшает сумму кредита', () => {
  assert.equal(normalize({ kind: 'mort', price: 800e6, dp: 25, months: 180, rate: 18 }).loan, 600e6);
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
  const buf = await buildPdf(normalize({ loan: 50e6, months: 12, rate: 24 }));
  assert.equal(buf.subarray(0, 4).toString(), '%PDF');
});

test('узбекский: язык сообщения и PDF', async () => {
  const { params, missing } = parseMessage('avto 300 mln vznos 30% 24 foiz 4 yil');
  assert.equal(params.lang, 'uz');
  assert.equal(missing.length, 0);
  assert.equal(parseMessage('100 млн 24% 36 мес').params.lang, 'ru');
  const p = normalize(params);
  assert.equal(p.lang, 'uz');
  const buf = await buildPdf(p);
  assert.equal(buf.subarray(0, 4).toString(), '%PDF');
});
