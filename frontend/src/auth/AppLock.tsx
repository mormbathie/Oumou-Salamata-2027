import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { KeyRound, Lock, Phone } from 'lucide-react';
import { useAuth } from './AuthContext';
import { lockApi } from '../services/api';
import { t } from '../i18n';
import {
  KNOWN_PIN, LOCKED_KEY, LOCK_DELAYS, clearPinReset, idleTooLong, isLocked, lockDelayMinutes, markActive, pinResetRequested,
  requestPinReset, setLockDelayMinutes, setLocked,
} from './appLock';

// A scanning station runs unattended for hours: it is never locked.
const NEVER_LOCKED = ['/attendance/scan'];

const errorMessage = (error: any, fallback: string) => {
  if (!error?.response) return t('No Internet connection. Try again as soon as the network is back.');
  const message = error.response.data?.message;
  return (Array.isArray(message) ? message.join(', ') : message) || t(fallback);
};
const errorCode = (error: any) => error?.response?.data?.code as string | undefined;
const mediaPlaying = () => Array.from(document.querySelectorAll('audio, video')).some(media => !(media as HTMLMediaElement).paused);

const Screen: React.FC<{ icon: React.ReactNode; title: string; text: string; children: React.ReactNode }> = ({ icon, title, text, children }) => (
  <div data-back-ignore="" className="fixed inset-0 z-[100] grid place-items-center overflow-y-auto bg-gradient-to-br from-slate-900 via-slate-800 to-emerald-950 p-4">
    <div className="w-full max-w-sm rounded-3xl border border-slate-100 bg-white p-6 text-center shadow-2xl">
      <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-emerald-50 text-emerald-700">{icon}</div>
      <h1 className="mt-4 text-xl font-bold text-slate-900">{title}</h1>
      <p className="mt-2 text-sm text-slate-600">{text}</p>
      <div className="mt-5 text-start">{children}</div>
    </div>
  </div>
);

const PinInput: React.FC<{ value: string; onChange: (value: string) => void; label: string; autoFocus?: boolean }> = ({ value, onChange, label, autoFocus }) => (
  <label className="block text-sm font-medium text-slate-700">{label}
    <input type="password" inputMode="numeric" autoComplete="off" pattern="\d*" maxLength={6} autoFocus={autoFocus} value={value} dir="ltr"
      onChange={event => onChange(event.target.value.replace(/\D/g, '').slice(0, 6))}
      className="mt-1 w-full rounded-xl border border-slate-300 p-3 text-center text-2xl tracking-[0.5em] focus:border-emerald-600 focus:outline-none" />
  </label>
);

const LinkButton: React.FC<{ label: string; onClick: () => void }> = ({ label, onClick }) => (
  <button type="button" onClick={onClick} className="mt-4 w-full text-center text-sm text-slate-500 underline">{label}</button>
);

const PhoneStep: React.FC<{ onDone: () => void; onLogout: () => void }> = ({ onDone, onLogout }) => {
  const [phone, setPhone] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true); setError('');
    try { await lockApi.savePhone(phone); onDone(); }
    catch (err) { setError(errorMessage(err, 'Number not saved.')); }
    finally { setSaving(false); }
  };
  return (
    <Screen icon={<Phone className="h-7 w-7" />} title={t('Your phone number')} text={t('Enter your phone number. You can then sign in with this number and your password.')}>
      <form onSubmit={submit}>
        <label className="block text-sm font-medium text-slate-700">{t('Phone number')}
          <input type="tel" inputMode="tel" autoComplete="tel" required autoFocus placeholder="77 123 45 67" dir="ltr" value={phone} onChange={event => setPhone(event.target.value)}
            className="mt-1 w-full rounded-xl border border-slate-300 p-3 text-lg focus:border-emerald-600 focus:outline-none" />
        </label>
        {error && <p role="alert" className="mt-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
        <button disabled={saving || !phone.trim()} className="mt-4 w-full rounded-xl bg-emerald-600 p-3 font-semibold text-white disabled:opacity-50">{saving ? t('Saving…') : t('Save')}</button>
      </form>
      <LinkButton label={t('Sign out')} onClick={onLogout} />
    </Screen>
  );
};

