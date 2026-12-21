import { school } from '../config/school';
import { getLanguage, t } from '../i18n';
import { cleanFileName } from './financialPrint';
import { marksHtml, schoolMarks, type SchoolMarks } from './schoolMarks';

const escape = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const TERMS: Record<string, string> = { TRIMESTRE_1: '1er Trimestre', TRIMESTRE_2: 'Second term', TRIMESTRE_3: 'Third term' };

/** The Arabic report card is written in Arabic, right to left; its figures stay 0-9. */
const ARABIC = {
  title: 'كشف النقاط', year: 'السنة الدراسية', matricule: 'رقم التسجيل', className: 'القسم',
  subject: 'المادة', barème: 'الدرجة الكاملة', note: 'الدرجة المحصلة', appreciation: 'التقدير', total: 'المجموع العام',
  average: 'المعدل', rank: 'الرتبة', classAverage: 'معدل القسم',
  teacher: 'توقيع المعلم', director: 'تأشيرة المدير', parent: 'توقيع ولي الأمر',
  terms: { TRIMESTRE_1: 'الفصل الدراسي الأول', TRIMESTRE_2: 'الفصل الدراسي الثاني', TRIMESTRE_3: 'الفصل الدراسي الثالث' } as Record<string, string>,
};
/** Appreciations given by the server (see appreciationOn10), in Arabic. */
const ARABIC_APPRECIATIONS: Record<string, string> = {
  'Très bien - Félicitations': 'حسن جدا - تهانينا',
  'Bien - Tableau d\'honneur': 'حسن - لوحة الشرف',
  'Assez bien - Encouragements': 'مستحسن - تشجيعات',
  'Passable': 'مقبول',
  'Insuffisant - Doit redoubler d\'efforts': 'ضعيف - عليه مضاعفة الجهود',
};
export const arabicAppreciation = (text: unknown) => ARABIC_APPRECIATIONS[String(text ?? '')] ?? String(text ?? '');

/** Figures kept left to right inside Arabic text, e.g. "8.94 / 10". */
const figure = (value: unknown) => `<span dir="ltr">${escape(value)}</span>`;

/**
 * One A4 page (`.sheet`, as htmlToPdf expects): letterhead, pupil, marks, average and rank, then the signatures
 * and the school's contacts kept at the foot of the page, with room to sign. An Arabic report card (track AR) is
 * entirely in Arabic and right to left.
 */
export function reportCardHtml(card: any, autoPrint = true, marks: SchoolMarks | null = null) {
  return reportCardsHtml([card], autoPrint, marks);
}

/** Several report cards (a whole class) in one document: one A4 page each, in the given order. */
export function reportCardsHtml(cards: any[], autoPrint = true, marks: SchoolMarks | null = null) {
  const parts = cards.map(card => reportCardParts(card, marks));
  const first = parts[0] || reportCardParts({}, marks);
  const title = cards.length === 1 ? `${escape(t('Bulletin de notes'))} — ${escape(cards[0].student?.firstName)} ${escape(cards[0].student?.lastName)}` : escape(t('Bulletins de la classe'));
  return `<!doctype html><html lang="${first.lang}" dir="${first.rtl ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><title>${title}</title><style>${first.style(autoPrint)}
.sheet{break-after:page;page-break-after:always}.sheet:last-child{break-after:auto;page-break-after:auto}
</style></head><body>${parts.map(part => part.sheet).join('')}${autoPrint ? `<script>window.addEventListener('load',function(){window.focus();window.print()})</script>` : ''}</body></html>`;
}

