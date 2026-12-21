import { dakarMonth, billingMonthLabel, billingReasons } from '../utils/billing';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { printInvoice } from '../utils/schoolDocuments';
import { SchoolHeader } from '../components/SchoolHeader';
import { t, locale, roleLabel } from "../i18n/index";
import React, { useEffect, useRef, useState } from 'react';
import {
  CreditCard,
  Plus,
  Printer,
  CheckCircle2,
  AlertCircle,
  Clock,
  Search,
  Filter,
  Receipt,
  Layers,
  X,
  Building,
  School,
  Sparkles,
  MessageCircle,
  Download
} from 'lucide-react';
import { financesApi, classesApi, notificationsApi } from '../services/api';
import { WhatsAppModal, type WhatsAppMessage } from '../components/WhatsAppLinks';
import { useFeatures } from '../auth/FeaturesContext';
import { translateMessage } from '../i18n/index';
import { downloadPaymentReceipt, printPaymentReceipt } from '../utils/receipt';
import { GroupedReceiptButtons } from '../components/GroupedReceiptButtons';

export const FinancesPage: React.FC = () => {
  const [urlParams, setUrlParams] = useSearchParams();
  const { hasRole } = useAuth();
  const [correctionInvoice, setCorrectionInvoice] = useState<any>(null);
  const [correctionPaymentId, setCorrectionPaymentId] = useState('');
  const [correctionAmount, setCorrectionAmount] = useState('');
  const [correctionReason, setCorrectionReason] = useState('');
  const [correctionHistory, setCorrectionHistory] = useState<any[]>([]);
  const [correctionBusy, setCorrectionBusy] = useState(false);
  const [correctionError, setCorrectionError] = useState('');
  const correctionPending = useRef(false);
  const correctionPayment = correctionInvoice?.payments?.find((p: any) => p.id === correctionPaymentId);
  const correctedPaid = correctionInvoice && correctionPayment ? correctionInvoice.paidAmount - correctionPayment.amount + Number(correctionAmount) : 0;
  const openCorrection = async (invoice: any) => {
    if (!hasRole(['ADMIN'])) return;
    setCorrectionError(''); setCorrectionHistory([]);
    try {
      const [fresh, history] = await Promise.all([financesApi.getInvoice(invoice.id), financesApi.correctionHistory(invoice.id)]);
      setCorrectionInvoice(fresh); setCorrectionHistory(history);
      const payment = fresh.payments.find((p: any) => !p.cancelledAt);
      setCorrectionPaymentId(payment?.id || ''); setCorrectionAmount(String(payment?.amount || '')); setCorrectionReason('');
    } catch (error: any) { alert(error.response?.data?.message || error.message); }
  };
  const submitCorrection = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!correctionPayment || correctionPending.current) return;
    correctionPending.current = true; setCorrectionBusy(true); setCorrectionError('');
    try {
      const updated = await financesApi.correctPayment(correctionPayment.id, { amount: Number(correctionAmount), expectedAmount: correctionPayment.amount,
        expectedPaidAmount: correctionInvoice.paidAmount, reason: correctionReason });
      setCorrectionInvoice(null);
      setCurrentReceiptPayment({ invoice: updated, payment: updated.createdPayment }); setShowReceiptModal(true);
      await loadFinances();
    } catch (error: any) { setCorrectionError(error.response?.data?.message || error.message); }
    finally { correctionPending.current = false; setCorrectionBusy(false); }
  };
  const [stats, setStats] = useState<any>(null);
  const [invoices, setInvoices] = useState<any[]>([]);
  const [classes, setClasses] = useState<any[]>([]);
  const [years, setYears] = useState<any[]>([]);
  const [yearFilter, setYearFilter] = useState(urlParams.get('academicYearId') || '');
  const [groupFilter, setGroupFilter] = useState(urlParams.get('group') || 'REGISTRATION');
  const [typeFilter, setTypeFilter] = useState('');
  const [monthFilter, setMonthFilter] = useState(dakarMonth());
  const [search, setSearch] = useState('');
  const targetStudent = urlParams.get('studentId') || '';
  const [searchFilter, setSearchFilter] = useState('');
  const [loadError, setLoadError] = useState('');
  const [detailInvoice, setDetailInvoice] = useState<any>(null);
  const [periodInvoice, setPeriodInvoice] = useState<any>(null);
  const [periodMonth, setPeriodMonth] = useState('');
  const [periodReason, setPeriodReason] = useState('');
  const [periodBusy, setPeriodBusy] = useState(false);
  const [batchPreview, setBatchPreview] = useState<any>(null);
  const [batchBusy, setBatchBusy] = useState(false);
  const [historyReview, setHistoryReview] = useState<any[]>([]);
  const [historyReason, setHistoryReason] = useState('');
  const [historyApproved, setHistoryApproved] = useState(false);
  const [historyBusy, setHistoryBusy] = useState(false);
  const safeHistory = historyReview.filter(i=>i.canConfirm);
  const [showHistoryReview, setShowHistoryReview] = useState(false);
  const [loading, setLoading] = useState(true);

  // Filters
  const [statusFilter, setStatusFilter] = useState('');
  const [classFilter, setClassFilter] = useState('');

  // Modals
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [selectedInvoice, setSelectedInvoice] = useState<any>(null);
  const [showBatchModal, setShowBatchModal] = useState(false);
  const [autoStatus, setAutoStatus] = useState<any>(null);
  useEffect(()=>{void financesApi.autoStatus().then(setAutoStatus).catch(()=>{});},[]);
  const [showReceiptModal, setShowReceiptModal] = useState(false);
  const [currentReceiptPayment, setCurrentReceiptPayment] = useState<any>(null);
  // A receipt prepared for WhatsApp: the parent's button opens WhatsApp with the text already written.
  const [whatsappMessage, setWhatsappMessage] = useState<WhatsAppMessage | null>(null);
  const whatsappEnabled = useFeatures().isEnabled('whatsapp');
  const whatsappReceipt = async (payment: any) => {
    try { setWhatsappMessage(await notificationsApi.payment(payment.id)); }
    catch (error: any) { alert(error.response?.data?.message ? translateMessage(error.response.data.message) : error.message); }
  };

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [settlementInvoices, setSettlementInvoices] = useState<any[]>([]);
  const [settling, setSettling] = useState(false);
  // The last grouped settlement, to print or download its receipt straight away.
  const [settledBatch, setSettledBatch] = useState<{ batchId: string; count: number; total: number } | null>(null);
  const settlementPending = useRef(false);
  const eligibleInvoices = invoices.filter(inv => !inv.cancelledAt && inv.balance > 0);
  const chosenInvoices = eligibleInvoices.filter(inv => selectedIds.includes(inv.id));
  const allSelected = eligibleInvoices.length > 0 && chosenInvoices.length === eligibleInvoices.length;
  const settlementTotal = settlementInvoices.reduce((sum, inv) => sum + inv.balance, 0);

  const openSettlement = () => {
    setSettlementInvoices(chosenInvoices.map(inv => ({ ...inv })));
    setPaymentMethod('CASH'); setPaymentRef(''); setPaymentNotes('');
  };
  const submitSettlement = async (event: React.FormEvent) => {
    event.preventDefault();
    if (settlementPending.current || !settlementInvoices.length) return;
    settlementPending.current = true; setSettling(true);
    try {
      const result = await financesApi.settleBatch({
        invoices: settlementInvoices.map(inv => ({ id: inv.id, balance: inv.balance })),
        paymentMethod, reference: paymentRef, notes: paymentNotes,
      });
      setSettlementInvoices([]); setSelectedIds([]);
      setSettledBatch({ batchId: result.batchId, count: result.count, total: result.total });
      await loadFinances();
    } catch (error: any) {
      alert(t('Payment error: {0}', [error.response?.data?.message || error.message]));
      setSettlementInvoices([]); setSelectedIds([]);
      await loadFinances();
    } finally { settlementPending.current = false; setSettling(false); }
  };

  // Payment Form
  const [paymentAmount, setPaymentAmount] = useState<number>(0);
  const [paymentMethod, setPaymentMethod] = useState<string>('CASH');
  const [paymentRef, setPaymentRef] = useState('');
  const [paymentNotes, setPaymentNotes] = useState('');
  // One identifier per collection: a retry after a lost connection gets the receipt already recorded.
  const [paymentRequestId, setPaymentRequestId] = useState('');
  const [paying, setPaying] = useState(false);
  const [paymentError, setPaymentError] = useState('');

  // Batch Invoice Form
  const [batchClassId, setBatchClassId] = useState('');
  const [batchMonth, setBatchMonth] = useState(dakarMonth());
  const [batchDueDate, setBatchDueDate] = useState(dakarMonth()+'-10');

  const requestVersion = useRef(0);
  const requestPending = useRef(false);
  useEffect(()=>{classesApi.getAcademicYears().then(setYears).catch(()=>setLoadError('Chargement des années impossible.'));},[]);
  useEffect(()=>{const timer=setTimeout(()=>setSearchFilter(search),300);return()=>clearTimeout(timer);},[search]);
  useEffect(()=>{setBatchPreview(null);},[batchClassId,batchMonth,batchDueDate,yearFilter]);
  useEffect(()=>{setShowHistoryReview(false);setHistoryApproved(false);},[yearFilter,classFilter,statusFilter,searchFilter,groupFilter,targetStudent]);
  const deepLinkOpened = useRef(false);
  const openInvoice = async (id:string) => { try{setDetailInvoice(await financesApi.getInvoice(id));}catch(error:any){setLoadError(error.response?.data?.message||'Facture indisponible.');} };


  const loadFinances = async (background = false) => {
    if (background && requestPending.current) return;
    const version = ++requestVersion.current;
    requestPending.current = true;

    try {
      if (!background) setLoading(true);
      setLoadError('');
      const result = await financesApi.overview({ status:statusFilter||undefined,classroomId:classFilter||undefined,
        academicYearId:yearFilter||undefined,group:groupFilter||undefined,type:typeFilter||undefined,
        month:groupFilter==='TUITION'?(monthFilter||undefined):undefined,search:searchFilter||undefined,
        studentId:urlParams.get('studentId')||undefined });
      if(version!==requestVersion.current)return;
      setStats(result.stats);setInvoices(result.invoices);setClasses(result.classes);
      if(!yearFilter&&result.academicYear)setYearFilter(result.academicYear.id);
      setBatchClassId(current=>result.classes.some((c:any)=>c.id===current)?current:result.classes[0]?.id||'');
      const target=urlParams.get('invoiceId');
      if(target&&!deepLinkOpened.current){deepLinkOpened.current=true;void openInvoice(target);}
    } catch (err) {
      if(version!==requestVersion.current)return;
      setLoadError('Chargement des factures impossible. Réessayez.');setInvoices([]);setStats(null);
    } finally {
      if (version === requestVersion.current) {
        requestPending.current = false;
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    setSelectedIds([]);
    loadFinances();
    return () => { ++requestVersion.current; requestPending.current = false; };
  }, [statusFilter, classFilter, yearFilter, groupFilter, typeFilter, monthFilter, searchFilter, targetStudent]);

  useEffect(() => {
    // Keep open forms and receipts stable; refresh only while this tab is visible.
    if (detailInvoice || periodInvoice || showPaymentModal || showBatchModal || showReceiptModal || settlementInvoices.length || correctionInvoice) return;
    const refresh = () => {
      if (document.visibilityState === 'visible') void loadFinances(true);
    };
    const timer = window.setInterval(refresh, 30000);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [statusFilter, classFilter, yearFilter, groupFilter, typeFilter, monthFilter, searchFilter, detailInvoice, periodInvoice, showPaymentModal, showBatchModal, showReceiptModal, settlementInvoices.length, correctionInvoice]);

  const handleOpenPayment = (inv: any) => {
    setSelectedInvoice(inv);
    setPaymentAmount(inv.balance);
    setPaymentRef('');
    setPaymentNotes('');
    setPaymentError('');
    setPaymentRequestId(globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`);
    setShowPaymentModal(true);
  };

  const handleSubmitPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedInvoice || paying) return;
    setPaying(true);
    setPaymentError('');
    try {
      const updatedInv = await financesApi.recordPayment({
        invoiceId: selectedInvoice.id,
        amount: Number(paymentAmount),
        paymentMethod,
        reference: paymentRef,
        notes: paymentNotes,
        clientRequestId: paymentRequestId,
      });

      setShowPaymentModal(false);
      // Select this payment explicitly; a backdated payment may not sort first.
      const receiptPayment = updatedInv.createdPayment || updatedInv.payments?.[0];
      if (receiptPayment) {
        setCurrentReceiptPayment({ payment: receiptPayment, invoice: updatedInv });
        setShowReceiptModal(true);
      }

      loadFinances();
    } catch (err: any) {
      if (!err.response) {
        // The payment may have arrived before the connection dropped: sending the same request again is safe.
        setPaymentError(t('Connexion interrompue : impossible de savoir si le paiement est arrivé. Vérifiez le réseau puis appuyez de nouveau sur « Confirmer » : il ne sera jamais compté deux fois.'));
      } else {
        // The invoice changed meanwhile (paid at another desk…): show its real balance.
        setPaymentError(t("Payment error: {0}", [translateMessage(err.response?.data?.message || err.message)]));
        const fresh = await financesApi.getInvoice(selectedInvoice.id).catch(() => null);
        if (fresh) { setSelectedInvoice(fresh); if (fresh.balance <= 0) setPaymentAmount(0); else if (Number(paymentAmount) > fresh.balance) setPaymentAmount(fresh.balance); }
        void loadFinances();
      }
    } finally {
      setPaying(false);
    }
  };

  const batchData = () => ({classroomId:batchClassId,academicYearId:yearFilter||undefined,month:batchMonth,dueDate:batchDueDate});
  const handleGenerateBatch = async (e: React.FormEvent) => {
    e.preventDefault();if(batchBusy)return;setBatchBusy(true);
    try {
      if(!batchPreview){setBatchPreview(await financesApi.batchPreview(batchData()));return;}
      const res=await financesApi.generateBatch({...batchData(),approvalToken:batchPreview.approvalToken});
      alert(res.message);setBatchPreview(null);setShowBatchModal(false);await loadFinances();
    }catch(error:any){setBatchPreview(null);alert(error.response?.data?.message||error.message);}
    finally{setBatchBusy(false);}
  };
  const savePeriod = async (e: React.FormEvent) => {
    e.preventDefault();if(periodBusy)return;setPeriodBusy(true);
    try{
      const field=periodInvoice.type==='TUITION'?'billingMonth':'includedTuitionMonth';
      await financesApi.setPeriod(periodInvoice.id,{[field==='billingMonth'?'month':'includedMonth']:periodMonth,expected:periodInvoice[field]||null,reason:periodReason});
      setPeriodInvoice(null);setShowHistoryReview(false);await loadFinances();
    }catch(error:any){alert(error.response?.data?.message||error.message);}finally{setPeriodBusy(false);}
  };

  const handleViewReceipt = (inv: any, pay: any) => {
    setCurrentReceiptPayment({ payment: pay, invoice: inv });
    setShowReceiptModal(true);
  };

  const handlePrintReceipt = () => {
    if (currentReceiptPayment) printPaymentReceipt(currentReceiptPayment);
  };

  return (
    <div className="space-y-6">
      {whatsappMessage && <WhatsAppModal message={whatsappMessage} onClose={() => setWhatsappMessage(null)} />}
      {/* Top Banner & Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-800">{t("Finances & Billing")}</h2>
          <p className="text-xs text-slate-500">
            {t("Manage tuition invoices, payments, and receipts")}</p>
        </div>
        <div className="flex items-center space-x-3">
          {hasRole(['ADMIN'])&&<button
            onClick={() => setShowBatchModal(true)}
            className="inline-flex items-center space-x-2 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 px-3.5 py-2 rounded-xl text-xs font-semibold border border-indigo-200 transition"
          >
            <Layers className="w-4 h-4" />
            <span>{t("Generate Class Tuition Invoices")}</span>
          </button>}
        </div>
      </div>

      {autoStatus?.enabled&&<p className="rounded-xl border border-indigo-100 bg-indigo-50 p-3 text-xs text-indigo-900">{t("Les mensualités sont générées automatiquement le 1er de chaque mois (rattrapage jusqu’au {0}), échéance le 10. Les dossiers à vérifier ne sont jamais facturés automatiquement.",[String(autoStatus.windowDays)])}{autoStatus.last&&<> {t("Dernière génération : {0} · {1} factures créées · {2} dossiers à vérifier.",[billingMonthLabel(autoStatus.last.month),String(autoStatus.last.createdCount),String(autoStatus.last.toReview)])}{autoStatus.last.errors>0&&<b className="text-rose-700"> {t("{0} classe(s) en erreur : voir le journal.",[String(autoStatus.last.errors)])}</b>}</>}</p>}
      <p className="text-sm text-slate-600">{t('Encaissements bruts')} : {(stats?.grossCollected || 0).toLocaleString(locale())}{t(" F CFA · ")}{t('Remboursements')} : {(stats?.totalRefunded || 0).toLocaleString(locale())}{t(" F CFA · ")}{t('Encaissements nets')} : {(stats?.totalCollected || 0).toLocaleString(locale())}{t(" F CFA")}</p>
      {/* Financial KPIs */}
      <div className="mobile-finance-kpis grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs">
          <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider block mb-1">
            {t("Total Invoiced")}</span>
          <div className="text-2xl font-bold text-slate-800">
            {(stats?.totalInvoiced || 0).toLocaleString()} <span className="text-xs text-slate-400">{t("FCFA")}</span>
          </div>
          <span className="text-[11px] text-slate-500">{stats?.invoiceCount || 0} {t("invoices issued")}</span>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs">
          <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider block mb-1">
            {t("Encaissements nets")}</span>
          <div className="text-2xl font-bold text-emerald-600">
            {(stats?.totalCollected || 0).toLocaleString()} <span className="text-xs text-emerald-700/60">{t("FCFA")}</span>
          </div>
          <span className="text-[11px] text-emerald-600 font-medium">
            {t("Taux de recouvrement :")}{stats?.recoveryRate || 0}%
          </span>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs">
          <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider block mb-1">
            {t("Outstanding Balance")}</span>
          <div className="text-2xl font-bold text-amber-600">
            {(stats?.totalOutstanding || 0).toLocaleString()} <span className="text-xs text-amber-700/60">{t("FCFA")}</span>
          </div>
          <span className="text-[11px] text-amber-600 font-medium">{t("Outstanding payments")}</span>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs">
          <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider block mb-1">
            {t("Invoice Status")}</span>
          <div className="flex items-center space-x-2 text-xs mt-2">
            <span className="bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full font-bold">
              {stats?.byStatus?.PAID || 0} {t("Paids")}</span>
            <span className="bg-indigo-100 text-indigo-800 px-2 py-0.5 rounded-full font-bold">
              {stats?.byStatus?.PARTIAL || 0} {t("Partielles")}</span>
            <span className="bg-rose-100 text-rose-800 px-2 py-0.5 rounded-full font-bold">
              {stats?.byStatus?.UNPAID || 0} {t("Unpaids")}</span>
          </div>
        </div>
      </div>

      {targetStudent&&<p className="rounded-xl border bg-emerald-50 p-3 text-sm">{t("Dossier ciblé depuis la synthèse. ")}<button onClick={()=>{const next=new URLSearchParams(urlParams);next.delete('studentId');next.delete('invoiceId');setUrlParams(next);}} className="font-semibold underline">{t("Afficher tous les élèves")}</button></p>}
      {loadError&&<p role="alert" className="text-sm text-red-700">{loadError}</p>}
      <div className="flex flex-wrap gap-2" role="tablist" aria-label={t("Catégories de factures")}>{[['REGISTRATION','Inscriptions'],['TUITION','Mensualités'],['OTHER','Fournitures et autres prestations']].map(([key,label])=><button role="tab" aria-selected={groupFilter===key} key={key} onClick={()=>{setGroupFilter(key);setTypeFilter('');setSelectedIds([]);}} className={`rounded-xl border px-4 py-2 text-sm font-semibold ${groupFilter===key?'bg-emerald-700 text-white':'bg-white text-slate-700'}`}>{t(label)}</button>)}</div>
      <div className="grid gap-3 rounded-xl border bg-white p-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <label>{t("Année scolaire")}<select aria-label={t("Année scolaire")} value={yearFilter} onChange={e=>{setYearFilter(e.target.value);setClassFilter('');}} className="mt-1 block w-full rounded-lg border p-2"><option value="">{t("Année en cours")}</option>{years.map(y=><option key={y.id} value={y.id}>{y.name}</option>)}</select></label>
        <label>{t("Classe")}<select aria-label={t("Classe")} value={classFilter} onChange={e=>setClassFilter(e.target.value)} className="mt-1 block w-full rounded-lg border p-2"><option value="">{t("Toutes les classes")}</option>{classes.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label>{t("Statut")}<select aria-label={t("Statut")} value={statusFilter} onChange={e=>setStatusFilter(e.target.value)} className="mt-1 block w-full rounded-lg border p-2"><option value="">{t("Tous les statuts")}</option><option value="PAID">{t("Payée")}</option><option value="PARTIAL">{t("Partiellement payée")}</option><option value="UNPAID">{t("Impayée")}</option><option value="OVERDUE">{t("En retard")}</option></select></label>
        <label>{t("Type de facture")}<select aria-label={t("Type de facture")} value={typeFilter} onChange={e=>setTypeFilter(e.target.value)} className="mt-1 block w-full rounded-lg border p-2"><option value="">{t("Tous les types de cet onglet")}</option>{(groupFilter==='REGISTRATION'?[['REGISTRATION','Inscription']]:groupFilter==='TUITION'?[['TUITION','Mensualité de scolarité']]:[['OTHER','Fournitures / activités / autres'],['CANTEEN','Cantine'],['UNIFORM','Tenue'],['TRANSPORT','Transport']]).map(([key,label])=><option key={key} value={key}>{t(label)}</option>)}</select></label>
        <label className="sm:col-span-2">{t("Rechercher un élève")}<input value={search} onChange={e=>setSearch(e.target.value)} placeholder={t("Nom, prénom ou matricule")} className="mt-1 block w-full rounded-lg border p-2"/></label>
        {groupFilter==='TUITION'&&<><label>{t("Mois facturé")}<input aria-label={t("Mois facturé")} type="month" value={monthFilter==='UNKNOWN'?'':monthFilter} onChange={e=>setMonthFilter(e.target.value)} className="mt-1 block w-full rounded-lg border p-2"/></label><div className="flex flex-wrap items-end gap-2"><button onClick={()=>setMonthFilter('')} className="rounded-lg border px-3 py-2">{t("Tous les mois")}</button><button onClick={()=>setMonthFilter('UNKNOWN')} className="rounded-lg border px-3 py-2">{t("Mois non renseigné")}</button><button onClick={()=>setMonthFilter(dakarMonth())} className="rounded-lg border px-3 py-2">{t("Mois en cours")}</button></div></>}
      </div>
      <p className="text-xs text-slate-500">{t("Périmètre des indicateurs et de la liste : ")}{years.find(y=>y.id===yearFilter)?.name||'année en cours'} · {groupFilter==='REGISTRATION'?'inscriptions':groupFilter==='TUITION'?'mensualités':'fournitures et autres prestations'} · {classes.find(c=>c.id===classFilter)?.name||'toutes les classes'} · {statusFilter||'tous les statuts'}{groupFilter==='TUITION'?' · '+(monthFilter==='UNKNOWN'?'mois non renseigné':monthFilter?billingMonthLabel(monthFilter):'tous les mois'):''}{searchFilter?' · recherche : '+searchFilter:''}{t(". Paiements actifs, toutes dates de versement. ")}{invoices.length}{t(" facture(s).")}</p>
      {groupFilter==='TUITION'&&<div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm"><p>{t("Les anciennes mensualités sans mois confirmé restent accessibles via « Mois non renseigné ». Elles ne sont pas attribuées automatiquement à un mois.")}</p><button onClick={async()=>{try{setMonthFilter('UNKNOWN');setHistoryReview(await financesApi.historyReview(yearFilter,{classroomId:classFilter||undefined,status:statusFilter||undefined,search:searchFilter||undefined,studentId:targetStudent||undefined}));setHistoryReason('');setHistoryApproved(false);setShowHistoryReview(v=>!v);}catch{setLoadError('Vérification des anciennes mensualités impossible.');}}} className="mt-2 font-semibold text-amber-900 underline">{t("Vérifier les anciennes mensualités")}</button></div>}
      {showHistoryReview&&groupFilter==='TUITION'&&monthFilter==='UNKNOWN'&&<section className="space-y-2 rounded-xl border bg-white p-4"><h3 className="font-bold">{t("Anciennes mensualités à confirmer")}</h3>{hasRole('ADMIN')&&safeHistory.length>0&&<div className="space-y-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3"><p>{safeHistory.length}{t(" propositions sans ambiguïté apparente. Leur confirmation renseigne uniquement le mois, sans changer les montants ni les paiements. Les autres dossiers restent à vérifier individuellement.")}</p><label className="block">{t("Motif de vérification groupée")}<textarea minLength={10} maxLength={1000} value={historyReason} onChange={e=>setHistoryReason(e.target.value)} className="mt-1 block w-full rounded-lg border bg-white p-2"/></label><label className="flex items-start gap-2"><input type="checkbox" checked={historyApproved} onChange={e=>setHistoryApproved(e.target.checked)}/>{t("J’ai vérifié les mois proposés avec les pièces de l’école.")}</label><button disabled={historyBusy||!historyApproved||historyReason.trim().length<10} onClick={async()=>{if(historyBusy)return;setHistoryBusy(true);try{const result=await financesApi.confirmHistory({items:safeHistory.map(i=>({id:i.id,month:i.suggestedMonth,expectedTitle:i.title})),reason:historyReason});alert(result.confirmedCount+' mois confirmés, sans modification des montants.');setShowHistoryReview(false);setMonthFilter('');await loadFinances();}catch(e:any){alert(e.response?.data?.message||'Confirmation impossible.');}finally{setHistoryBusy(false);}}} className="rounded-lg bg-emerald-700 px-3 py-2 text-white disabled:opacity-50">{t(historyBusy?'Enregistrement…':'Confirmer les propositions vérifiées')}</button></div>}{historyReview.map(i=><div key={i.id} className="border-t py-2 text-sm"><p>{i.student.firstName} {i.student.lastName} · {i.student.matricule} · {i.invoiceNumber}</p><p>{i.title} · {i.amount.toLocaleString(locale())}{t(" FCFA · Payé : ")}{i.paid.toLocaleString(locale())}{t(" FCFA")}</p><p className="text-xs text-slate-500">{i.suggestedMonth?'Suggestion à vérifier sur les pièces : '+billingMonthLabel(i.suggestedMonth):'Mois indéterminé : consulter les pièces.'}</p>{i.possibleDuplicates?.length>0&&<p className="text-sm text-red-700">{t("Doublons possibles à examiner : ")}{i.possibleDuplicates.map((d:any)=>d.invoiceNumber).join(', ')}{t(". Aucune facture ni paiement ne sera supprimé automatiquement.")}</p>}{hasRole('ADMIN')&&<button onClick={()=>{setPeriodInvoice({...i,type:'TUITION',billingMonth:null});setPeriodMonth(i.suggestedMonth||'');setPeriodReason('');}} className="mt-1 text-emerald-800 underline">{t("Confirmer le mois")}</button>}</div>)}{!historyReview.length&&<p>{t("Aucune mensualité sans mois confirmé.")}</p>}</section>}

      <div className="bg-white p-4 rounded-xl border border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
        <label className="flex items-center gap-2">
          <input type="checkbox" aria-label={t('Sélectionner toutes les factures impayées affichées')} checked={allSelected} disabled={loading || !eligibleInvoices.length} onChange={event => setSelectedIds(event.target.checked ? eligibleInvoices.map(inv => inv.id) : [])} />
          {t('Sélectionner toutes les factures impayées affichées')}
        </label>
        <span>{t('{0} factures sélectionnées · {1} FCFA', [chosenInvoices.length, chosenInvoices.reduce((sum, inv) => sum + inv.balance, 0).toLocaleString(locale())])}</span>
        <button disabled={loading || !chosenInvoices.length} onClick={openSettlement} className="bg-emerald-600 text-white px-4 py-2 rounded-lg disabled:opacity-50">{t('Régler la sélection')}</button>
      </div>

      <section aria-label={t('Factures sur mobile')} className="space-y-3 md:hidden">
        {loading ? <p className="py-8 text-center text-slate-500">{t('Loading invoices…')}</p> : invoices.length === 0 ? <p className="py-8 text-center text-slate-500">{t('No invoices found.')}</p> : invoices.map(inv => {
          const payment = inv.payments?.find((p: any) => !p.cancelledAt);
          return <article key={inv.id} className={`rounded-2xl border bg-white p-4 shadow-xs ${selectedIds.includes(inv.id) ? 'border-emerald-500 ring-1 ring-emerald-500' : 'border-slate-200'}`}>
            <div className="flex items-start justify-between gap-3"><label className="flex min-w-0 items-start gap-3"><input type="checkbox" className="mt-1 h-5 w-5 shrink-0 accent-emerald-600" aria-label={t('Sélectionner la facture {0}', [inv.invoiceNumber])} disabled={!!inv.cancelledAt || inv.balance <= 0} checked={inv.balance > 0 && selectedIds.includes(inv.id)} onChange={e => setSelectedIds(ids => e.target.checked ? [...ids, inv.id] : ids.filter(id => id !== inv.id))} /><span className="min-w-0"><strong className="block break-words text-sm text-slate-900">{inv.student?.firstName} {inv.student?.lastName}</strong><span className="text-xs text-slate-500">{inv.student?.enrollments?.[0]?.classroom?.name || '—'}</span></span></label><span className={`shrink-0 rounded-full px-2 py-1 text-[10px] font-semibold ${inv.status === 'PAID' ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-800'}`}>{t(inv.status === 'PAID' ? 'Paid' : inv.status === 'PARTIAL' ? 'Partially paid' : 'Unpaid')}</span></div>
            <p className="mt-3 text-sm text-slate-700">{inv.title}</p>{inv.type==='TUITION'&&<p className="text-xs text-slate-500">{t("Mois facturé : ")}{billingMonthLabel(inv.billingMonth)}</p>}<p className="mt-1 break-all text-[10px] text-slate-400">{inv.invoiceNumber} · {new Date(inv.createdAt).toLocaleDateString(locale())}</p>
            <div className="mt-4 grid grid-cols-2 gap-3 rounded-xl bg-slate-50 p-3 text-xs"><div><span className="block text-slate-500">{t('Invoice amount')}</span><strong className="text-slate-800">{inv.amount.toLocaleString(locale())}{t(" FCFA")}</strong></div><div><span className="block text-slate-500">{t('Total paid')}</span><strong className="text-emerald-700">{inv.paidAmount.toLocaleString(locale())}{t(" FCFA")}</strong></div></div>
            <div className="mt-3 flex items-center justify-between gap-2"><div><span className="block text-xs text-slate-500">{t('Balance due')}</span><strong className="text-lg text-slate-900">{inv.balance.toLocaleString(locale())} <span className="text-xs font-medium">{t("FCFA")}</span></strong></div>{inv.balance > 0 ? <button onClick={() => handleOpenPayment(inv)} className="flex min-h-11 items-center gap-2 rounded-xl bg-emerald-600 px-4 text-sm font-semibold text-white"><CreditCard className="h-4 w-4" />{t('Pay')}</button> : payment && <button onClick={() => handleViewReceipt(inv, payment)} className="flex min-h-11 items-center gap-2 rounded-xl bg-emerald-50 px-4 text-sm font-semibold text-emerald-800"><Receipt className="h-4 w-4" />{t('Receipt')}</button>}</div>
            <details className="mt-3 border-t border-slate-100 pt-1"><summary className="flex min-h-11 cursor-pointer items-center text-xs font-semibold text-slate-600">{t('Autres actions')}</summary><div className="flex flex-wrap gap-2"><button onClick={()=>void openInvoice(inv.id)} className="rounded-lg border px-2 py-1 text-xs">{t("Voir")}</button><button onClick={() => printInvoice(inv)} className="rounded-xl border px-3 py-2 text-xs">{t('Print invoice')}</button>{payment && inv.balance > 0 && <button onClick={() => handleViewReceipt(inv, payment)} className="rounded-xl border px-3 py-2 text-xs">{t('Receipt')}</button>}{hasRole(['ADMIN']) && payment && <button onClick={() => void openCorrection(inv)} className="rounded-xl border border-amber-200 px-3 py-2 text-xs text-amber-800">{t('Corriger le paiement')}</button>}</div>{inv.createdByName && <p className="mt-2 text-xs text-slate-500">{t('Created by')} {inv.createdByName} · {roleLabel(inv.createdByRole)}</p>}</details>
          </article>;
        })}
      </section>

      {/* Invoices Table */}
      <div className="hidden md:block bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold uppercase tracking-wider">
              <tr>
                <th className="px-3 py-3.5">{t("Sélection")}</th>
                <th className="px-5 py-3.5">{t("Invoice No. & Date")}</th>
                <th className="px-4 py-3.5">{t("Student & Class")}</th>
                <th className="px-4 py-3.5">{t("Description")}</th>
                <th className="px-4 py-3.5">{t("Total Amount")}</th>
                <th className="px-4 py-3.5">{t("Already Paid")}</th>
                <th className="px-4 py-3.5">{t("Balance Due")}</th>
                <th className="px-4 py-3.5">{t("Status")}</th>
                <th className="px-5 py-3.5 text-right">{t("Actions")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={9} className="text-center py-8 text-slate-400">
                    {t("Loading invoices…")}</td>
                </tr>
              ) : invoices.length === 0 ? (
                <tr>
                  <td colSpan={9} className="text-center py-8 text-slate-400">
                    {t("No invoices found.")}</td>
                </tr>
              ) : (
                invoices.map((inv) => {
                  const studentClass = inv.student?.enrollments?.[0]?.classroom?.name || 'Sans classe';
                  return (
                    <tr key={inv.id} className="hover:bg-slate-50/80 transition">
                      <td className="px-3 py-3.5"><input type="checkbox" aria-label={t('Sélectionner la facture {0}', [inv.invoiceNumber])} disabled={!!inv.cancelledAt || inv.balance <= 0} checked={inv.balance > 0 && selectedIds.includes(inv.id)} onChange={event => setSelectedIds(ids => event.target.checked ? [...ids, inv.id] : ids.filter(id => id !== inv.id))} /></td>
                      <td className="px-5 py-3.5">
                        <span className="font-mono font-bold text-slate-800">{inv.invoiceNumber}</span>
                        <p className="text-[10px] text-slate-400">
                          {new Date(inv.createdAt).toLocaleDateString(locale())}
                        </p>
                        {inv.createdByName && <p className="text-[10px] text-slate-500">{t("Created by")}{inv.createdByName} · {roleLabel(inv.createdByRole)}</p>}
                      </td>
                      <td className="px-4 py-3.5">
                        <div className="font-semibold text-slate-800">
                          {inv.student?.firstName} {inv.student?.lastName}
                        </div>
                        <span className="text-[10px] bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded">
                          {studentClass}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 font-medium text-slate-700">{inv.title}{inv.type==='TUITION'&&<p className="mt-1 text-xs text-slate-500">{t("Mois facturé : ")}{billingMonthLabel(inv.billingMonth)}</p>}</td>
                      <td className="px-4 py-3.5 font-bold text-slate-800">{inv.amount.toLocaleString()} {t("F")}</td>
                      <td className="px-4 py-3.5 text-emerald-600 font-semibold">{(inv.grossPaid ?? inv.paidAmount).toLocaleString()} {t("F")}</td>
                      <td className="px-4 py-3.5 text-amber-600 font-bold">{inv.balance.toLocaleString()} {t("F")}</td>
                      <td className="px-4 py-3.5">
                        <span
                          className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                            inv.status === 'PAID'
                              ? 'bg-emerald-100 text-emerald-800'
                              : inv.status === 'PARTIAL'
                              ? 'bg-indigo-100 text-indigo-800'
                              : 'bg-rose-100 text-rose-800'
                          }`}
                        >
                          {inv.status === 'PAID' ? t("Paid") : inv.status === 'PARTIAL' ? 'Partielle' : t("Unpaid")}
                        </span>
                      </td>
                      <td className="px-5 py-3.5 text-right space-x-2"><button onClick={()=>void openInvoice(inv.id)} className="rounded-lg border px-2 py-1 text-xs">{t("Voir")}</button>
                        {hasRole(['ADMIN']) && inv.payments?.some((p: any) => !p.cancelledAt) && (
                          <button onClick={() => void openCorrection(inv)} className="inline-flex px-2.5 py-1 border border-amber-300 text-amber-800 rounded-lg text-[11px]">{t('Corriger le paiement')}</button>
                        )}
                        {inv.balance > 0 && (
                          <button
                            onClick={() => handleOpenPayment(inv)}
                            className="inline-flex items-center space-x-1 px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[11px] font-medium transition"
                          >
                            <CreditCard className="w-3 h-3" />
                            <span>{t("Pay")}</span>
                          </button>
                        )}
                          <button onClick={() => printInvoice(inv)} className="rounded-lg p-2 text-emerald-700 hover:bg-emerald-50" title={t('Print invoice')}><Printer className="h-4 w-4" /></button>
                        {inv.payments?.some((payment: any) => !payment.cancelledAt) && (
                          <button
                            onClick={() => handleViewReceipt(inv, inv.payments.find((payment: any) => !payment.cancelledAt))}
                            title={t("View the latest payment receipt")}
                            className="inline-flex items-center space-x-1 px-2 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-[11px] font-medium transition"
                          >
                            <Receipt className="w-3 h-3 text-slate-500" />
                            <span>{t("Receipt")}</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {detailInvoice&&<div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3"><section role="dialog" aria-modal="true" aria-label={t("Détail de la facture")} className="max-h-[95dvh] w-full max-w-xl space-y-3 overflow-y-auto rounded-xl bg-white p-5"><div className="flex justify-between"><h3 className="font-bold">{detailInvoice.invoiceNumber}</h3><button onClick={()=>setDetailInvoice(null)} aria-label={t("Fermer la facture")}><X/></button></div><p>{detailInvoice.student?.firstName} {detailInvoice.student?.lastName} · {detailInvoice.student?.matricule}</p><p>{detailInvoice.title}</p>{detailInvoice.type==='TUITION'&&<p><b>{t("Mois facturé : ")}{billingMonthLabel(detailInvoice.billingMonth)}</b></p>}<p>{t("Créée le ")}{new Date(detailInvoice.createdAt).toLocaleDateString(locale())}{t(" · Année scolaire : ")}{detailInvoice.academicYear?.name}</p><p>{t("Facturé : ")}{detailInvoice.amount.toLocaleString(locale())}{t(" FCFA · Déjà réglé : ")}{detailInvoice.paidAmount.toLocaleString(locale())}{t(" FCFA · Solde : ")}{detailInvoice.balance.toLocaleString(locale())}{t(" FCFA")}</p>{detailInvoice.payments?.map((p:any)=><div key={p.id} className="rounded-lg bg-slate-50 p-2 text-sm"><p>{p.paymentNumber} · {new Date(p.paymentDate).toLocaleDateString(locale())} · {p.amount.toLocaleString(locale())}{t(" FCFA ")}{p.cancelledAt?'· Annulé':''}</p>{!p.cancelledAt&&<button onClick={()=>{handleViewReceipt(detailInvoice,p);setDetailInvoice(null);}} className="text-emerald-800 underline">{t("Voir le reçu")}</button>}</div>)}<div className="flex flex-wrap gap-2">{!detailInvoice.cancelledAt&&detailInvoice.balance>0&&<button onClick={()=>{handleOpenPayment(detailInvoice);setDetailInvoice(null);}} className="rounded-lg bg-emerald-700 px-4 py-2 text-white">{t("Régler")}</button>}<button onClick={()=>printInvoice(detailInvoice)} className="rounded-lg border px-4 py-2">{t("Imprimer la facture")}</button>{hasRole('ADMIN')&&['TUITION','REGISTRATION'].includes(detailInvoice.type)&&<button onClick={()=>{setPeriodInvoice(detailInvoice);setPeriodMonth(detailInvoice.type==='TUITION'?detailInvoice.billingMonth||'':detailInvoice.includedTuitionMonth||'');setPeriodReason('');setDetailInvoice(null);}} className="rounded-lg border px-4 py-2">{t(detailInvoice.type==='TUITION'?'Renseigner le mois facturé':'Mois inclus dans l’inscription')}</button>}</div></section></div>}
      {periodInvoice&&hasRole('ADMIN')&&<div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-3"><form onSubmit={savePeriod} role="dialog" aria-modal="true" aria-label={t("Confirmer la période")} className="w-full max-w-lg space-y-4 rounded-xl bg-white p-5"><h3 className="font-bold">{t(periodInvoice.type==='TUITION'?'Confirmer le mois facturé':'Confirmer le mois inclus dans l’inscription')}</h3><p className="text-sm">{periodInvoice.invoiceNumber}{t(" · Cette opération ne modifie aucun montant ni paiement. Vérifiez les documents avant de confirmer. Un doublon de mensualité active sera refusé.")}</p><label className="block">{t("Mois")}<input required={periodMonth!=='NONE'} type="month" disabled={periodBusy||periodMonth==='NONE'} value={periodMonth==='NONE'?'':periodMonth} onChange={e=>setPeriodMonth(e.target.value)} className="mt-1 block w-full rounded-lg border p-2"/></label>{periodInvoice.type==='REGISTRATION'&&<label className="flex gap-2"><input type="checkbox" checked={periodMonth==='NONE'} onChange={e=>setPeriodMonth(e.target.checked?'NONE':'')}/>{t("Aucune mensualité incluse (dérogation confirmée)")}</label>}<label className="block">{t("Motif de vérification")}<textarea required minLength={10} maxLength={1000} value={periodReason} onChange={e=>setPeriodReason(e.target.value)} className="mt-1 block w-full rounded-lg border p-2"/></label><div className="flex justify-end gap-2"><button type="button" disabled={periodBusy} onClick={()=>setPeriodInvoice(null)} className="rounded-lg border px-4 py-2">{t("Annuler")}</button><button disabled={periodBusy||!periodMonth} className="rounded-lg bg-emerald-700 px-4 py-2 text-white">{periodBusy?'Enregistrement…':'Confirmer'}</button></div></form></div>}

      {/* Modal: Save un Paiement */}
      {correctionInvoice && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="correction-title">
          <form onSubmit={submitCorrection} className="bg-white rounded-xl p-6 w-full max-w-xl max-h-[90vh] overflow-y-auto space-y-4 text-sm">
            <h3 id="correction-title" className="font-bold text-lg">{t('Corriger le paiement')}</h3>
            <p>{correctionInvoice.student?.firstName} {correctionInvoice.student?.lastName} · {correctionInvoice.invoiceNumber}</p>
            <p>{t('Le reçu erroné sera annulé et conservé dans l’historique. Un nouveau reçu sera créé. Le mode de paiement, la date et le comptable initial seront conservés. Une caisse clôturée ne peut pas être modifiée.')}</p>
            <label className="block">{t('Paiement à corriger')}<select required disabled={correctionBusy} value={correctionPaymentId} onChange={e => { setCorrectionPaymentId(e.target.value); setCorrectionAmount(String(correctionInvoice.payments.find((p: any) => p.id === e.target.value)?.amount || '')); }} className="block w-full border rounded-lg p-2">
              {correctionInvoice.payments.filter((p: any) => !p.cancelledAt).map((p: any) => <option key={p.id} value={p.id}>{p.paymentNumber} · {new Date(p.paymentDate).toLocaleDateString(locale())} · {p.amount.toLocaleString(locale())}{t(" FCFA")}</option>)}
            </select></label>
            <label className="block">{t('Montant réellement reçu (FCFA)')}<input required type="number" min="1" step="1" max={correctionInvoice.amount - correctionInvoice.paidAmount + (correctionPayment?.amount || 0)} value={correctionAmount} disabled={correctionBusy} onChange={e => setCorrectionAmount(e.target.value)} className="block w-full border rounded-lg p-2" /></label>
            <div className="bg-slate-50 border rounded-lg p-3 space-y-1">
              <p>{t('Invoice amount')}: {correctionInvoice.amount.toLocaleString(locale())}{t(" FCFA")}</p>
              <p>{t('Total paid')}: {correctionInvoice.paidAmount.toLocaleString(locale())} → {correctedPaid.toLocaleString(locale())}{t(" FCFA")}</p>
              <p>{t('Balance due')}: {correctionInvoice.balance.toLocaleString(locale())} → {(correctionInvoice.amount - correctedPaid).toLocaleString(locale())}{t(" FCFA")}</p>
            </div>
            <label className="block">{t('Motif de la correction (10 caractères minimum)')}<textarea required minLength={10} maxLength={1000} value={correctionReason} disabled={correctionBusy} onChange={e => setCorrectionReason(e.target.value)} className="block w-full border rounded-lg p-2" /></label>
            {correctionHistory.length > 0 && <section><h4 className="font-semibold">{t('Historique des corrections')}</h4>{correctionHistory.map(entry => { const details = JSON.parse(entry.details); return <p key={entry.id} className="text-xs border-t py-2">{new Date(entry.createdAt).toLocaleString(locale())} · {entry.actorName} · {roleLabel(entry.actorRole)}<br />{details.originalAmount.toLocaleString(locale())} → {details.correctedAmount.toLocaleString(locale())}{t(" FCFA · ")}{entry.reason}</p>; })}</section>}
            {correctionError && <p role="alert" className="text-red-700">{correctionError}</p>}
            <div className="flex justify-end gap-3"><button type="button" disabled={correctionBusy} onClick={() => setCorrectionInvoice(null)} className="border rounded-lg px-4 py-2">{t('Cancel')}</button><button disabled={correctionBusy || !correctionPayment || Number(correctionAmount) === correctionPayment?.amount} className="bg-emerald-600 text-white rounded-lg px-4 py-2 disabled:opacity-50">{t(correctionBusy ? 'Enregistrement…' : 'Confirmer la correction')}</button></div>
          </form>
        </div>
      )}

      {settlementInvoices.length > 0 && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="settlement-title">
          <form onSubmit={submitSettlement} className="bg-white rounded-xl p-6 w-full max-w-xl max-h-[90vh] overflow-y-auto space-y-4">
            <h3 id="settlement-title" className="font-bold text-lg">{t('Confirmer le règlement groupé')}</h3>
            <p className="text-sm">{t('Cette action enregistre les encaissements réels et solde les factures sélectionnées. Un reçu sera créé pour chaque facture.')}</p>
            <div className="max-h-48 overflow-y-auto space-y-2 text-sm">
              {settlementInvoices.map(inv => <div key={inv.id} className="border-b pb-2"><strong>{inv.invoiceNumber}</strong> · {inv.student?.firstName} {inv.student?.lastName}<p>{inv.title} · {inv.balance.toLocaleString(locale())}{t(" FCFA")}</p></div>)}
            </div>
            <p className="font-bold">{t('{0} factures sélectionnées · {1} FCFA', [settlementInvoices.length, settlementTotal.toLocaleString(locale())])}</p>
            <label className="block text-sm">{t('Payment method *')}<select required disabled={settling} value={paymentMethod} onChange={event => setPaymentMethod(event.target.value)} className="block w-full border rounded-lg p-2">
              <option value="CASH">{t('Espèces')}</option><option value="WAVE">{t("Wave")}</option><option value="ORANGE_MONEY">{t("Orange Money")}</option><option value="BANK_TRANSFER">{t('Virement bancaire')}</option><option value="CHECK">{t('Chèque')}</option>
            </select></label>
            <label className="block text-sm">{t('Référence')}<input maxLength={1000} disabled={settling} value={paymentRef} onChange={event => setPaymentRef(event.target.value)} className="block w-full border rounded-lg p-2" /></label>
            <label className="block text-sm">{t('Notes')}<textarea maxLength={1000} disabled={settling} value={paymentNotes} onChange={event => setPaymentNotes(event.target.value)} className="block w-full border rounded-lg p-2" /></label>
            <div className="flex justify-end gap-3"><button type="button" disabled={settling} onClick={() => setSettlementInvoices([])} className="border rounded-lg px-4 py-2">{t('Cancel')}</button><button disabled={settling} className="bg-emerald-600 text-white rounded-lg px-4 py-2 disabled:opacity-50">{t(settling ? 'Enregistrement…' : 'Confirmer le règlement')}</button></div>
          </form>
        </div>
      )}

      {showPaymentModal && selectedInvoice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full max-h-[95dvh] overflow-y-auto">
            <div className="p-6 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="font-bold text-base text-slate-800">{t("Record a Payment")}</h3>
                <p className="text-xs text-slate-400">{t("Generate a payment receipt immediately")}</p>
              </div>
              <button onClick={() => setShowPaymentModal(false)} className="text-slate-400 hover:bg-slate-100 p-1 rounded-lg">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmitPayment} className="p-6 space-y-4 text-xs">
              <div className="bg-slate-50 p-3 rounded-xl border border-slate-100 space-y-1">
                <div className="flex justify-between">
                  <span className="text-slate-400">{t("Student :")}</span>
                  <span className="font-bold text-slate-800">
                    {selectedInvoice.student?.firstName} {selectedInvoice.student?.lastName}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">{t("Invoice:")}</span>
                  <span className="font-mono text-slate-700">{selectedInvoice.invoiceNumber}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">{t("Solde restant :")}</span>
                  <span className="font-bold text-amber-600">{selectedInvoice.balance.toLocaleString()} {t("FCFA")}</span>
                </div>
              </div>

              <div>
                <label className="font-medium text-slate-700 block mb-1">{t("Amount to pay (FCFA) *")}</label>
                <input
                  type="number"
                  min="100"
                  max={selectedInvoice.balance}
                  required
                  value={paymentAmount}
                  onChange={(e) => setPaymentAmount(Number(e.target.value))}
                  className="w-full text-sm font-bold p-2.5 border border-slate-200 rounded-lg focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div>
                <label className="font-medium text-slate-700 block mb-1">{t("Payment method *")}</label>
                <select
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value)}
                  className="w-full p-2.5 border border-slate-200 rounded-lg focus:ring-2 focus:ring-emerald-500"
                >
                  <option value="CASH">{t("Cash (school office)")}</option>
                  <option value="WAVE">{t("Wave Mobile Money")}</option>
                  <option value="ORANGE_MONEY">{t("Orange Money")}</option>
                  <option value="BANK_TRANSFER">{t("Virement Bancaire")}</option>
                  <option value="CHECK">{t("Check")}</option>
                </select>
              </div>

              <div>
                <label className="font-medium text-slate-700 block mb-1">{t("Transaction reference (Wave / check / ID)")}</label>
                <input
                  type="text"
                  placeholder={t("Example: WAVE-9923842 or check number")}
                  value={paymentRef}
                  onChange={(e) => setPaymentRef(e.target.value)}
                  className="w-full p-2.5 border border-slate-200 rounded-lg focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div>
                <label className="font-medium text-slate-700 block mb-1">{t("Observations")}</label>
                <input
                  type="text"
                  placeholder={t("Example: October payment")}
                  value={paymentNotes}
                  onChange={(e) => setPaymentNotes(e.target.value)}
                  className="w-full p-2.5 border border-slate-200 rounded-lg focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              {paymentError && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">{paymentError}</p>}
              {selectedInvoice.balance <= 0 && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">{t('Cette facture est entièrement payée. Fermez cette fenêtre : son reçu est disponible dans la liste.')}</p>}
              <div className="pt-3 border-t border-slate-100 flex justify-end space-x-3">
                <button
                  type="button"
                  onClick={() => setShowPaymentModal(false)}
                  className="px-4 py-2 border border-slate-200 text-slate-600 rounded-lg hover:bg-slate-50"
                >
                  {selectedInvoice.balance <= 0 ? t("Close") : t("Cancel")}</button>
                <button
                  type="submit"
                  disabled={paying || selectedInvoice.balance <= 0}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-medium shadow-md disabled:opacity-50"
                >
                  {paying ? t('Enregistrement…') : t("Confirmer l'encaissement")}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Générer Mensualités de Classe */}
      {showBatchModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full max-h-[95dvh] overflow-y-auto">
            <div className="p-6 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="font-bold text-base text-slate-800">{t("Batch Tuition Invoices")}</h3>
                <p className="text-xs text-slate-400">{t("Automatically create invoices for every student in a class")}</p>
              </div>
              <button onClick={() => setShowBatchModal(false)} className="text-slate-400 hover:bg-slate-100 p-1 rounded-lg">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleGenerateBatch} className="p-6 space-y-4 text-xs"><p>{t("Année scolaire : ")}<b>{years.find(y=>y.id===yearFilter)?.name}</b>{t(". Seul juillet est inclus dans l’inscription, pour toutes les classes. Le montant suit la formule de chaque élève.")}</p>
              <div>
                <label className="font-medium text-slate-700 block mb-1">{t("Selected class *")}</label>
                <select
                  required
                  value={batchClassId}
                  onChange={(e) => setBatchClassId(e.target.value)}
                  className="w-full p-2.5 border border-slate-200 rounded-lg focus:ring-2 focus:ring-emerald-500"
                >
                  {classes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} {t("- Monthly tuition:")}{c.monthlyTuition.toLocaleString()} {t("FCFA")}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="font-medium text-slate-700 block mb-1">{t("Mois facturé *")}</label>
                <input
                  type="month"
                  required
                  value={batchMonth}
                  onChange={(e) => setBatchMonth(e.target.value)}

                  className="w-full p-2.5 border border-slate-200 rounded-lg focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div>
                <label className="font-medium text-slate-700 block mb-1">{t("Due date *")}</label>
                <input
                  type="date"
                  required
                  value={batchDueDate}
                  onChange={(e) => setBatchDueDate(e.target.value)}
                  className="w-full p-2.5 border border-slate-200 rounded-lg focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              {batchPreview&&<section className="space-y-2 rounded-xl border bg-slate-50 p-3"><h4 className="font-bold">{t("Récapitulatif · ")}{batchPreview.classroom} · {billingMonthLabel(batchPreview.month)}</h4><p>{batchPreview.counts.CREATE}{t(" factures à créer · ")}<b>{batchPreview.total.toLocaleString(locale())}{t(" FCFA")}</b>{batchPreview.discountTotal>0&&<span className="text-rose-700">{t(" · dont réductions : −")}{batchPreview.discountTotal.toLocaleString(locale())}{t(" FCFA")}</span>}</p>{Object.entries(batchPreview.counts).filter(([,n])=>Number(n)>0).map(([key,n])=><p key={key}>{t(billingReasons[key])} : {Number(n)}</p>)}<div className="max-h-40 overflow-y-auto">{batchPreview.rows.map((r:any)=><p key={r.studentId} className="border-t py-1">{r.name} · {r.matricule} · {r.amount.toLocaleString(locale())}{t(" FCFA · ")}{r.discountAmount>0&&<span className="text-rose-700">{t("réduction −")}{r.discountAmount.toLocaleString(locale())}{t(" FCFA · ")}</span>}{t(billingReasons[r.reason])}</p>)}</div>{batchPreview.counts.CREATE===0?<p className="font-semibold text-amber-700">{t("Aucune facture à créer pour cette classe et ce mois. Consultez les motifs ci-dessus.")}</p>:<p>{t("Aucun dossier ambigu ne sera facturé. Confirmez uniquement les montants affichés.")}</p>}</section>}
              <div className="pt-3 border-t border-slate-100 flex justify-end space-x-3">
                <button
                  type="button"
                  onClick={() => setShowBatchModal(false)}
                  className="px-4 py-2 border border-slate-200 text-slate-600 rounded-lg hover:bg-slate-50"
                >
                  {t("Cancel")}</button>
                <button
                  type="submit"
                  disabled={batchBusy || !!batchPreview && batchPreview.counts.CREATE===0}
                  className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg font-medium shadow-md disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-indigo-600"
                >
                  {t(batchBusy?'Chargement…':batchPreview?'Confirmer la génération':'Vérifier avant génération')}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {settledBatch && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4" role="dialog" aria-modal="true" aria-label={t('Règlement enregistré')}>
        <div className="w-full max-w-md space-y-4 rounded-2xl bg-white p-5 shadow-2xl">
          <p className="font-semibold text-emerald-900">{t('Règlement enregistré : {0} factures, {1} FCFA.', [settledBatch.count, settledBatch.total.toLocaleString(locale())])}</p>
          <p className="text-sm text-slate-600">{t('Un seul reçu regroupe tous les mois réglés. Vous pourrez le retrouver plus tard depuis le reçu de chaque paiement.')}</p>
          <GroupedReceiptButtons batchId={settledBatch.batchId} />
          <div className="flex justify-end"><button type="button" onClick={() => setSettledBatch(null)} className="rounded-lg border px-4 py-2 text-sm">{t('Fermer')}</button></div>
        </div>
      </div>}

      {/* Modal: Receipt de Paiement Imprimable */}
      {showReceiptModal && currentReceiptPayment && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-lg w-full overflow-hidden">
            {/* Printable Receipt Box */}
            <div id="school-receipt" className="p-8 space-y-6">
              {/* Header */}
              <SchoolHeader title={t('SCHOOL PAYMENT RECEIPT')} />

              {/* Receipt Info */}
              <div className="grid grid-cols-2 gap-4 text-xs">
                <div>
                  <span className="text-slate-400 block text-[10px] uppercase font-bold">{t("Receipt no.:")}</span>
                  <span className="font-mono font-bold text-slate-800 text-sm">
                    {currentReceiptPayment.payment.paymentNumber}
                  </span>
                </div>
                <div className="text-right">
                  <span className="text-slate-400 block text-[10px] uppercase font-bold">{t("Date :")}</span>
                  <span className="font-semibold text-slate-800">
                    {new Date(currentReceiptPayment.payment.paymentDate).toLocaleDateString(locale())}
                  </span>
                </div>
              </div>

              {/* Student and Invoice Info */}
              <div className="bg-slate-50 p-4 rounded-xl border border-slate-100 text-xs space-y-2">
                <div className="flex justify-between">
                  <span className="text-slate-500">{t("Student name:")}</span>
                  <span className="font-bold text-slate-800">
                    {currentReceiptPayment.invoice.student?.firstName} {currentReceiptPayment.invoice.student?.lastName}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">{t("Matricule :")}</span>
                  <span className="font-mono text-emerald-700">
                    {currentReceiptPayment.invoice.student?.matricule}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">{t("Motif :")}</span>
                  <span className="font-semibold text-slate-800">{currentReceiptPayment.invoice.title}{currentReceiptPayment.invoice.type==='TUITION'?' · Mois facturé : '+billingMonthLabel(currentReceiptPayment.invoice.billingMonth):''}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">{t("Payment method:")}</span>
                  <span className="font-semibold text-slate-800">
                    {currentReceiptPayment.payment.paymentMethod} {currentReceiptPayment.payment.reference ? `(${currentReceiptPayment.payment.reference})` : ''}
                  </span>
                </div>
              </div>

              {/* Amount Highlight */}
              <div className="bg-emerald-600 text-white p-4 rounded-xl flex items-center justify-between shadow-md">
                <span className="text-xs font-semibold uppercase tracking-wider">{t("Montant Collected :")}</span>
                <span className="text-xl font-black">
                  {currentReceiptPayment.payment.amount.toLocaleString()} {t("FCFA")}</span>
              </div>

              <div className="flex justify-between text-[11px] text-slate-500 pt-2 border-t border-slate-100">
                <span>{t("Balance due :")}<strong className="text-slate-800">{currentReceiptPayment.invoice.balance.toLocaleString()} {t("FCFA")}</strong></span>
                <span>{t("Invoice status:")}<strong className="text-emerald-700">{currentReceiptPayment.invoice.status}</strong></span>
              </div>

              {/* Signatures */}
              <div className="pt-6 grid grid-cols-2 text-center text-xs border-t border-dashed border-slate-200">
                <div>
                  <p className="text-[11px] text-slate-400 mb-10">{t("Parent / Payer Signature")}</p>
                  <p className="text-[10px] text-slate-300">....................................</p>
                </div>
                <div>
                  <p className="text-[11px] text-slate-400 mb-10">{t("Cachet & Signature Caisse")}</p>
                  <p className="text-xs font-semibold text-emerald-700">{currentReceiptPayment.payment.receivedBy || 'Service comptable'}{currentReceiptPayment.payment.receivedByRole ? ` · ${roleLabel(currentReceiptPayment.payment.receivedByRole)}` : ''}</p>
                </div>
              </div>
            </div>

            {/* Actions */}
            <div className="p-4 bg-slate-50 border-t border-slate-100 flex flex-wrap justify-end gap-2">
              {currentReceiptPayment.payment?.batchId && !currentReceiptPayment.payment.cancelledAt && <div className="w-full rounded-lg border border-emerald-200 bg-emerald-50 p-2">
                <p className="mb-1.5 text-[11px] font-semibold text-emerald-900">{t('Ce paiement fait partie d’un règlement groupé :')}</p>
                <GroupedReceiptButtons batchId={currentReceiptPayment.payment.batchId} />
              </div>}
              <button
                type="button"
                onClick={() => setShowReceiptModal(false)}
                className="px-4 py-2 border border-slate-200 text-slate-600 rounded-lg text-xs hover:bg-white"
              >
                {t("Close")}</button>
              {whatsappEnabled && currentReceiptPayment.payment?.id && !currentReceiptPayment.payment.cancelledAt && <button
                type="button"
                onClick={() => { setShowReceiptModal(false); void whatsappReceipt(currentReceiptPayment.payment); }}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-green-600 hover:bg-green-700 text-white rounded-lg text-xs font-semibold shadow-md"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                <span>{t('Envoyer sur WhatsApp')}</span>
              </button>}
              <button
                type="button"
                onClick={() => void downloadPaymentReceipt(currentReceiptPayment)}
                className="inline-flex items-center gap-1.5 px-4 py-2 border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 rounded-lg text-xs font-semibold"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{t('Télécharger le PDF')}</span>
              </button>
              <button
                type="button"
                onClick={handlePrintReceipt}
                className="inline-flex items-center space-x-1.5 px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-semibold shadow-md"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>{t("Imprimer / enregistrer PDF")}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