const PinSetupStep: React.FC<{ renewing: boolean; onDone: () => void; onLogout: () => void }> = ({ renewing, onDone, onLogout }) => {
  const [pin, setPin] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (pin !== confirm) { setError(t('The two codes are not identical.')); return; }
    setSaving(true); setError('');
    try { await lockApi.setPin(pin); onDone(); }
    catch (err) { setError(errorMessage(err, 'Code not saved.')); }
    finally { setSaving(false); }
  };
  return (
    <Screen icon={<KeyRound className="h-7 w-7" />} title={renewing ? t('Choose a new code') : t('Create your unlock code')}
      text={t('When the application is not used for a few minutes, it locks itself. This 4 to 6 digit code reopens it without typing your password again.')}>
      <form onSubmit={submit} className="space-y-3">
        <PinInput label={t('New code')} value={pin} onChange={setPin} autoFocus />
        <PinInput label={t('Confirm the code')} value={confirm} onChange={setConfirm} />
        {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
        <button disabled={saving || pin.length < 4 || confirm.length < 4} className="w-full rounded-xl bg-emerald-600 p-3 font-semibold text-white disabled:opacity-50">{saving ? t('Saving…') : t('Save the code')}</button>
      </form>
      <LinkButton label={t('Sign out')} onClick={onLogout} />
    </Screen>
  );
};

const LockScreen: React.FC<{ name: string; onUnlock: () => void; onForgot: () => void; onLogout: () => void }> = ({ name, onUnlock, onForgot, onLogout }) => {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setChecking(true); setError('');
    try { await lockApi.verifyPin(pin); onUnlock(); }
    catch (err) {
      setPin('');
      if (errorCode(err) === 'PIN_LOCKED') { onLogout(); return; }
      setError(errorMessage(err, 'Incorrect code.'));
    } finally { setChecking(false); }
  };
  return (
    <Screen icon={<Lock className="h-7 w-7" />} title={t('Application locked')} text={name ? t('{0}, enter your code to continue.', [name]) : t('Enter your code to continue.')}>
      <form onSubmit={submit} className="space-y-3">
        <PinInput label={t('Unlock code')} value={pin} onChange={setPin} autoFocus />
        {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
        <button disabled={checking || pin.length < 4} className="w-full rounded-xl bg-emerald-600 p-3 font-semibold text-white disabled:opacity-50">{checking ? t('Checking…') : t('Unlock')}</button>
      </form>
      <button type="button" onClick={onForgot} className="mt-4 w-full rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-semibold text-emerald-800">{t('Code PIN oublié ?')}</button>
      <p className="mt-1 text-center text-xs text-slate-500">{t('Reconnectez-vous avec votre mot de passe, puis choisissez un nouveau code.')}</p>
      <LinkButton label={t('Sign out')} onClick={onLogout} />
    </Screen>
  );
};

/**
 * Wraps the signed-in application: staff give their phone number once, every account chooses an unlock
 * code, then the app locks itself after the chosen delay without use (the session lasts 30 days without use).
 */
