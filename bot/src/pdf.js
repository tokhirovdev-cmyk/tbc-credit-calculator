// PDF с графиком платежей в стиле сайта: логотип, параметры, таблица по месяцам с итогами по годам.
import PDFDocument from 'pdfkit';
import { fileURLToPath } from 'node:url';
import { KINDS, L, summary, money as moneyL, dstr, term as termL, rateStr } from './calc.js';

const here = p => fileURLToPath(new URL(p, import.meta.url));
const FONT = here('../fonts/Onest-Regular.ttf');
const FONT_B = here('../fonts/Onest-SemiBold.ttf');
const LOGO = here('../assets/logo.png');

const C = { teal: '#02a2b7', tealText: '#00808f', soft: '#e2f5f8', ink: '#110c30', mut: '#6b7078', line: '#e3e8ea', zebra: '#f7f8f9' };
const W = 595.28, H = 841.89, M = 40;

export function buildPdf(p) {
  const { rows, total, interest, first, last } = summary(p);
  const lg = p.lang, T = (ru, uz) => L(lg, ru, uz);
  const money = v => moneyL(v, lg), term = m => termL(m, lg);
  const doc = new PDFDocument({ size: 'A4', margin: 0, bufferPages: true, info: { Title: L(p.lang, 'График платежей', 'To‘lovlar jadvali'), Author: 'TBC Bank' } });
  doc.registerFont('r', FONT).registerFont('b', FONT_B);
  const chunks = [];
  doc.on('data', c => chunks.push(c));
  const done = new Promise(res => doc.on('end', () => res(Buffer.concat(chunks))));

  const kind = KINDS[p.kind];
  const today = dstr(new Date(Date.now() + 5 * 3600e3));

  const header = () => {
    doc.image(LOGO, M, 26, { height: 30 });
    doc.font('b').fontSize(15).fillColor(C.ink).text(T('График платежей', 'To‘lovlar jadvali'), M, 26, { width: W - 2 * M, align: 'right' });
    doc.font('r').fontSize(9).fillColor(C.mut).text(`${kind.name[lg]} · ${today}`, M, 46, { width: W - 2 * M, align: 'right' });
    doc.rect(0, 74, W, 4).fill(C.teal);
    return 96;
  };

  let y = header();

  // параметры
  const cells = [
    ...(p.price ? [[kind.price[lg], money(p.price)], [T('Первоначальный взнос', 'Boshlang‘ich to‘lov'), `${money(p.price * p.dp / 100)} (${rateStr(p.dp)})`]] : []),
    [T('Сумма кредита', 'Kredit summasi'), money(p.loan)],
    [T('Ставка', 'Stavka'), `${rateStr(p.rate)} ${T('годовых', 'yillik')}`],
    [T('Срок', 'Muddat'), term(rows.length)],
    [T('Тип платежа', 'To‘lov turi'), p.type === 'ann' ? T('Аннуитетный', 'Annuitet') : T('Дифференцированный', 'Differensial')],
    [p.type === 'ann' ? T('Ежемесячный платёж', 'Oylik to‘lov') : T('Первый платёж', 'Birinchi to‘lov'), money(first.reg), 1],
    [T('Переплата', 'Ortiqcha to‘lov'), money(interest), 1],
    [T('Всего выплат', 'Jami to‘lovlar'), money(total)],
    ...(p.extra > 0 ? [[T('Досрочно каждый месяц', 'Har oy muddatidan oldin'), money(p.extra)]] : []),
    [T('Первый / последний платёж', 'Birinchi / oxirgi to‘lov'), `${dstr(first.d)} / ${dstr(last.d)}`],
  ];
  doc.font('b').fontSize(11).fillColor(C.ink).text(T('Параметры кредита', 'Kredit parametrlari'), M, y);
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
  doc.font('b').fontSize(11).fillColor(C.ink).text(T('График', 'Jadval'), M, y);
  y += 20;

  // таблица
  const cols = [
    ['№', 34, 'left'], [T('Дата', 'Sana'), 70, 'left'], [T('Платёж', 'To‘lov'), 95, 'right'],
    [T('Основной долг', 'Asosiy qarz'), 95, 'right'], [T('Проценты', 'Foizlar'), 95, 'right'], [T('Остаток', 'Qoldiq'), W - 2 * M - 389, 'right'],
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
  const yrow = () => row([String(yr), T('Итого за год', 'Yil yakuni'), money(yt), money(yp), money(yi), ''], { bg: C.soft, bold: true });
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
      .text(T('Расчёт ориентировочный: банк может учитывать страховку, комиссии и точное число дней.', 'Hisob-kitob taxminiy: bank sug‘urta, komissiyalar va kunlar sonini hisobga olishi mumkin.'), M, H - 26, { width: 400, lineBreak: false })
      .text(T(`Стр. ${i + 1} из ${range.count}`, `${i + 1}/${range.count}-bet`), W - M - 100, H - 26, { width: 100, align: 'right', lineBreak: false });
  }
  doc.end();
  return done;
}

export function fileName(p) {
  const s = p.loan >= 1e9 ? `${Math.round(p.loan / 1e8) / 10}mlrd` : p.loan >= 1e6 ? `${Math.round(p.loan / 1e5) / 10}mln` : String(p.loan);
  return `${p.lang === 'uz' ? 'jadval' : 'grafik'}-${p.kind}-${s.replace('.', ',')}-${p.months}m.pdf`;
}
