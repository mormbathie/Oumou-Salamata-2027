import { useEffect, useState } from 'react';
import { CheckCircle2, DatabaseBackup, Download, HardDrive, Loader2, Save, Server, ShieldAlert } from 'lucide-react';
import { t, locale } from '../i18n/index';
import { backupsApi, type BackupList } from '../services/api';

const errorText = async (error: any, fallback: string) => {
  const data = error?.response?.data;
  if (data instanceof Blob) { try { return JSON.parse(await data.text()).message || fallback; } catch { return fallback; } }
  if (error?.code === 'ECONNABORTED') return t('Le serveur met trop de temps à répondre. Rechargez la page dans une minute pour voir le résultat.');
  return (Array.isArray(data?.message) ? data.message.join(' ') : data?.message) || fallback;
};
const when = (value?: string | null) => value ? new Date(value).toLocaleString(locale(), { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
const size = (bytes: number) => bytes > 1024 * 1024 ? t('{0} Mo', [(bytes / 1024 / 1024).toFixed(1)]) : t('{0} Ko', [Math.max(1, Math.round(bytes / 1024))]);

/** As-Sakina: the school data's backups, listed, downloaded and copied on request. Restoring stays a manual operation on the server. */
export function BackupsPage() {
  const [data, setData] = useState<BackupList | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = async () => {
    try { setData(await backupsApi.list()); }
    catch (e) { setError(await errorText(e, t('Chargement impossible.'))); }
  };
  useEffect(() => { void load(); }, []);

  const act = async (task: string, run: () => Promise<unknown>, done?: string) => {
    setBusy(task); setError(''); setNotice('');
    try { await run(); if (done) setNotice(done); }
    catch (e) { setError(await errorText(e, t('Opération impossible.'))); }
    finally { setBusy(''); await load(); }
  };
  const download = (id: string, date: string) => act('download-' + id, async () => {
    const blob = await backupsApi.download(id);
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url; anchor.download = `as-sakina-donnees-${date.slice(0, 16).replace(/[:T]/g, '-')}.sql.gz`;
    document.body.appendChild(anchor); anchor.click(); anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  const copy = () => act('copy', () => backupsApi.createCopy(), t('Copie faite : elle apparaît dans la liste ci-dessous.'));

  const working = Boolean(busy) || Boolean(data?.busy);
  return <div className="mx-auto max-w-4xl space-y-5">
    <div>
      <h2 className="flex items-center gap-2 text-2xl font-bold text-slate-900"><DatabaseBackup className="h-7 w-7 text-emerald-700" />{t('Sauvegardes')}</h2>
      <p className="mt-1 text-sm text-slate-600">{t('Les données de l’école sont sauvegardées chaque nuit sur le serveur. Ici, vous pouvez faire une copie maintenant et télécharger une sauvegarde pour la garder ailleurs.')}</p>
    </div>
    {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
    {notice && <p role="status" className="flex gap-2 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800"><CheckCircle2 className="h-5 w-5 shrink-0" />{notice}</p>}
    <p className="flex gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"><ShieldAlert className="h-5 w-5 shrink-0" />{t('Un fichier de sauvegarde contient toutes les données de l’école (élèves, familles, paiements). Gardez-le en lieu sûr et ne l’envoyez à personne. Chaque téléchargement est enregistré dans le journal.')}</p>

    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-bold text-slate-900">{t('Faire une copie maintenant')}</h3>
          <p className="text-sm text-slate-600">{t('Utile avant une opération délicate (import, fin d’année…). Les {0} copies les plus récentes sont gardées.', [data?.keepCopies ?? 8])}</p>
        </div>
        <button type="button" disabled={working} onClick={() => void copy()} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-emerald-700 px-5 font-semibold text-white hover:bg-emerald-800 disabled:opacity-50">
          {busy === 'copy' || data?.busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <Save className="h-5 w-5" />}{busy === 'copy' || data?.busy ? t('Copie en cours…') : t('Faire une copie')}
        </button>
      </div>
    </section>

    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <h3 className="border-b border-slate-100 p-5 font-bold text-slate-900">{t('Sauvegardes disponibles')}</h3>
      {data && !data.serverAvailable && <p className="m-5 rounded-xl bg-slate-50 p-3 text-sm text-slate-600">{t('Les sauvegardes automatiques du serveur ne sont pas visibles ici (par exemple sur un ordinateur de test).')}</p>}
      {!data ? <p className="p-5 text-sm text-slate-500">{t('Chargement…')}</p> : !data.backups.length ? <p className="p-5 text-sm text-slate-500">{t('Aucune sauvegarde pour le moment.')}</p> :
        <ul className="divide-y divide-slate-100">{data.backups.map(item => {
          const Icon = item.source === 'server' ? Server : HardDrive;
          return <li key={item.id} className="flex flex-wrap items-center gap-3 p-4">
            <Icon className="h-5 w-5 shrink-0 text-emerald-700" />
            <div className="min-w-0 flex-1"><p className="font-medium text-slate-800">{when(item.date)}</p><p className="text-xs text-slate-500">{t(item.label)} · {size(item.size)}</p></div>
            <button type="button" disabled={working} onClick={() => void download(item.id, item.date)} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
              {busy === 'download-' + item.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}{t('Télécharger')}
            </button>
          </li>;
        })}</ul>}
    </section>
    <p className="text-xs text-slate-500">{t('Revenir à une sauvegarde se fait sur le serveur par la personne chargée de l’hébergement, jamais depuis ce site.')}</p>
  </div>;
}
