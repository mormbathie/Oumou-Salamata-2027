import { useState } from 'react';
import { Download, Printer } from 'lucide-react';
import { financesApi } from '../services/api';
import { t, translateMessage } from '../i18n/index';
import { downloadGroupedDocument, printGroupedDocument, receiptDocument } from '../utils/groupedPrint';

/**
 * Print or download again the grouped receipt of payments recorded together (several months, a family,
 * the whole year): the receipt is read from the server each time, so a cancelled line is left out.
 */
export function GroupedReceiptButtons({ batchId, className = '' }: { batchId?: string | null; className?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!batchId) return null;
  const run = async (action: 'print' | 'pdf') => {
    if (busy) return;
    // The print window must open during the click, before the receipt is fetched, or the browser blocks it.
    const win = action === 'print' ? window.open('', '_blank', 'width=900,height=850') : null;
    setBusy(true); setError('');
    try {
      const doc = receiptDocument(await financesApi.batchReceipt(batchId));
      if (action === 'pdf') await downloadGroupedDocument(doc);
      else printGroupedDocument(doc, win);
    } catch (e: any) {
      win?.close();
      const message = e?.response?.data?.message;
      setError(message ? translateMessage(Array.isArray(message) ? message.join(' ') : message) : t('Le PDF n’a pas pu être créé.'));
    } finally { setBusy(false); }
  };
  return <div className={`flex flex-wrap items-center gap-2 ${className}`}>
    <button type="button" disabled={busy} onClick={() => void run('pdf')} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">
      <Download className="h-3.5 w-3.5" />{t(busy ? 'Chargement…' : 'Reçu groupé (PDF)')}</button>
    <button type="button" disabled={busy} onClick={() => void run('print')} className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-3 py-2 text-xs font-semibold text-emerald-800 disabled:opacity-50">
      <Printer className="h-3.5 w-3.5" />{t('Imprimer le reçu groupé')}</button>
    {error && <p role="alert" className="w-full text-xs text-rose-700">{error}</p>}
  </div>;
}
