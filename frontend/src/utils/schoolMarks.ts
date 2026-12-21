import { receiptsApi, type ReceiptStamp } from '../services/api';

/** The director's stamp and signature (Informations de l'école), printed on report cards and electronic receipts. */
export type SchoolMarks = ReceiptStamp;

let cached: Promise<SchoolMarks | null> | null = null;

/** Read once per session; a failure is not kept, so the next document tries again. */
export function schoolMarks(): Promise<SchoolMarks | null> {
  if (!cached) cached = receiptsApi.marks().catch(() => { cached = null; return null; });
  return cached;
}

/** After the direction saves a new stamp or signature. */
export function forgetSchoolMarks() { cached = null; }

const escape = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

/** Stamp with the signature over it, sized by the caller's CSS (`.marks`); empty when nothing was saved. */
export function marksHtml(marks: SchoolMarks | null | undefined) {
  if (!marks?.stamp && !marks?.signature) return '';
  return `<span class="marks">${marks.stamp ? `<img class="stamp" src="${escape(marks.stamp)}" alt="">` : ''}${marks.signature ? `<img class="signature" src="${escape(marks.signature)}" alt="">` : ''}</span>`;
}
