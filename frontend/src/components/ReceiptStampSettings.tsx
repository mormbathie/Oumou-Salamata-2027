import { useEffect, useState } from 'react';
import { CheckCircle2, ImageUp, Loader2, Stamp, Trash2 } from 'lucide-react';
import { t, translateMessage } from '../i18n';
import { receiptsApi, type ReceiptStamp } from '../services/api';
import { forgetSchoolMarks } from '../utils/schoolMarks';

/** Photo or scan → PNG with a transparent background (the white paper disappears), at most 600 px. */
async function cleanImage(file: File) {
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => { const img = new Image(); img.onload = () => resolve(img); img.onerror = () => reject(new Error(t('Image illisible.'))); img.src = url; });
    for (const max of [600, 450, 320]) {
      const scale = Math.min(1, max / Math.max(image.width, image.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(image.width * scale); canvas.height = Math.round(image.height * scale);
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
      for (let index = 0; index < pixels.data.length; index += 4) {
        const light = (pixels.data[index] + pixels.data[index + 1] + pixels.data[index + 2]) / 3;
        if (light > 215) pixels.data[index + 3] = 0;
        else if (light > 170) pixels.data[index + 3] = Math.round(pixels.data[index + 3] * (215 - light) / 45);
      }
      context.putImageData(pixels, 0, 0);
      const data = canvas.toDataURL('image/png');
      if (data.length < 650_000) return data;
    }
    throw new Error(t('Image trop lourde : recadrez-la au plus près du cachet.'));
  } finally { URL.revokeObjectURL(url); }
}

/** The school's real stamp and signature, placed on the receipts parents download. Nothing is drawn in their place. */
export function ReceiptStampSettings() {
  const [value, setValue] = useState<ReceiptStamp | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  useEffect(() => { receiptsApi.stamp().then(setValue).catch(() => setError(t('Chargement impossible.'))); }, []);

  const pick = async (key: 'stamp' | 'signature', file?: File) => {
    if (!file || !value) return;
    setError(''); setMessage('');
    try { setValue({ ...value, [key]: await cleanImage(file) }); }
    catch (e: any) { setError(e?.message || t('Image illisible.')); }
  };
  const save = async () => {
    if (!value) return;
    setSaving(true); setError(''); setMessage('');
    try { setValue(await receiptsApi.saveStamp(value)); forgetSchoolMarks(); setMessage(t('Enregistré : les prochains reçus téléchargés et les bulletins porteront ce cachet et cette signature.')); }
    catch (e: any) { setError(e?.response?.data?.message ? translateMessage(e.response.data.message) : t('Enregistrement impossible.')); }
    finally { setSaving(false); }
  };

  return <section className="rounded-2xl border border-slate-200 bg-white p-5" data-live-pause="">
    <h3 className="flex items-center gap-2 font-bold text-slate-900"><Stamp className="h-5 w-5 text-emerald-700" />{t('Cachet et signature du directeur')}</h3>
    <p className="mt-1 text-sm text-slate-600">{t('Ils sont apposés automatiquement sur les reçus électroniques (PDF) et sur les bulletins, imprimés ou téléchargés. Ils n’y figurent que s’ils sont enregistrés ici : aucun cachet n’est dessiné à leur place.')}</p>
    {!value ? <p className="mt-4 text-sm text-slate-500">{error || t('Chargement…')}</p> : <>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        {(['stamp', 'signature'] as const).map(key => <div key={key} className="rounded-xl border border-slate-200 p-4">
          <p className="text-sm font-semibold text-slate-800">{t(key === 'stamp' ? 'Cachet de l’école' : 'Signature')}</p>
          <div className="mt-2 grid h-36 place-items-center rounded-lg bg-[repeating-conic-gradient(#f1f5f9_0_25%,#fff_0_50%)] bg-[length:16px_16px]">
            {value[key] ? <img src={value[key]!} alt="" className="max-h-32 max-w-full object-contain" /> : <span className="px-4 text-center text-xs text-slate-500">{t(key === 'stamp' ? 'Aucun cachet enregistré : les reçus n’en portent pas.' : 'Pas de signature : seul le titre ci-dessous est écrit.')}</span>}
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"><ImageUp className="h-4 w-4" />{t(value[key] ? 'Changer' : 'Ajouter une photo')}
              <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={e => { void pick(key, e.target.files?.[0]); e.target.value = ''; }} /></label>
            {value[key] && <button type="button" onClick={() => setValue({ ...value, [key]: null })} className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm text-rose-700 hover:bg-rose-50"><Trash2 className="h-4 w-4" />{t('Retirer')}</button>}
          </div>
        </div>)}
      </div>
      <p className="mt-3 text-xs text-slate-500">{t('Conseil : apposez le cachet (et signez) sur une feuille blanche, prenez une photo bien nette au-dessus, puis recadrez au plus près. Le fond blanc est retiré automatiquement.')}</p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="text-sm font-medium">{t('Titre sous la signature')}<input value={value.signerTitle} maxLength={80} onChange={e => setValue({ ...value, signerTitle: e.target.value })} placeholder="La Direction" className="mt-1 w-full rounded-lg border border-slate-300 p-2.5" /></label>
        <label className="text-sm font-medium">{t('Nom du signataire (facultatif)')}<input value={value.signerName} maxLength={80} onChange={e => setValue({ ...value, signerName: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 p-2.5" /></label>
      </div>
      {error && <p role="alert" className="mt-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
      {message && <p role="status" className="mt-3 flex gap-2 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800"><CheckCircle2 className="h-5 w-5 shrink-0" />{message}</p>}
      <button type="button" onClick={save} disabled={saving} className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-xl bg-emerald-700 px-5 text-sm font-semibold text-white disabled:opacity-50">{saving && <Loader2 className="h-4 w-4 animate-spin" />}{t('Enregistrer')}</button>
    </>}
  </section>;
}