function reportCardParts(card: any, marks: SchoolMarks | null) {
  const ar = card.track === 'AR';
  const lang = getLanguage();
  const rtl = ar || lang === 'ar';
  const L = ar ? {
    title: ARABIC.title, term: ARABIC.terms[card.term] || String(card.term || ''), year: ARABIC.year, matricule: ARABIC.matricule, className: ARABIC.className,
    subject: ARABIC.subject, barème: ARABIC.barème, note: ARABIC.note, appreciation: ARABIC.appreciation, total: ARABIC.total,
    average: ARABIC.average, rank: ARABIC.rank, classAverage: ARABIC.classAverage, teacher: ARABIC.teacher, director: ARABIC.director, parent: ARABIC.parent,
  } : {
    title: t('Bulletin de notes'), term: t(TERMS[card.term] || String(card.term || '')), year: t('Année scolaire'), matricule: t('Matricule'), className: t('Class'),
    subject: t('Subject'), barème: t('Barème'), note: t('Note'), appreciation: t('Appréciation'), total: t('OVERALL TOTAL'),
    average: t('Moyenne'), rank: t('Student Rank'), classAverage: t('Class Average'), teacher: t('Teacher'), director: t('Principal’s Approval'), parent: t('Parent’s Signature'),
  };
  const appreciation = (text: unknown) => ar ? arabicAppreciation(text) : String(text ?? '');
  const year = card.academicYear?.name || school.year;
  const className = ar && card.arabicClass?.name ? card.arabicClass.name : card.classroom?.name;
  const rows = (card.subjectBreakdown || []).map((line: any) => `<tr><td dir="auto">${escape(line.subjectName)}</td><td class="num">${figure(line.score)}</td><td class="num">${figure(line.maxScore)}</td><td dir="auto">${escape(line.remarks || appreciation(line.appreciation))}</td></tr>`).join('');
  const style = (autoPrint: boolean) => `
@page{size:A4;margin:0}*{box-sizing:border-box}html,body{margin:0;background:#fff}
body{font:12px/1.45 Arial,'Noto Naskh Arabic','Noto Sans Arabic',Tahoma,sans-serif;color:#172c25;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.sheet{width:210mm;height:297mm;padding:14mm 15mm 12mm;display:flex;flex-direction:column;overflow:hidden;background:#fff}
header{display:flex;align-items:center;gap:18px;border-bottom:2px solid #167341;padding-bottom:10px}
header img{width:105px;height:100px;object-fit:contain}header h1{font-size:16px;text-transform:uppercase;margin:0 0 4px;color:#14532d}header p{font-size:11px;margin:2px 0}
.title{display:flex;justify-content:space-between;align-items:baseline;margin:14px 0 10px}
.title h2{margin:0;font-size:15px;text-transform:uppercase;color:#14532d}.title span{font-size:12px;color:#475569}
.pupil{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;border:1px solid #d1ddd5;border-radius:6px;padding:8px 10px;margin-bottom:12px}
.pupil b{font-size:13px;text-transform:uppercase}
table{width:100%;border-collapse:collapse}th,td{padding:6px 8px;border:1px solid #d1ddd5;text-align:start}th{background:#ecfdf5}
.num{text-align:center;width:16%}tr.total th{background:#ecfdf5}
.results{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-top:12px}
.results div{border:1px solid #d1ddd5;border-radius:6px;padding:7px 9px}.results span.label{display:block;font-size:10px;color:#586a60;text-transform:uppercase}.results strong{font-size:14px}
.appreciation{margin-top:8px}
.foot{margin-top:auto}
.signatures{display:grid;grid-template-columns:repeat(3,1fr);gap:14px;border-top:1px dashed #9ca3af;padding-top:8px}
.signatures>div{height:30mm;font-weight:bold;color:#334155}.signatures>div:nth-child(2){text-align:center;position:relative}.signatures>div:last-child{text-align:end}
.marks{position:absolute;left:50%;top:5mm;width:46mm;height:25mm;transform:translateX(-50%)}.marks .stamp{position:absolute;left:3mm;top:0;width:25mm;height:25mm;object-fit:contain;opacity:.92}.marks .signature{position:absolute;right:0;bottom:1mm;width:26mm;height:12mm;object-fit:contain}
footer{text-align:center;color:#64748b;font-size:10px;border-top:1px solid #e2e8f0;padding-top:6px}
${rtl ? 'body{font-size:13px}th,td{font-size:13px}.title h2{font-size:17px}.results span.label{font-size:12px}.signatures div{font-size:13px}' : ''}
${autoPrint ? '@media screen{body{background:#e2e8f0}.sheet{margin:10mm auto;box-shadow:0 2px 10px rgba(0,0,0,.15)}}' : ''}`;
  const sheet = `<div class="sheet" lang="${ar ? 'ar' : lang}" dir="${rtl ? 'rtl' : 'ltr'}">
<header><img src="${escape(new URL(school.logo, window.location.origin).href)}" alt="${escape(school.name)}"><div dir="ltr" style="text-align:${rtl ? 'right' : 'left'}"><h1>${escape(school.name)}</h1><p>${escape(school.address)}</p><p>${escape(school.phones.join(' / '))}</p><p>${escape(school.email)} · ${escape(school.website)}</p></div></header>
<div class="title"><h2>${escape(L.title)} — ${escape(L.term)}</h2><span>${escape(L.year)} ${figure(year)}</span></div>
<div class="pupil"><b dir="auto">${escape(card.student?.firstName)} ${escape(card.student?.lastName)}</b><span>${escape(L.matricule)} : ${figure(card.student?.matricule)} · ${escape(L.className)} : <span dir="auto">${escape(className)}</span></span></div>
<table><thead><tr><th>${escape(L.subject)}</th><th class="num">${escape(L.note)}</th><th class="num">${escape(L.barème)}</th><th>${escape(L.appreciation)}</th></tr></thead><tbody>${rows}<tr class="total"><th>${escape(L.total)}</th><th class="num">${figure(card.totalScore)}</th><th class="num">${figure(card.totalMaxScore)}</th><th></th></tr></tbody></table>
<div class="results"><div><span class="label">${escape(L.average)}</span><strong>${figure(`${card.overallAverage} / 10`)}</strong></div><div><span class="label">${escape(L.rank)}</span><strong>${figure(card.rank ?? '—')}</strong></div><div><span class="label">${escape(L.classAverage)}</span><strong>${figure(`${card.classAverage ?? '—'} / 10`)}</strong></div></div>
<p class="appreciation"><b>${escape(L.appreciation)} :</b> ${escape(appreciation(card.appreciation))}</p>
<div class="foot"><div class="signatures"><div>${escape(L.teacher)}</div><div>${escape(L.director)}${marksHtml(marks)}</div><div>${escape(L.parent)}</div></div>
<footer dir="ltr">${escape(school.phones.join(' / '))} · ${escape(school.email)} · ${escape(school.website)}</footer></div>
</div>`;
  return { lang: ar ? 'ar' : lang, rtl, style, sheet };
}

