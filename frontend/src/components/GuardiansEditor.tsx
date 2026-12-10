import { Plus, Trash2 } from 'lucide-react';
import { t } from '../i18n/index';

/** One other person responsible for a pupil: an existing parent record (parentId) or a new one. */
export type GuardianDraft = { parentId?: string; name?: string; relation: string; firstName: string; lastName: string; phone: string; email: string };

export const guardiansFromStudent = (student: any): GuardianDraft[] => (student?.guardians || []).map((row: any) => ({
  parentId: row.parentId, name: `${row.parent?.firstName || ''} ${row.parent?.lastName || ''}`.trim(), relation: row.relation || '', firstName: '', lastName: '', phone: row.parent?.phone || '', email: row.parent?.email || '',
}));

/** What the server expects: existing people by id, new people with their details. */
export const guardiansPayload = (rows: GuardianDraft[]) => rows
  .filter(row => row.parentId || row.firstName.trim() || row.phone.trim())
  .map(row => row.parentId ? { parentId: row.parentId, relation: row.relation.trim() || 'Tuteur' }
    : { relation: row.relation.trim() || 'Tuteur', data: { firstName: row.firstName.trim(), lastName: row.lastName.trim() || undefined, phone: row.phone.trim(), email: row.email.trim() || undefined } });

const RELATIONS = ['Père', 'Mère', 'Tuteur', 'Tutrice', 'Grand-parent', 'Oncle', 'Tante'];

/** Other people responsible for the pupil (father, mother, guardian), besides the main parent who is invoiced. */
export function GuardiansEditor({ value, onChange, inputClass }: { value: GuardianDraft[]; onChange: (rows: GuardianDraft[]) => void; inputClass: string }) {
  const set = (index: number, patch: Partial<GuardianDraft>) => onChange(value.map((row, i) => i === index ? { ...row, ...patch } : row));
  return <section className="border-t border-slate-100 pt-4">
    <h4 className="text-xs font-bold uppercase tracking-wider text-emerald-700">{t('Autres responsables')}</h4>
    <p className="mb-3 mt-1 text-xs text-slate-500">{t('Père, mère ou tuteur en plus du parent principal. Avec un compte parent à la même adresse e-mail, il voit l’enfant comme le parent principal. Les factures restent au nom du parent principal.')}</p>
    <datalist id="guardian-relations">{RELATIONS.map(item => <option key={item} value={item} />)}</datalist>
    <div className="space-y-3">
      {value.map((row, index) => <div key={index} className="rounded-xl border border-slate-200 p-3">
        <div className="flex items-start gap-2">
          {row.parentId ? <p className="flex-1 text-sm"><span className="font-semibold text-slate-800">{row.name}</span>{row.phone && <span className="text-slate-500"> · {row.phone}</span>}{row.email && <span className="block text-xs text-slate-500">{row.email}</span>}</p>
            : <div className="grid flex-1 grid-cols-1 gap-2 sm:grid-cols-2">
              <label className="text-xs font-medium text-slate-700">{t('First name')}<input required value={row.firstName} onChange={e => set(index, { firstName: e.target.value })} className={inputClass} /></label>
              <label className="text-xs font-medium text-slate-700">{t('Last name')}<input value={row.lastName} placeholder={t('Comme l’élève')} onChange={e => set(index, { lastName: e.target.value })} className={inputClass} /></label>
              <label className="text-xs font-medium text-slate-700">{t('Phone')}<input required value={row.phone} inputMode="tel" onChange={e => set(index, { phone: e.target.value })} className={inputClass} /></label>
              <label className="text-xs font-medium text-slate-700">E-mail<input type="email" value={row.email} onChange={e => set(index, { email: e.target.value })} className={inputClass} /></label>
            </div>}
          <button type="button" onClick={() => onChange(value.filter((_, i) => i !== index))} aria-label={t('Retirer ce responsable')} title={t('Retirer ce responsable')} className="rounded-lg p-2 text-rose-600 hover:bg-rose-50"><Trash2 className="h-4 w-4" /></button>
        </div>
        <label className="mt-2 block text-xs font-medium text-slate-700">{t('Relationship')}<input list="guardian-relations" value={row.relation} onChange={e => set(index, { relation: e.target.value })} placeholder={t('Père, Mère, Tuteur…')} className={inputClass} /></label>
      </div>)}
    </div>
    {value.length < 4 && <button type="button" onClick={() => onChange([...value, { relation: '', firstName: '', lastName: '', phone: '', email: '' }])} className="mt-3 inline-flex items-center gap-2 rounded-lg border border-emerald-200 px-3 py-2 text-sm font-semibold text-emerald-700 hover:bg-emerald-50"><Plus className="h-4 w-4" />{t('Ajouter un responsable')}</button>}
  </section>;
}
