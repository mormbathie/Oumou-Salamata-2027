import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CalendarCheck, Download, Printer, Users, X } from 'lucide-react';
import { financesApi } from '../services/api';
import { locale, t, translateMessage } from '../i18n/index';
import { billingMonthLabel, billingReasons } from '../utils/billing';
import { downloadGroupedDocument, printGroupedDocument, receiptDocument, type GroupedDocument } from '../utils/groupedPrint';

const money = (value: number) => `${new Intl.NumberFormat(locale()).format(Number(value) || 0).replace(/[  ]/g, ' ')} F CFA`;
const METHODS: [string, string][] = [['CASH', 'Espèces'], ['WAVE', 'Wave'], ['ORANGE_MONEY', 'Orange Money'], ['BANK_TRANSFER', 'Virement bancaire'], ['CHECK', 'Chèque']];
const errorText = (e: any) => {
  const message = e?.response?.data?.message;
  return message ? translateMessage(Array.isArray(message) ? message.join(' ') : message) : !e?.response ? t('Connexion perdue. Vérifiez la liste avant de recommencer : le paiement a peut-être été enregistré.') : t('An error occurred.');
};

/** Family billing: every child's unpaid invoices, one payment and one receipt; or the whole year for one child. */
export function FamilyBillingModal({ parentId, onClose }: { parentId: string; onClose: () => void }) {
  const [data, setData] = useState<any>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [method, setMethod] = useState('CASH');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [yearPreview, setYearPreview] = useState<any>(null);
  const [yearConfirmed, setYearConfirmed] = useState(false);
  const [receipt, setReceipt] = useState<any>(null);

  const load = useCallback(async () => {
    try {
      const family = await financesApi.family(parentId);
      setData(family);
      setSelected(family.children.flatMap((child: any) => child.invoices.map((invoice: any) => invoice.id)));
    } catch (e) { setMessage(errorText(e)); }
  }, [parentId]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  const invoices = useMemo(() => (data?.children || []).flatMap((child: any) => child.invoices.map((invoice: any) => ({ ...invoice, child }))), [data]);
  const chosen = invoices.filter((invoice: any) => selected.includes(invoice.id));
  const total = chosen.reduce((sum: number, invoice: any) => sum + invoice.balance, 0);
  const toggle = (id: string) => setSelected(current => current.includes(id) ? current.filter(item => item !== id) : [...current, id]);

  // Built when printed: the date and reference are those of the moment the statement is handed out.
  const statement = (): GroupedDocument => ({
    kind: 'statement', reference: `FF-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${parentId.slice(0, 4).toUpperCase()}`, date: new Date(),
    academicYear: data.academicYear?.name, payer: data.parent, total,
    lines: chosen.map((invoice: any) => ({ amount: invoice.balance, title: invoice.title, type: invoice.type, billingMonth: invoice.billingMonth, invoiceNumber: invoice.invoiceNumber,
      student: { firstName: invoice.child.firstName, lastName: invoice.child.lastName, matricule: invoice.child.matricule, classroom: invoice.child.classroom } })),
  });

  const payFamily = async () => {
    if (!chosen.length || busy) return;
    if (!window.confirm(t('Encaisser {0} pour {1} facture(s) de la famille ?', [money(total), chosen.length]))) return;
    setBusy(true); setMessage(''); setReceipt(null);
    try {
      const result = await financesApi.payFamily(parentId, { invoices: chosen.map((invoice: any) => ({ id: invoice.id, balance: invoice.balance })), paymentMethod: method, reference: reference.trim() || undefined });
      setReceipt(result.receipt); setReference('');
    } catch (e) { setMessage(errorText(e)); }
    finally { setBusy(false); await load(); }
  };

  const previewYear = async (child: any) => {
    setBusy(true); setMessage(''); setYearConfirmed(false);
    try { setYearPreview({ child, ...(await financesApi.yearPreview(child.id)) }); }
    catch (e) { setMessage(errorText(e)); }
    finally { setBusy(false); }
  };

  const payYear = async () => {
    if (!yearPreview || busy || !yearConfirmed) return;
    setBusy(true); setMessage(''); setReceipt(null);
    try {
      const result = await financesApi.payYear(yearPreview.child.id, { paymentMethod: method, reference: reference.trim() || undefined, approvalToken: yearPreview.approvalToken });
      setYearPreview(null); setReceipt(result.receipt); setReference('');
    } catch (e: any) {
      const text = errorText(e);
      // The pupil's invoices changed since the preview: show the new preview so the amounts are checked again.
      if (e?.response?.status === 409) await previewYear(yearPreview.child);
      setMessage(text);
    } finally { setBusy(false); await load(); }
  };

  const yearBlocked = yearPreview?.blocked?.length > 0;

  return <div className="fixed inset-0 z-[80] grid place-items-center bg-slate-900/50 p-3" role="dialog" aria-modal="true" aria-labelledby="family-billing-title">
    <div className="flex max-h-[94vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
      <div className="flex items-center justify-between border-b border-slate-100 p-4">
        <div className="flex items-center gap-2"><Users className="h-5 w-5 text-emerald-700" /><div><h3 id="family-billing-title" className="font-bold text-slate-900">{t('Facture famille')}</h3>
          {data && <p className="text-xs text-slate-500">{data.parent.firstName} {data.parent.lastName} · {data.parent.phone} · {data.academicYear?.name || ''}</p>}</div></div>
        <button onClick={onClose} disabled={busy} aria-label={t('Fermer')} className="rounded-lg p-2 hover:bg-slate-100 disabled:opacity-50"><X className="h-5 w-5" /></button>
      </div>
      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        {message && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{message}</p>}
        {receipt && <div role="status" className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
          <p className="font-semibold text-emerald-900">{t('Paiement enregistré : {0} · reçu {1}', [money(receipt.total), receipt.reference])}</p>
          <div className="flex flex-wrap gap-2">
            <button onClick={() => printGroupedDocument(receiptDocument(receipt))} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-2 text-xs font-semibold text-white"><Printer className="h-3.5 w-3.5" />{t('Imprimer le reçu groupé')}</button>
            <button onClick={() => void downloadGroupedDocument(receiptDocument(receipt)).catch(() => setMessage(t('Le PDF n’a pas pu être créé.')))} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold"><Download className="h-3.5 w-3.5" />{t('Télécharger le PDF')}</button>
          </div>
        </div>}
        {!data ? (!message && <p className="text-sm text-slate-500">{t('Chargement…')}</p>) : data.children.length === 0 ? <p className="text-sm text-slate-500">{t('Aucun enfant inscrit pour ce parent.')}</p> : data.children.map((child: any) => <section key={child.id} className="rounded-xl border border-slate-200 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div><p className="font-semibold text-slate-800">{child.firstName} {child.lastName}</p><p className="text-xs text-slate-500">{child.classroom || t('Sans classe')} · {t('reste à payer {0}', [money(child.balance)])}</p></div>
            {child.enrolled && <button disabled={busy} onClick={() => void previewYear(child)} className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 px-3 py-2 text-xs font-semibold text-emerald-800 disabled:opacity-50"><CalendarCheck className="h-3.5 w-3.5" />{t('Payer toute l’année')}</button>}
          </div>
          {child.invoices.length === 0 ? <p className="mt-2 text-xs text-emerald-700">{t('Aucune facture impayée.')}</p> : <ul className="mt-2 divide-y divide-slate-100">
            {child.invoices.map((invoice: any) => <li key={invoice.id}><label className="flex min-h-10 items-center gap-3 py-1.5 text-sm">
              <input type="checkbox" className="h-4 w-4 accent-emerald-600" checked={selected.includes(invoice.id)} onChange={() => toggle(invoice.id)} />
              <span className="flex-1">{invoice.title}<span className="block text-[11px] text-slate-400">{invoice.invoiceNumber}</span></span><strong className="whitespace-nowrap">{money(invoice.balance)}</strong></label></li>)}
          </ul>}
        </section>)}

        {yearPreview && <section className="space-y-3 rounded-xl border-2 border-amber-300 bg-amber-50 p-4">
          <h4 className="font-bold text-amber-900">{t('Toute l’année pour {0} {1}', [yearPreview.child.firstName, yearPreview.child.lastName])} · {yearPreview.academicYear}</h4>
          {yearPreview.open.length > 0 && <div><p className="text-xs font-semibold uppercase text-amber-800">{t('Déjà facturé et non payé')}</p>
            <ul className="text-sm">{yearPreview.open.map((invoice: any) => <li key={invoice.id} className="flex justify-between gap-2"><span>{invoice.title}</span><strong>{money(invoice.balance)}</strong></li>)}</ul></div>}
          {yearPreview.toCreate.length > 0 && <div><p className="text-xs font-semibold uppercase text-amber-800">{t('Mensualités créées maintenant (tarif et réductions de l’école)')}</p>
            <ul className="text-sm">{yearPreview.toCreate.map((row: any) => <li key={row.month} className="flex justify-between gap-2"><span className="capitalize">{billingMonthLabel(row.month)}</span>
              <strong>{money(row.amount)}{row.discountAmount > 0 && <span className="ms-1 text-[11px] font-normal text-emerald-700">({t('réduction')} −{money(row.discountAmount)})</span>}</strong></li>)}</ul></div>}
          {yearPreview.skipped.length > 0 && <div><p className="text-xs font-semibold uppercase text-slate-500">{t('Non facturés')}</p>
            <ul className="text-xs text-slate-600">{yearPreview.skipped.map((row: any) => <li key={row.month}><span className="capitalize">{billingMonthLabel(row.month)}</span> — {t(billingReasons[row.reason] || row.reason)}</li>)}</ul></div>}
          {yearBlocked && <div role="alert" className="rounded-lg bg-rose-50 p-2 text-sm text-rose-700"><p className="font-semibold">{t('À vérifier dans Finances avant de payer l’année :')}</p>
            <ul className="text-xs">{yearPreview.blocked.map((row: any) => <li key={row.month}><span className="capitalize">{billingMonthLabel(row.month)}</span> — {t(billingReasons[row.reason] || row.reason)}</li>)}</ul></div>}
          <p className="text-lg font-bold text-amber-900">{t('Total à encaisser : {0}', [money(yearPreview.total)])}</p>
          {!yearBlocked && yearPreview.total > 0 && <label className="flex items-start gap-2 rounded-lg border border-amber-300 bg-white p-2 text-sm text-amber-900">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <input type="checkbox" className="mt-0.5 h-4 w-4 accent-amber-600" checked={yearConfirmed} onChange={e => setYearConfirmed(e.target.checked)} />
            <span>{t('J’ai vérifié les mois et le total avec le parent. Les mensualités listées seront créées puis encaissées, avec un seul reçu.')}</span></label>}
          <div className="flex flex-wrap gap-2">
            <button disabled={busy || yearBlocked || !yearConfirmed || yearPreview.total <= 0} onClick={() => void payYear()} className="rounded-lg bg-amber-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy ? t('Enregistrement…') : t('Encaisser {0}', [money(yearPreview.total)])}</button>
            <button disabled={busy} onClick={() => setYearPreview(null)} className="rounded-lg border bg-white px-4 py-2 text-sm">{t('Annuler')}</button></div>
        </section>}
      </div>
      {data && <div className="space-y-3 border-t border-slate-100 bg-slate-50 p-4">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <label className="text-xs font-medium text-slate-700">{t('Mode de paiement')}<select value={method} onChange={e => setMethod(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 bg-white p-2 text-sm">{METHODS.map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}</select></label>
          <label className="text-xs font-medium text-slate-700">{t('Référence (Wave, chèque…)')}<input value={reference} onChange={e => setReference(e.target.value)} maxLength={200} className="mt-1 w-full rounded-lg border border-slate-200 bg-white p-2 text-sm" /></label>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm">{t('Sélection : {0} facture(s)', [chosen.length])} · <strong className="text-lg">{money(total)}</strong></p>
          <div className="flex flex-wrap gap-2">
            <button disabled={!chosen.length} onClick={() => printGroupedDocument(statement())} className="inline-flex items-center gap-1.5 rounded-lg border bg-white px-3 py-2 text-xs font-semibold disabled:opacity-50"><Printer className="h-3.5 w-3.5" />{t('Imprimer la facture famille')}</button>
            <button disabled={!chosen.length} onClick={() => void downloadGroupedDocument(statement()).catch(() => setMessage(t('Le PDF n’a pas pu être créé.')))} className="inline-flex items-center gap-1.5 rounded-lg border bg-white px-3 py-2 text-xs font-semibold disabled:opacity-50"><Download className="h-3.5 w-3.5" />PDF</button>
            <button disabled={busy || !chosen.length} onClick={() => void payFamily()} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy ? t('Enregistrement…') : t('Encaisser la sélection')}</button>
          </div>
        </div>
      </div>}
    </div>
  </div>;
}
