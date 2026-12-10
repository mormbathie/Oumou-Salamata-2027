import { useEffect, useRef, useState } from 'react';
import { BookOpenText, Moon, Pause, Play, Quote, Sunrise } from 'lucide-react';
import { islamicApi } from '../../services/api';
import { t, locale } from '../../i18n/index';

export type Prayer = { key: string; name: string; nameAr: string; time: string };
export type IslamicToday = {
  date: string;
  location: { city: string };
  hijri: { day: number; month: number; year: number; label: string; labelAr: string; monthName: string };
  adjustment: number;
  isFriday: boolean;
  prayers: Prayer[];
  tomorrowFajr: string;
  ramadan: { active: boolean; day: number | null; daysUntil: number | null; iftar: string; suhoorEnds: string };
  verse: { surah: number; surahName: string; surahNameAr: string; ayah: number; arabic: string; french: string; audio: string; source: string } | null;
  hadith: { number: number; arabic: string; french: string; collection: string; source: string } | null;
};

const TIME_ZONE = 'Africa/Dakar';
export const ARABIC_FONT = '"Amiri","Scheherazade New","Noto Naskh Arabic",serif';
export const prayerTime = (iso: string) => new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: TIME_ZONE }).format(new Date(iso));
const prayerName = (prayer: { key: string; name: string }) => prayer.key === 'sunrise' ? t('Lever du soleil') : prayer.name;

let cache: { at: number; data: IslamicToday } | null = null;
let pending: Promise<IslamicToday> | null = null;

/** Today's Islamic information, shared by every widget and refreshed every 10 minutes. */
export function useIslamicToday(enabled = true) {
  const [data, setData] = useState<IslamicToday | null>(cache?.data ?? null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const load = () => {
      if (cache && Date.now() - cache.at < 10 * 60_000) { setData(cache.data); return; }
      pending ??= islamicApi.today().then((result: IslamicToday) => { cache = { at: Date.now(), data: result }; return result; }).finally(() => { pending = null; });
      pending.then(result => { if (active) { setData(result); setFailed(false); } }).catch(() => { if (active) setFailed(true); });
    };
    load();
    const timer = window.setInterval(load, 60_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [enabled]);
  return { data, failed };
}

/** Clears the cached day, after the Hijri adjustment changed. */
export function resetIslamicToday() { cache = null; }

function useNow(intervalMs = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), intervalMs); return () => window.clearInterval(timer); }, [intervalMs]);
  return now;
}

function duration(ms: number) {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  const hours = Math.floor(minutes / 60), rest = minutes % 60;
  return hours ? `${hours} h ${String(rest).padStart(2, '0')}` : `${rest} min`;
}

const FIVE = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'];

/** The next of the five prayers, rolling over to tomorrow's Fajr after Isha. */
export function upcomingPrayer(data: IslamicToday, now: number) {
  const prayers = data.prayers.filter(prayer => FIVE.includes(prayer.key));
  const next = prayers.find(prayer => new Date(prayer.time).getTime() > now);
  if (next) return { key: next.key, name: next.name, time: next.time, tomorrow: false };
  const fajr = prayers[0];
  return { key: 'fajr', name: fajr?.name || 'Fajr', time: data.tomorrowFajr, tomorrow: true };
}

// A light eight-pointed-star lattice, drawn in the band's own ink.
const pattern = `url("data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="56" height="56" viewBox="0 0 56 56"><g fill="none" stroke="#fde68a" stroke-width="1"><path d="M28 6l6 16 16 6-16 6-6 16-6-16-16-6 16-6z"/><path d="M12 12h32v32H12z" transform="rotate(45 28 28)"/></g></svg>')}")`;

