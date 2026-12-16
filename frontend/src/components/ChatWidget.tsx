import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { MessageCircleMore, X } from 'lucide-react';
import { useLive } from '../live/LiveContext';
import { registerBackCloser } from '../live/backButton';
import { ChatPanel } from '../pages/MessagesPage';
import { t } from '../i18n/index';

/** The chat bubble at the bottom of every page: write and answer without leaving the page. */
export function ChatWidget() {
  const { messages } = useLive();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  useEffect(() => { if (pathname === '/messages') setOpen(false); }, [pathname]);
  useEffect(() => (open ? registerBackCloser('chat-widget', () => setOpen(false)) : undefined), [open]);
  useEffect(() => {
    if (!open) return;
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [open]);
  // The full messaging page is already open. On a phone the bubble only shows on the home (Menu → Messagerie elsewhere).
  if (pathname === '/messages') return null;
  const label = messages ? t('Messagerie : {0} conversation(s) non lue(s)', [messages]) : t('Messagerie');
  return <>
    {open && <div data-back-layer="chat-widget" role="region" aria-label={t('Messagerie')} className="fixed inset-x-2 bottom-[5.5rem] top-16 z-40 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl shadow-black/25 sm:inset-x-auto sm:end-5 sm:top-auto sm:h-[min(600px,calc(100dvh-8rem))] sm:w-[380px] lg:bottom-24">
      <ChatPanel widget onClose={() => setOpen(false)} />
    </div>}
    <button type="button" onClick={() => setOpen(value => !value)} aria-label={open ? t('Fermer la messagerie') : label} title={open ? t('Fermer la messagerie') : label} aria-expanded={open}
      className={`fixed bottom-[5.5rem] end-4 z-50 h-14 w-14 ${open ? 'hidden sm:flex' : pathname === '/' ? 'flex' : 'hidden md:flex'} items-center justify-center rounded-full bg-emerald-700 text-white shadow-lg shadow-emerald-900/30 transition hover:scale-105 hover:bg-emerald-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-500 lg:bottom-6 lg:end-6`}>
      {open ? <X className="h-6 w-6" /> : <MessageCircleMore className="h-7 w-7" />}
      {!open && messages > 0 && <span aria-hidden="true" className="absolute -end-0.5 -top-0.5 flex h-6 min-w-6 items-center justify-center rounded-full bg-rose-600 px-1 text-xs font-bold text-white ring-2 ring-white">{messages > 99 ? '99+' : messages}</span>}
    </button>
  </>;
}