export function printReportCard(card: any) {
  const w = window.open('', '_blank', 'width=900,height=850');
  if (!w) { window.alert(t('Allow pop-ups to print the receipt.')); return; }
  w.opener = null;
  // The window is opened on the click (pop-up blockers), then filled once the director's stamp is read.
  void schoolMarks().then(marks => { w.document.open(); w.document.write(reportCardHtml(card, true, marks)); w.document.close(); });
}

/** Prints the report cards of a whole class in one go (one page per pupil, one print dialog). */
export function printReportCards(load: () => Promise<any[]>) {
  const w = window.open('', '_blank', 'width=900,height=850');
  if (!w) { window.alert(t('Allow pop-ups to print the receipt.')); return Promise.resolve(); }
  w.opener = null;
  w.document.write(`<p style="font:14px Arial;padding:20px">${escape(t('Préparation des bulletins…'))}</p>`);
  return Promise.all([load(), schoolMarks()]).then(([cards, marks]) => {
    if (!cards.length) { w.close(); return; }
    w.document.open(); w.document.write(reportCardsHtml(cards, true, marks)); w.document.close();
  }).catch(error => { w.close(); throw error; });
}

/** Downloads the report cards of a whole class as one PDF, one A4 page per pupil. */
export async function downloadReportCardsPdf(cards: any[], fileName: string) {
  await renderPdf(cards, cleanFileName(fileName) || 'bulletins');
}

/** Downloads the report card as an A4 PDF, page for page as it prints. File: "Bulletin-Mamadou-Saliou-Diallo-TRIMESTRE-1.pdf". */
export async function downloadReportCardPdf(card: any) {
  await renderPdf([card], cleanFileName(`Bulletin ${card.student?.firstName || ''} ${card.student?.lastName || ''} ${card.term || ''}`) || 'bulletin');
}

async function renderPdf(cards: any[], name: string) {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas'), import('jspdf')]);
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  Object.assign(frame.style, { position: 'fixed', left: '-10000px', top: '0', width: '210mm', height: '297mm', border: '0' });
  document.body.appendChild(frame);
  try {
    const doc = frame.contentDocument!;
    const marks = await schoolMarks();
    doc.open(); doc.write(reportCardsHtml(cards, false, marks)); doc.close();
    await Promise.all(Array.from(doc.images).map(image => image.complete ? Promise.resolve() : new Promise(done => { image.onload = image.onerror = () => done(null); })));
    await doc.fonts?.ready;
    const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const sheets = Array.from(doc.querySelectorAll('.sheet')) as HTMLElement[];
    for (const [index, sheet] of sheets.entries()) {
      const canvas = await html2canvas(sheet, { scale: 2, backgroundColor: '#ffffff', useCORS: true, logging: false });
      if (index > 0) pdf.addPage('a4', 'portrait');
      pdf.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, 210, 297);
    }
    pdf.save(`${name}.pdf`);
  } finally {
    frame.remove();
  }
}