/** Dark band: Hijri date, Friday / Ramadan notice, the five prayers and the countdown to the next one. */
export function PrayerBand({ data, compact = false }: { data: IslamicToday; compact?: boolean }) {
  const now = useNow();
  const next = upcomingPrayer(data, now);
  const gregorian = new Intl.DateTimeFormat(locale(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: TIME_ZONE }).format(new Date(`${data.date}T12:00:00Z`));
  const iftarIn = new Date(data.ramadan.iftar).getTime() - now;
  return <section aria-label={t('Heures de prière et date hégirienne')} className="relative overflow-hidden rounded-2xl bg-emerald-950 text-white shadow-lg">
    <div aria-hidden className="pointer-events-none absolute inset-0 opacity-[0.07]" style={{ backgroundImage: pattern }} />
    <div className={`relative grid gap-5 ${compact ? 'p-4' : 'p-5'} lg:grid-cols-[minmax(240px,1fr)_2fr] lg:items-center`}>
      <div className="min-w-0">
        <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-amber-200"><Moon className="h-3.5 w-3.5" />{t('Calendrier hégirien')}</p>
        <p className="mt-1 text-2xl font-bold tracking-tight">{data.hijri.label}</p>
        <p className="mt-0.5 text-lg text-amber-200" dir="rtl" lang="ar">{data.hijri.labelAr}</p>
        <p className="mt-1 text-xs capitalize text-white/60">{gregorian} · {data.location.city}</p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {data.isFriday && <span className="rounded-full bg-amber-600 px-2.5 py-0.5 text-[11px] font-semibold">{t('Joumou‘a Moubarak — prière du vendredi')}</span>}
          {data.ramadan.active && <span className="rounded-full bg-amber-600 px-2.5 py-0.5 text-[11px] font-semibold">{t('Ramadan · jour {0}', [data.ramadan.day])}</span>}
          {!data.ramadan.active && data.ramadan.daysUntil !== null && <span className="rounded-full border border-amber-200/40 px-2.5 py-0.5 text-[11px] font-semibold text-amber-200">{t('Ramadan dans {0} jour(s)', [data.ramadan.daysUntil])}</span>}
        </div>
      </div>
      <div className="min-w-0">
        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-200">{t('Heures de prière')}</p>
          <p className="text-sm" aria-live="polite">{t('Prochaine')} : <b className="text-amber-300">{next.name}</b>{next.tomorrow ? ` (${t('demain')})` : ''} · <b>{prayerTime(next.time)}</b> · {t('dans {0}', [duration(new Date(next.time).getTime() - now)])}</p>
        </div>
        <ol className="grid grid-cols-5 gap-1.5 sm:gap-2">
          {data.prayers.filter(prayer => FIVE.includes(prayer.key)).map(prayer => {
            const isNext = !next.tomorrow && prayer.key === next.key;
            const past = new Date(prayer.time).getTime() <= now;
            return <li key={prayer.key} aria-current={isNext ? 'time' : undefined} className={`rounded-xl px-1.5 py-2 text-center sm:px-3 ${isNext ? 'bg-amber-300 text-emerald-950 shadow-md' : past ? 'bg-white/5 text-white/50' : 'bg-white/10'}`}>
              <p className="truncate text-[11px] font-semibold sm:text-xs">{prayer.name}</p>
              <p className={`truncate text-[11px] ${isNext ? 'text-emerald-950/70' : 'text-amber-200/80'}`} dir="rtl" lang="ar">{prayer.nameAr}</p>
              <p className="mt-0.5 text-base font-bold sm:text-lg" style={{ fontVariantNumeric: 'tabular-nums' }}>{prayerTime(prayer.time)}</p>
            </li>;
          })}
        </ol>
        {data.ramadan.active && <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-white/80">
          <span className="inline-flex items-center gap-1"><Sunrise className="h-3.5 w-3.5" />{t('Fin du suhour')} : <b>{prayerTime(data.ramadan.suhoorEnds)}</b></span>
          <span>{t('Iftar')} : <b className="text-amber-300">{prayerTime(data.ramadan.iftar)}</b>{iftarIn > 0 ? ` (${t('dans {0}', [duration(iftarIn)])})` : ''}</span>
        </p>}
      </div>
    </div>
  </section>;
}

const card = 'rounded-2xl border border-slate-200 bg-white p-5 shadow-sm';

export function VerseCard({ verse }: { verse: NonNullable<IslamicToday['verse']> }) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  useEffect(() => () => { audio.current?.pause(); }, []);
  const toggle = () => {
    if (!audio.current) {
      audio.current = new Audio(verse.audio);
      audio.current.addEventListener('ended', () => setPlaying(false));
      audio.current.addEventListener('pause', () => setPlaying(false));
      audio.current.addEventListener('play', () => setPlaying(true));
    }
    if (audio.current.paused) void audio.current.play().catch(() => setPlaying(false)); else audio.current.pause();
  };
  return <article className={`${card} flex flex-col`}>
    <div className="mb-3 flex items-start justify-between gap-3">
      <div><h2 className="flex items-center gap-2 font-semibold text-slate-900"><BookOpenText className="h-4 w-4 text-emerald-700" />{t('Verset du jour')}</h2>
        <p className="text-xs text-slate-500">{t('Sourate {0}', [verse.surahName])} (<span dir="rtl" lang="ar">{verse.surahNameAr}</span>), {t('verset {0}', [verse.ayah])}</p></div>
      <button type="button" onClick={toggle} aria-label={playing ? t('Mettre la récitation en pause') : t('Écouter la récitation')} className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-emerald-200 px-3 py-1.5 text-xs font-semibold text-emerald-900 hover:bg-emerald-50">{playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}{playing ? t('Pause') : t('Écouter')}</button>
    </div>
    <p className="rounded-xl bg-emerald-50 p-4 text-right text-2xl leading-[2.2] text-emerald-950" dir="rtl" lang="ar" style={{ fontFamily: ARABIC_FONT }}>{verse.arabic}</p>
    <p className="mt-3 text-sm italic leading-relaxed text-slate-700">« {verse.french} »</p>
    <p className="mt-auto pt-3 text-[11px] text-slate-400">{t('Récitation : Mishary Alafasy')} · {verse.source}</p>
  </article>;
}

