import { school } from '../config/school';
import React, { useEffect, useRef, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { ArrowLeft, Check, Eye, EyeOff, Loader2, LockKeyhole, Mail } from 'lucide-react';
import { useAuth } from '../auth/AuthContext';
import { pinResetRequested } from '../auth/appLock';
import { t } from '../i18n';
import { LanguageSelector } from '../components/LanguageSelector';

type Stage = 'credentials' | 'checking' | 'otp' | 'authenticating' | 'done';
const CODE_LENGTH = 6;

const input = 'w-full rounded-xl border border-white/10 bg-white/[0.04] px-4 py-3 text-[15px] text-white placeholder:text-slate-500 outline-none transition focus:border-emerald-400 focus:bg-white/[0.06] focus:ring-2 focus:ring-emerald-400/25 disabled:opacity-60';
const primary = 'flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-b from-emerald-500 to-emerald-700 px-4 py-3 text-sm font-bold text-white shadow-lg shadow-black/30 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50';

/** One of the three steps shown on the right panel: done, in progress or waiting. */
function Step({ label, state }: { label: string; state: 'todo' | 'active' | 'done' }) {
  return <li className={`flex items-center gap-3 text-sm transition ${state === 'todo' ? 'text-slate-500' : 'text-slate-100'}`}>
    <span className={`flex h-6 w-6 items-center justify-center rounded-full border transition ${state === 'done' ? 'border-emerald-400 bg-emerald-400 text-emerald-950' : state === 'active' ? 'border-emerald-400 text-emerald-300' : 'border-slate-600'}`}>
      {state === 'done' ? <Check className="h-3.5 w-3.5" strokeWidth={3} /> : state === 'active' ? <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" /> : null}
    </span>{label}
  </li>;
}

/** Six digit boxes: typing moves forward, Backspace moves back, pasting fills them all. */
function CodeInput({ value, onChange, disabled }: { value: string; onChange: (code: string) => void; disabled?: boolean }) {
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  useEffect(() => { refs.current[0]?.focus(); }, []);
  const set = (index: number, digit: string) => {
    const chars = value.padEnd(CODE_LENGTH, ' ').split('');
    chars[index] = digit || ' ';
    onChange(chars.join('').replace(/\s+$/, ''));
  };
  return <div className="flex justify-center gap-2 sm:gap-3" role="group" dir="ltr" aria-label={t('Code de vérification à 6 chiffres')}>
    {Array.from({ length: CODE_LENGTH }, (_, i) => <input key={i} ref={el => { refs.current[i] = el; }} disabled={disabled}
      value={value[i]?.trim() || ''} inputMode="numeric" autoComplete={i === 0 ? 'one-time-code' : 'off'} maxLength={1} aria-label={`${t('Chiffre')} ${i + 1}`}
      onChange={e => { const digit = e.target.value.replace(/\D/g, '').slice(-1); set(i, digit); if (digit && i < CODE_LENGTH - 1) refs.current[i + 1]?.focus(); }}
      onKeyDown={e => { if (e.key === 'Backspace' && !value[i]?.trim() && i > 0) { set(i - 1, ''); refs.current[i - 1]?.focus(); e.preventDefault(); } }}
      onPaste={e => { const digits = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, CODE_LENGTH); if (digits) { e.preventDefault(); onChange(digits); refs.current[Math.min(digits.length, CODE_LENGTH - 1)]?.focus(); } }}
      className="h-14 w-11 rounded-xl border border-white/10 bg-white/[0.04] text-center text-xl font-semibold text-white outline-none transition focus:border-emerald-400 focus:ring-2 focus:ring-emerald-400/25 disabled:opacity-60 sm:w-12" />)}
  </div>;
}

export const LoginPage: React.FC = () => {
  const { directLogin, authenticated, initializing, user } = useAuth();
  const navigate = useNavigate();
  const { state } = useLocation();
  const returnTo = typeof state?.returnTo === 'string' && /^\/teacher-badge(?:#ASDOOR1:[0-9a-f]{48})?$/.test(state.returnTo) ? state.returnTo : null;
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [code, setCode] = useState('');
  const [stage, setStage] = useState<Stage>('credentials');
  const [recovery, setRecovery] = useState(false);
  const [email, setEmail] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const busy = stage === 'checking' || stage === 'authenticating' || stage === 'done';

  useEffect(() => {
    if (authenticated && !initializing) navigate(returnTo || (user?.roles?.includes('PARENT') ? '/students' : '/'), { replace: true });
  }, [authenticated, initializing, navigate, user, returnTo]);

  // Step 1 sends the credentials; an account with an authenticator app answers TOTP_REQUIRED (step 2).
  const signIn = async (totp?: string) => {
    setError('');
    setStage(totp ? 'authenticating' : 'checking');
    try {
      await directLogin(username, password, totp);
      setStage('done');
    } catch (err: any) {
      if (err.code === 'TOTP_REQUIRED') { setCode(''); setStage('otp'); return; }
      setError(err.code === 'PASSWORD_UPDATE_REQUIRED' ? t('Your temporary password must be changed. Please contact an administrator.') : err.message || t('Sign-in failed.'));
      if (totp) { setCode(''); setStage('otp'); } else setStage('credentials');
    }
  };

  const submitCredentials = (event: React.FormEvent) => { event.preventDefault(); void signIn(); };
  const submitCode = (event?: React.FormEvent) => { event?.preventDefault(); if (code.length === CODE_LENGTH) void signIn(code); };
  // The code is sent as soon as the sixth digit is typed or pasted.
  useEffect(() => { if (stage === 'otp' && code.length === CODE_LENGTH && !error) void signIn(code); }, [code]); // eslint-disable-line react-hooks/exhaustive-deps

  const recover = async (event: React.FormEvent) => {
    event.preventDefault(); setLoading(true); setError(''); setNotice('');
    try {
      const response = await fetch('/api/auth/forgot-password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) });
      if (!response.ok) throw new Error(t('Unable to complete the operation.'));
      setNotice(t('If this address belongs to an active account, a reset link will be sent.'));
    } catch (err: any) { setError(err.message); } finally { setLoading(false); }
  };

  const otpStep = stage === 'otp' || (stage === 'authenticating' && code.length === CODE_LENGTH);
  const steps = {
    credentials: stage === 'credentials' ? 'active' as const : 'done' as const,
    security: stage === 'credentials' ? 'todo' as const : stage === 'checking' || stage === 'otp' ? 'active' as const : 'done' as const,
    auth: stage === 'done' ? 'done' as const : stage === 'authenticating' ? 'active' as const : 'todo' as const,
  };

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-slate-950 p-4 text-slate-200">
      <div aria-hidden className="pointer-events-none absolute -left-40 -top-40 h-[32rem] w-[32rem] rounded-full bg-emerald-500/15 blur-3xl" />
      <div aria-hidden className="pointer-events-none absolute -bottom-48 -right-40 h-[36rem] w-[36rem] rounded-full bg-teal-900/50 blur-3xl" />
      <div className="absolute end-4 top-4 z-10"><LanguageSelector className="h-10 max-w-32 rounded-xl border border-white/10 bg-white/5 px-2 text-sm text-slate-200 [&>option]:text-slate-900" /></div>

      <main className="relative grid w-full max-w-4xl overflow-hidden rounded-3xl border border-white/10 bg-slate-900/90 shadow-2xl shadow-black/50 backdrop-blur md:grid-cols-2">
        {/* Left: the form of the current step */}
        <section className="p-7 sm:p-10">
          <div className="mb-8 flex items-center gap-3 md:hidden">
            <img src={school.logo} alt="" className="h-11 w-11 rounded-xl bg-white object-contain p-0.5" />
            <div><p className="font-semibold text-white">{school.shortName}</p><p className="text-[11px] uppercase tracking-[0.18em] text-emerald-300">{t('Secure School Management Platform')}</p></div>
          </div>

          {recovery ? <form onSubmit={recover} className="space-y-5">
            <button type="button" onClick={() => { setRecovery(false); setError(''); setNotice(''); }} className="inline-flex items-center gap-1.5 text-sm text-slate-400 hover:text-white"><ArrowLeft className="h-4 w-4 rtl:rotate-180" />{t('Back to sign in')}</button>
            <div><h1 className="text-3xl font-bold tracking-tight text-white">{t('Reset my password')}</h1><p className="mt-2 text-sm text-slate-400">{t('The link expires after 15 minutes. Check your spam folder too.')}</p></div>
            {error && <p role="alert" className="rounded-xl border border-rose-400/30 bg-rose-500/10 p-3 text-sm text-rose-200">{error}</p>}
            {notice && <p role="status" className="rounded-xl border border-emerald-400/30 bg-emerald-400/10 p-3 text-sm text-emerald-100">{notice}</p>}
            <label className="block text-sm font-medium text-slate-300">{t('Email address')}<div className="relative mt-2"><Mail className="pointer-events-none absolute start-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" /><input type="email" required autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} className={`${input} ps-11`} /></div></label>
            <button disabled={loading} className={primary}>{loading && <Loader2 className="h-4 w-4 animate-spin" />}{t('Send reset link')}</button>
          </form>

          : otpStep ? <form onSubmit={submitCode} className="space-y-6 text-center">
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full border border-emerald-400/40 bg-emerald-400/10 shadow-[0_0_0_8px_rgba(52,211,153,0.06)]"><LockKeyhole className="h-7 w-7 text-emerald-300" /></div>
            <div><h1 className="text-2xl font-bold tracking-tight text-white">{t('Vérifiez que c’est vous')}</h1>
              <p className="mt-2 text-sm text-slate-400">{t('Open your authenticator app and type the 6-digit code shown for As Sakina.')} <b className="text-slate-200">{username}</b></p></div>
            {error && <p role="alert" className="rounded-xl border border-rose-400/30 bg-rose-500/10 p-3 text-start text-sm text-rose-200">{error}</p>}
            <CodeInput value={code} onChange={value => { setCode(value); if (error) setError(''); }} disabled={stage === 'authenticating'} />
            <button type="submit" disabled={code.length !== CODE_LENGTH || stage === 'authenticating'} className={primary}>
              {stage === 'authenticating' && <Loader2 className="h-4 w-4 animate-spin" />}{stage === 'authenticating' ? t('Vérification…') : t('Vérifier le code')}
            </button>
            <button type="button" onClick={() => { setStage('credentials'); setCode(''); setPassword(''); setError(''); }} className="inline-flex items-center gap-1.5 text-sm text-slate-400 hover:text-white"><ArrowLeft className="h-4 w-4 rtl:rotate-180" />{t('Use another account')}</button>
          </form>

          : <form onSubmit={submitCredentials} className="space-y-5">
            <div><h1 className="text-3xl font-bold tracking-tight text-white">{t('Bon retour')}</h1><p className="mt-2 text-sm text-slate-400">{t('Connectez-vous pour accéder à votre espace.')}</p>{pinResetRequested() && <p role="status" className="mt-3 rounded-xl border border-emerald-400/30 bg-emerald-500/10 p-3 text-sm text-emerald-100">{t('Code PIN oublié : connectez-vous avec votre mot de passe, vous choisirez ensuite un nouveau code.')}</p>}</div>
            {error && <p role="alert" className="rounded-xl border border-rose-400/30 bg-rose-500/10 p-3 text-sm text-rose-200">{error}</p>}
            <div><label htmlFor="username" className="mb-2 block text-sm font-medium text-slate-300">{t('Username or phone number')}</label>
              <input id="username" type="text" autoComplete="username" autoCapitalize="none" required value={username} disabled={busy} onChange={e => setUsername(e.target.value)} placeholder={t('Your username or 77 123 45 67')} className={input} /></div>
            <div><label htmlFor="password" className="mb-2 block text-sm font-medium text-slate-300">{t('Password')}</label>
              <div className="relative"><input id="password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" required value={password} disabled={busy} onChange={e => setPassword(e.target.value)} placeholder={t('Your password')} className={`${input} pe-12`} />
                <button type="button" onClick={() => setShowPassword(!showPassword)} aria-label={showPassword ? t('Masquer le mot de passe') : t('Afficher le mot de passe')} className="absolute end-2 top-1/2 -translate-y-1/2 rounded-lg p-2 text-slate-400 hover:text-white">{showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}</button></div></div>
            <button type="submit" disabled={busy || initializing} className={`${primary} mt-2`}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}{busy ? t('Signing in…') : t('Sign in')}</button>
            <div className="space-y-2 pt-2 text-center text-sm">
              <button type="button" onClick={() => { setRecovery(true); setError(''); setNotice(''); }} className="font-medium text-emerald-300 hover:text-emerald-200">{t('Forgot password?')}</button>
              <p className="text-xs text-slate-500">{t('First sign-in: change your temporary password in your profile after signing in.')}</p>
            </div>
          </form>}
        </section>

        {/* Right: identity and sign-in progress */}
        <aside className="relative hidden flex-col items-center justify-center gap-10 overflow-hidden border-s border-white/5 bg-gradient-to-br from-emerald-950 via-slate-900 to-slate-950 p-10 md:flex">
          <div aria-hidden className="absolute inset-0 bg-[radial-gradient(circle_at_50%_35%,rgba(52,211,153,0.16),transparent_60%)]" />
          <div className="relative flex h-44 w-44 items-center justify-center">
            <span aria-hidden className={`absolute inset-0 rounded-full border-2 border-dashed border-emerald-400/40 ${busy ? 'motion-safe:animate-spin' : 'motion-safe:animate-[spin_24s_linear_infinite]'}`} />
            <span aria-hidden className="absolute inset-4 rounded-full bg-slate-950 shadow-[inset_0_0_30px_rgba(0,0,0,0.6)]" />
            <img src={school.logo} alt={school.name} className={`relative h-24 w-24 rounded-full bg-white object-contain p-1 ring-4 transition ${stage === 'done' ? 'scale-105 ring-emerald-400' : 'ring-emerald-400/30'}`} />
          </div>
          <div className="relative text-center"><p className="text-lg font-semibold text-white">{school.shortName}</p><p className="mt-1 text-[11px] uppercase tracking-[0.22em] text-emerald-300">{t('Secure School Management Platform')}</p></div>
          <ol className="relative w-full max-w-[15rem] space-y-4" aria-label={t('Étapes de connexion')}>
            <Step label={t('Identifiants')} state={steps.credentials} />
            <Step label={t('Vérification de sécurité')} state={steps.security} />
            <Step label={t('Authentification')} state={steps.auth} />
          </ol>
        </aside>
      </main>
    </div>
  );
};