export const AppLock: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, logout } = useAuth();
  const location = useLocation();
  const [status, setStatus] = useState<{ hasPin: boolean; needsPhone: boolean } | null>(null);
  const [renewing, setRenewing] = useState(pinResetRequested);
  const [locked, setLockedState] = useState(() => localStorage.getItem(KNOWN_PIN) === '1' && (isLocked() || idleTooLong()));
  const exempt = NEVER_LOCKED.some(path => location.pathname.startsWith(path));
  const exemptRef = useRef(exempt);
  exemptRef.current = exempt;

  const load = useCallback(() => lockApi.status().then(value => {
    localStorage.setItem(KNOWN_PIN, value.hasPin ? '1' : '0');
    setStatus(value);
  }).catch(() => setStatus({ hasPin: localStorage.getItem(KNOWN_PIN) === '1', needsPhone: false })), []);
  useEffect(() => { void load(); }, [load, user?.userId]);

  const lock = useCallback(() => { setLocked(true); setLockedState(true); }, []);
  const active = Boolean(status?.hasPin && !status.needsPhone && !renewing && !locked);

  useEffect(() => {
    if (!active) return;
    if (!exemptRef.current && idleTooLong()) { lock(); return; }
    markActive();
    let last = 0;
    const touch = () => { const now = Date.now(); if (now - last > 10_000) { last = now; markActive(now); } };
    const check = () => {
      if (exemptRef.current || mediaPlaying()) { markActive(); return; }
      if (isLocked() || idleTooLong()) lock();
    };
    const onVisible = () => { if (document.visibilityState === 'visible') check(); };
    const onStorage = (event: StorageEvent) => { if (event.key === LOCKED_KEY && event.newValue === '1') setLockedState(true); };
    const events = ['pointerdown', 'keydown', 'touchstart', 'wheel', 'scroll'] as const;
    events.forEach(name => window.addEventListener(name, touch, { passive: true, capture: true }));
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    window.addEventListener('storage', onStorage);
    const interval = window.setInterval(() => { if (document.visibilityState === 'visible') check(); }, 15_000);
    return () => {
      events.forEach(name => window.removeEventListener(name, touch, { capture: true }));
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
      window.removeEventListener('storage', onStorage);
      window.clearInterval(interval);
    };
  }, [active, lock]);

  // Unlocked in another tab: follow it.
  useEffect(() => {
    if (!locked) return;
    const onStorage = (event: StorageEvent) => { if (event.key === LOCKED_KEY && !event.newValue) setLockedState(false); };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [locked]);

  const unlock = () => { setLocked(false); markActive(); setLockedState(false); };
  const forgot = () => { requestPinReset(); logout(); };

  if (!status) return <div className="grid min-h-screen place-items-center text-sm text-slate-500">{t('Loading…')}</div>;
  if (status.needsPhone) return <PhoneStep onLogout={logout} onDone={() => void load()} />;
  if (!status.hasPin || renewing) {
    return <PinSetupStep renewing={renewing && status.hasPin} onLogout={logout}
      onDone={() => { clearPinReset(); setRenewing(false); unlock(); void load(); }} />;
  }
  // A code reset by the administrator: the server lets the lock screen through, then a new code is asked.
  if (locked && !exempt) return <LockScreen name={user?.firstName || ''} onUnlock={() => { unlock(); void load(); }} onForgot={forgot} onLogout={logout} />;
  return <>{children}</>;
};

/** Profile section: change the unlock code and the delay before the app locks itself. */
export const LockSettings: React.FC = () => {
  const { logout } = useAuth();
  const forgotten = () => {
    if (!window.confirm(t('Vous allez être déconnecté. Reconnectez-vous avec votre mot de passe, puis choisissez un nouveau code.'))) return;
    requestPinReset(); logout();
  };
  const [currentPin, setCurrentPin] = useState('');
  const [pin, setPin] = useState('');
  const [confirm, setConfirm] = useState('');
  const [delay, setDelay] = useState(lockDelayMinutes);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setMessage(''); setError('');
    if (pin !== confirm) { setError(t('The two new codes are not identical.')); return; }
    try {
      await lockApi.setPin(pin, currentPin);
      setCurrentPin(''); setPin(''); setConfirm('');
      setMessage(t('New code saved.'));
    } catch (err) { setError(errorMessage(err, 'Code not changed.')); }
  };
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <h2 className="flex items-center gap-2 text-lg font-semibold"><Lock className="h-5 w-5 text-emerald-700" /> {t('Application lock')}</h2>
      <label className="mt-3 block text-sm font-medium">{t('Lock after')}
        <select value={delay} onChange={event => { const minutes = Number(event.target.value); setLockDelayMinutes(minutes); setDelay(minutes); }}
          className="mt-1 w-full rounded-lg border p-3 sm:w-64">
          {LOCK_DELAYS.map(minutes => <option key={minutes} value={minutes}>{minutes < 60 ? t('{0} min without use', [minutes]) : t('1 hour without use')}</option>)}
        </select>
      </label>
      <p className="mt-1 text-xs text-slate-500">{t('Setting for this device only. After 30 days without use, the session closes and the password is asked again.')}</p>
      <form onSubmit={submit} className="mt-4 grid gap-3 sm:grid-cols-3">
        <PinInput label={t('Current code')} value={currentPin} onChange={setCurrentPin} />
        <PinInput label={t('New code')} value={pin} onChange={setPin} />
        <PinInput label={t('Confirmation')} value={confirm} onChange={setConfirm} />
        <div className="sm:col-span-3">
          {error && <p role="alert" className="mb-2 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
          {message && <p role="status" className="mb-2 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}
          <div className="flex flex-wrap items-center gap-3">
            <button disabled={pin.length < 4 || confirm.length < 4} className="rounded-lg bg-emerald-600 px-4 py-2 font-semibold text-white disabled:opacity-50">{t('Change the code')}</button>
            <button type="button" onClick={forgotten} className="text-sm text-slate-600 underline">{t('Code actuel oublié ?')}</button>
          </div>
        </div>
      </form>
    </section>
  );
};