export function HadithCard({ hadith }: { hadith: NonNullable<IslamicToday['hadith']> }) {
  const [expanded, setExpanded] = useState(false);
  const long = hadith.french.length > 420;
  return <article className={`${card} flex flex-col`}>
    <div className="mb-3"><h2 className="flex items-center gap-2 font-semibold text-slate-900"><Quote className="h-4 w-4 text-emerald-700" />{t('Hadith du jour')}</h2>
      <p className="text-xs text-slate-500">{hadith.collection}, n° {hadith.number}</p></div>
    {hadith.arabic && <div className="rounded-xl bg-emerald-50 p-4"><p className={`text-right text-lg leading-[2] text-emerald-950 ${expanded ? '' : 'line-clamp-3'}`} dir="rtl" lang="ar" style={{ fontFamily: ARABIC_FONT }}>{hadith.arabic}</p></div>}
    <p className={`mt-3 whitespace-pre-line text-sm leading-relaxed text-slate-700 ${expanded ? '' : 'line-clamp-6'}`}>{hadith.french}</p>
    {long && <button type="button" onClick={() => setExpanded(value => !value)} className="mt-1 self-start text-xs font-semibold text-emerald-700 hover:underline">{expanded ? t('Réduire') : t('Lire la suite')}</button>}
    <p className="mt-auto pt-3 text-[11px] text-slate-400">{t('Source')} : {hadith.source}</p>
  </article>;
}

// ── Azan at prayer time ─────────────────────────────────────────────────────────
const ADHAN_AUDIO = 'https://cdn.aladhan.com/audio/adhans/a1.mp3';
const ADHAN_KEY = 'assakina.adhan.enabled';
const readAdhan = () => { try { return localStorage.getItem(ADHAN_KEY) === '1'; } catch { return false; } };
const listeners = new Set<(on: boolean) => void>();
let adhanAudio: HTMLAudioElement | null = null;

export function playAdhan() {
  adhanAudio ??= new Audio(ADHAN_AUDIO);
  adhanAudio.currentTime = 0;
  return adhanAudio.play();
}
export function stopAdhan() { adhanAudio?.pause(); }

/** Each person switches the azan on for themselves (kept on this device). */
export function useAdhanSetting() {
  const [on, setOn] = useState(readAdhan);
  useEffect(() => { listeners.add(setOn); return () => { listeners.delete(setOn); }; }, []);
  const change = (value: boolean) => {
    try { localStorage.setItem(ADHAN_KEY, value ? '1' : '0'); } catch { /* private browsing: kept for this visit only */ }
    listeners.forEach(listener => listener(value));
    if (value && 'Notification' in window && Notification.permission === 'default') void Notification.requestPermission().catch(() => undefined);
  };
  return [on, change] as const;
}

/** Mounted once in the layout: plays the azan and shows a notification when a prayer time comes. */
export function AdhanScheduler({ enabled }: { enabled: boolean }) {
  const [on] = useAdhanSetting();
  const { data } = useIslamicToday(enabled && on);
  const played = useRef<string>('');
  useEffect(() => {
    if (!enabled || !on || !data) return;
    const check = () => {
      const now = Date.now();
      const due = data.prayers.filter(prayer => FIVE.includes(prayer.key))
        .find(prayer => { const at = new Date(prayer.time).getTime(); return now >= at && now - at < 90_000; });
      if (!due || played.current === due.time) return;
      played.current = due.time;
      void playAdhan().catch(() => undefined);
      try { if ('Notification' in window && Notification.permission === 'granted') new Notification(t('Heure de la prière : {0}', [prayerName(due)]), { body: `${due.nameAr} · ${prayerTime(due.time)}`, icon: '/pwa/icon-192.png' }); } catch { /* notifications unavailable */ }
    };
    check();
    const timer = window.setInterval(check, 15_000);
    return () => window.clearInterval(timer);
  }, [enabled, on, data]);
  return null;
}

/** Switch and test button for the azan. */
export function AdhanToggle() {
  const [on, setOn] = useAdhanSetting();
  const [playing, setPlaying] = useState(false);
  const test = () => {
    if (playing) { stopAdhan(); setPlaying(false); return; }
    setPlaying(true);
    playAdhan().then(() => adhanAudio?.addEventListener('ended', () => setPlaying(false), { once: true })).catch(() => setPlaying(false));
  };
  return <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-3 text-sm">
    <label className="flex min-h-10 flex-1 items-center gap-2 font-medium text-slate-800"><input type="checkbox" checked={on} onChange={e => setOn(e.target.checked)} className="h-4 w-4 accent-emerald-700" />
      {t('Jouer l’azan à l’heure de chaque prière')} <span className="font-normal text-slate-500">({t('tant que l’application est ouverte sur cet appareil')})</span></label>
    <button type="button" onClick={test} className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-200 px-3 font-semibold text-slate-800">{playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}{playing ? t('Arrêter') : t('Écouter l’azan')}</button>
  </div>;
}
