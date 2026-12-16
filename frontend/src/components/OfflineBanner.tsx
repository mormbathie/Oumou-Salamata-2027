import { useEffect, useState } from 'react';
import { CloudOff } from 'lucide-react';
import { t, locale } from '../i18n/index';
import { servedFromDeviceSince } from '../services/offlineCache';

/** Says when the screen shows the device's copy (no Internet or a very slow network), and from when. */
export function OfflineBanner() {
  const [offline, setOffline] = useState(() => navigator.onLine === false);
  const [since, setSince] = useState<number | null>(servedFromDeviceSince);
  useEffect(() => {
    const update = () => setOffline(navigator.onLine === false);
    const copy = (event: Event) => setSince((event as CustomEvent<number | null>).detail);
    window.addEventListener('online', update); window.addEventListener('offline', update); window.addEventListener('offline-cache', copy);
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update); window.removeEventListener('offline-cache', copy); };
  }, []);
  if (!offline && !since) return null;
  const when = since ? new Date(since).toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
  return (
    <div role="status" className="flex shrink-0 items-center gap-2 bg-amber-100 px-4 py-2 text-xs font-medium text-amber-900">
      <CloudOff className="h-4 w-4 shrink-0" />
      <span className="min-w-0">{offline ? t('Hors ligne') : t('Réseau lent')}{when ? ` · ${t('données du {0}', [when])}` : ''}{offline ? ` · ${t('consultation seulement')}` : ''}</span>
    </div>
  );
}
