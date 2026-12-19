// PDF с графиком платежей в стиле сайта: логотип, параметры, таблица по месяцам с итогами по годам.
import PDFDocument from 'pdfkit';
import { fileURLToPath } from 'node:url';
import { KINDS, summary, money, dstr, term, rateStr } from './calc.js';

const here = p => fileURLToPath(new URL(p, import.meta.url));
const FONT = here('../fonts/Onest-Regular.ttf');
const FONT_B = here('../fonts/Onest-SemiBold.ttf');
const LOGO = here('../assets/logo.png');

const C = { teal: '#02a2b7', tealText: '#00808f', soft: '#e2f5f8', ink: '#110c30', mut: '#6b7078', line: '#e3e8ea', zebra: '#f7f8f9' };
const W = 595.28, H = 841.89, M = 40;

export function buildPdf(p) {
  const { rows, total, interest, first, last } = summary(p);
  const doc = new PDFDocument({ size: 'A4', margin: 0, bufferPages: true, info: { Title: 'График платежей', Author: 'TBC Bank' } });
  doc.registerFont('r', FONT).registerFont('b', FONT_B);
  const chunks = [];
  doc.on('data', c => chunks.push(c));
  const done = new Promise(res => doc.on('end', () => res(Buffer.concat(chunks))));

  const kind = KINDS[p.kind];
  const today = dstr(new Date(Date.now() + 5 * 3600e3));

  const header = () => {
    doc.image(LOGO, M, 26, { height: 30 });
    doc.font('b').fontSize(15).fillColor(C.ink).text('График платежей', M, 26, { width: W - 2 * M, align: 'right' });
    doc.font('r').fontSize(9).fillColor(C.mut).text(`${kind.name} · ${today}`, M, 46, { width: W - 2 * M, align: 'right' });
    doc.rect(0, 74, W, 4).fill(C.teal);
    return 96;
  };

  let y = header();

  // параметры
  const cells = [
    ...(p.price ? [[kind.price, money(p.price)], ['Первоначальный взнос', `${money(p.price * p.dp / 100)} (${rateStr(p.dp)})`]] : []),
    ['Сумма кредита', money(p.loan)],
    ['Ставка', `${rateStr(p.rate)} годовых`],
    ['Срок', term(rows.length)],
    ['Тип платежа', p.type === 'ann' ? 'Аннуитетный' : 'Дифференцированный'],
    [p.type === 'ann' ? 'Ежемесячный платёж' : 'Первый платёж', money(first.reg), 1],
    ['Переплата', money(interest), 1],
    ['Всего выплат', money(total)],
    ...(p.extra > 0 ? [['Досрочно каждый месяц', money(p.extra)]] : []),
    ['Первый / последний платёж', `${dstr(first.d)} / ${dstr(last.d)}`],
  ];
  doc.font('b').fontSize(11).fillColor(C.ink).text('Параметры кредита', M, y);
  y += 20;
  const cw = (W - 2 * M) / 3, ch = 38;
  cells.forEach(([l, v, hl], j) => {
    const x = M + (j % 3) * cw, yy = y + Math.floor(j / 3) * ch;
    if (hl) doc.rect(x, yy, cw, ch).fill(C.soft);
    doc.rect(x, yy, cw, ch).lineWidth(0.6).strokeColor(C.line).stroke();
    doc.font('r').fontSize(8).fillColor(C.mut).text(l, x + 10, yy + 7, { width: cw - 20 });
    doc.font('b').fontSize(10.5).fillColor(hl ? C.tealText : C.ink).text(v, x + 10, yy + 19, { width: cw - 20, lineBreak: false });
  });
  y += Math.ceil(cells.length / 3) * ch + 22;
  doc.font('b').fontSize(11).fillColor(C.ink).text('График', M, y);
  y += 20;

  // таблица
  const cols = [
    ['№', 34, 'left'], ['Дата', 70, 'left'], ['Платёж', 95, 'right'],
    ['Основной долг', 95, 'right'], ['Проценты', 95, 'right'], ['Остаток', W - 2 * M - 389, 'right'],
  ];
  const rh = 17, bottom = H - 50;
  const thead = () => {
    doc.rect(M, y, W - 2 * M, rh + 3).fill(C.teal);
    let x = M;
    for (const [t, w, a] of cols) { doc.font('b').fontSize(8.5).fillColor('#fff').text(t, x + 6, y + 6, { width: w - 12, align: a }); x += w; }
    y += rh + 3;
  };
  const row = (vals, { bg, bold, tealCol } = {}) => {
    if (y + rh > bottom) { doc.addPage(); y = header(); thead(); }
    if (bg) doc.rect(M, y, W - 2 * M, rh).fill(bg);
    let x = M;
    vals.forEach((v, j) => {
      const [, w, a] = cols[j];
      doc.font(bold ? 'b' : 'r').fontSize(8.5).fillColor(j === 4 && tealCol ? C.tealText : C.ink)
        .text(v, x + 6, y + 4.5, { width: w - 12, align: a, lineBreak: false });
      x += w;
    });
    doc.moveTo(M, y + rh).lineTo(W - M, y + rh).lineWidth(0.4).strokeColor(C.line).stroke();
    y += rh;
  };
  thead();
  const multi = rows.length > 12;
  let yr = null, yp = 0, yi = 0, yt = 0, n = 0;
  const yrow = () => row([String(yr), 'Итого за год', money(yt), money(yp), money(yi), ''], { bg: C.soft, bold: true });
  for (const r of rows) {
    const yy = r.d.getUTCFullYear();
    if (multi && yr !== null && yy !== yr) { yrow(); yp = yi = yt = 0; }
    yr = yy; yp += r.pr; yi += r.int; yt += r.pay;
    row([String(r.k), dstr(r.d), money(r.pay), money(r.pr), money(r.int), money(r.bal)], { bg: n++ % 2 ? C.zebra : null, tealCol: true });
  }
  if (multi) yrow();

  // подвал на каждой странице
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(i);
    doc.moveTo(M, H - 34).lineTo(W - M, H - 34).lineWidth(0.4).strokeColor(C.line).stroke();
    doc.font('r').fontSize(7.5).fillColor(C.mut)
      .text('Расчёт ориентировочный: банк может учитывать страховку, комиссии и точное число дней.', M, H - 26, { width: 400, lineBreak: false })
      .text(`Стр. ${i + 1} из ${range.count}`, W - M - 100, H - 26, { width: 100, align: 'right', lineBreak: false });
  }
  doc.end();
  return done;
}

export function fileName(p) {
  const s = p.loan >= 1e9 ? `${Math.round(p.loan / 1e8) / 10}mlrd` : p.loan >= 1e6 ? `${Math.round(p.loan / 1e5) / 10}mln` : String(p.loan);
  return `grafik-${p.kind}-${s.replace('.', ',')}-${p.months}m.pdf`;
}
