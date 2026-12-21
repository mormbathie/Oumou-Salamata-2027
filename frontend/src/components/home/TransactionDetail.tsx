import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronLeft, ReceiptText, Share2, HandCoins, ArrowUpRight, FileCheck2 } from 'lucide-react';
import { t, locale } from '../../i18n/index';
import { receiptsApi } from '../../services/api';
import { registerBackCloser } from '../../live/backButton';
import { GroupedReceiptButtons } from '../GroupedReceiptButtons';
import { useAuth } from '../../auth/AuthContext';

export const METHOD_LABELS: Record<string, string> = { CASH: 'Espèces', WAVE: 'Wave', ORANGE_MONEY: 'Orange Money', BANK_TRANSFER: 'Virement bancaire', BANK: 'Virement / banque', CHECK: 'Chèque', OTHER: 'Autre' };
export const methodLabel = (method?: string) => t(METHOD_LABELS[method || ''] || method || '—');
export const francs = (value: number) => `${Math.round(value || 0).toLocaleString(locale())} F`;
const dateTime = (value?: string) => value ? new Date(value).toLocaleString(locale(), { timeZone: 'Africa/Dakar', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
const dateOnly = (value?: string) => value ? new Date(value).toLocaleDateString(locale(), { timeZone: 'Africa/Dakar', day: 'numeric', month: 'long', year: 'numeric' }) : '—';

/** What a row of the home or of a history opens: a school payment or a line of the association's cash book. */
export type Transaction = { kind: 'payment'; payment: any } | { kind: 'ape'; entry: any };

export const pupilName = (payment: any) => payment?.invoice?.student ? `${payment.invoice.student.firstName} ${payment.invoice.student.lastName}` : t('Élève');

/** Full screen detail of one transaction, like a payment app: big amount, actions, then every detail. */
export const TransactionDetail: React.FC<{ transaction: Transaction; onClose: () => void }> = ({ transaction, onClose }) => {
  const navigate = useNavigate();
  const { hasRole } = useAuth();
  const [message, setMessage] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => registerBackCloser('transaction-detail', onClose), [onClose]);

  const payment = transaction.kind === 'payment' ? transaction.payment : null;
  const entry = transaction.kind === 'ape' ? transaction.entry : null;
  const cancelled = Boolean(payment?.cancelledAt || entry?.cancelledAt);
  const out = entry?.direction === 'OUT';
  const amount = payment ? Number(payment.amount) : Number(entry?.amount || 0);
  const refunded = Number(payment?.refunded || 0);
  const Icon = payment ? ReceiptText : out ? ArrowUpRight : HandCoins;
  const tone = cancelled ? 'bg-slate-200 text-slate-500' : out ? 'bg-rose-100 text-rose-600' : payment ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700';
  const sentence = payment ? `${t('Reçu pour')} ${pupilName(payment)}` : out ? `${t('Dépense')} · ${entry.label}` : `${t('Entrée')} · ${entry.label}`;

  const status = cancelled
    ? <span className="text-rose-600">{t('Annulé')}{(payment?.cancellationReason || entry?.cancellationReason) ? ` — ${payment?.cancellationReason || entry?.cancellationReason}` : ''}</span>
    : <span className="text-emerald-700">✓ {t('Effectué')}{refunded > 0 ? <span className="text-amber-600"> · {t('remboursé')} {francs(refunded)}</span> : null}</span>;

  const rows: [string, React.ReactNode][] = payment ? [
    ['Montant reçu', francs(amount)],
    ['Statut', status],
    ['Moyen de paiement', methodLabel(payment.paymentMethod)],
    ['Date et heure', dateTime(payment.paymentDate)],
    ['Élève', payment.invoice?.student ? `${pupilName(payment)} (${payment.invoice.student.matricule || '—'})` : '—'],
    ['Objet', payment.invoice?.title || '—'],
    ['Facture', payment.invoice?.invoiceNumber || '—'],
    ['N° de reçu', payment.paymentNumber],
    ['Référence', payment.reference || ''],
    ['Encaissé par', payment.receivedBy || ''],
    ['Annulé par', payment.cancelledByName || ''],
    ['Note', payment.notes || ''],
  ] : [
    [out ? 'Montant dépensé' : 'Montant reçu', francs(amount)],
    ['Statut', status],
    ['Type', t(out ? 'Dépense de l’APE' : 'Entrée de l’APE')],
    ['Moyen de paiement', methodLabel(entry.paymentMethod)],
    ['Date', dateOnly(entry.date)],
    ['Enregistré le', dateTime(entry.createdAt)],
    ['N°', entry.number],
    ['Enregistré par', entry.actorName || ''],
    ['Annulé par', entry.cancelledByName || ''],
    ['Note', entry.note || ''],
  ];

  const summary = () => [sentence, `${t('Montant')} : ${out ? '−' : ''}${francs(amount)}`, `${t('Statut')} : ${cancelled ? t('Annulé') : t('Effectué')}`,
    `${t('Date')} : ${payment ? dateTime(payment.paymentDate) : dateOnly(entry.date)}`, `${t('N°')} : ${payment?.paymentNumber || entry?.number}`, payment ? `${t('Moyen de paiement')} : ${methodLabel(payment.paymentMethod)}` : ''].filter(Boolean).join('\n');
  const share = async () => {
    const text = summary();
    try {
      if (navigator.share) { await navigator.share({ title: t('Transaction'), text }); return; }
      await navigator.clipboard.writeText(text); setMessage(t('Détails copiés dans le presse-papiers.'));
    } catch (error: any) { if (error?.name !== 'AbortError') setMessage(t('Partage impossible sur cet appareil.')); }
  };
  const receipt = async () => {
    if (!payment || busy) return;
    setBusy(true); setMessage('');
    try { const stamp = await receiptsApi.seal(payment.id); onClose(); navigate(stamp.path); }
    catch (error: any) { setMessage(error?.response?.data?.message || t('Reçu indisponible.')); }
    finally { setBusy(false); }
  };

  return (
    <div role="dialog" aria-modal="true" data-back-layer="transaction-detail" className="fixed inset-0 z-[60] overflow-y-auto bg-slate-100">
      <div className="mx-auto max-w-lg px-4 pb-10 pt-4">
        <button type="button" onClick={onClose} aria-label={t('Retour')} className="flex h-11 w-11 items-center justify-center rounded-full text-slate-800 active:bg-slate-200"><ChevronLeft className="h-7 w-7" /></button>
        <div className="mt-4 flex flex-col items-center text-center">
          <span className={`flex h-16 w-16 items-center justify-center rounded-2xl ${tone}`}><Icon className="h-8 w-8" /></span>
          <p className={`mt-4 text-4xl font-black tracking-tight text-slate-900 ${cancelled ? 'line-through decoration-2 text-slate-400' : ''}`}>{out ? '−' : payment ? '+' : ''}{francs(amount)}</p>
          <p className="mt-2 px-4 text-[15px] text-slate-800">{sentence}</p>
        </div>
        <section className={`mt-6 grid ${payment ? 'grid-cols-2' : 'grid-cols-1'} rounded-2xl bg-white py-5`}>
          {payment && <button type="button" disabled={busy} onClick={() => void receipt()} className="flex flex-col items-center gap-2 active:scale-95 transition disabled:opacity-50">
            <span className="flex h-14 w-14 items-center justify-center rounded-full bg-emerald-600 text-white"><FileCheck2 className="h-6 w-6" /></span>
            <span className="text-sm font-semibold text-emerald-700">{t(busy ? 'Ouverture…' : 'Voir le reçu')}</span>
          </button>}
          <button type="button" onClick={() => void share()} className="flex flex-col items-center gap-2 active:scale-95 transition">
            <span className="flex h-14 w-14 items-center justify-center rounded-full bg-slate-100 text-slate-700"><Share2 className="h-6 w-6" /></span>
            <span className="text-sm font-semibold text-slate-800">{t('Partager')}</span>
          </button>
        </section>
        {payment?.batchId && !cancelled && hasRole(['ADMIN', 'DIRECTEUR', 'COMPTABLE']) && <section className="mt-3 rounded-2xl bg-white p-4">
          <p className="mb-2 text-sm font-semibold text-slate-800">{t('Ce paiement fait partie d’un règlement groupé :')}</p>
          <GroupedReceiptButtons batchId={payment.batchId} />
        </section>}
        {message && <p role="status" className="mt-3 rounded-xl bg-white p-3 text-center text-sm text-slate-700">{message}</p>}
        <dl className="mt-4 divide-y divide-slate-100 rounded-2xl bg-white px-5">
          {rows.filter(([, value]) => value !== '' && value != null).map(([label, value]) => (
            <div key={label} className="flex items-start justify-between gap-4 py-3.5">
              <dt className="shrink-0 text-[15px] text-slate-800">{t(label)}</dt>
              <dd className="min-w-0 break-words text-end text-[15px] text-slate-500">{value}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
};
