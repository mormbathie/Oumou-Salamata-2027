import { useEffect, useMemo, useRef, useState } from 'react';
import { t, locale } from '../../i18n/index';

// As-Sakina chart palette, checked with the dataviz validator (light surface #ffffff): green, blue, amber.
export const SERIES = { green: '#047857', blue: '#2563eb', amber: '#b45309' };
const GRID = '#e2e8f0';
const TEXT_2 = '#64748b';

const compact = (n: number) => {
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `${(n / 1_000_000).toLocaleString(locale(), { maximumFractionDigits: abs >= 10_000_000 ? 0 : 1 })} M`;
  if (abs >= 10_000) return `${Math.round(n / 1000).toLocaleString(locale())} k`;
  return n.toLocaleString(locale());
};
export const fcfa = (n: number) => `${Math.round(n).toLocaleString(locale())} F CFA`;
/** Clean axis: 4 equal steps of a round size (1, 2 or 5 × 10^n) covering the maximum. */
const niceScale = (max: number) => {
  if (max <= 0) return { max: 4, ticks: [0, 1, 2, 3, 4] };
  const raw = max / 4, mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 5, 10].map(m => m * mag).find(s => s >= raw)!;
  return { max: step * 4, ticks: [0, 1, 2, 3, 4].map(i => i * step) };
};

/** Small trend line for a stat tile: history in a muted tone, the current point in the accent. */
export function Sparkline({ values, color = SERIES.green, label }: { values: number[]; color?: string; label: string }) {
  if (values.length < 2) return null;
  const w = 96, h = 32, max = Math.max(...values, 1), min = Math.min(...values, 0);
  const x = (i: number) => (i / (values.length - 1)) * (w - 6) + 3;
  const y = (v: number) => h - 4 - ((v - min) / (max - min || 1)) * (h - 8);
  const d = values.map((v, i) => `${i ? 'L' : 'M'}${x(i)},${y(v)}`).join(' ');
  return <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={label} className="shrink-0">
    <path d={d} fill="none" stroke="#94a3b8" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
    <circle cx={x(values.length - 1)} cy={y(values[values.length - 1])} r={4} fill={color} stroke="#fff" strokeWidth={2} />
  </svg>;
}

/** Ring meter for a percentage (track is a lighter step of the same hue). */
export function RingMeter({ value, label, size = 60 }: { value: number; label: string; size?: number }) {
  const r = 24, c = 2 * Math.PI * r, pct = Math.max(0, Math.min(100, value));
  return <svg width={size} height={size} viewBox="0 0 60 60" role="img" aria-label={`${label} : ${pct} %`} className="shrink-0 -rotate-90">
    <circle cx={30} cy={30} r={r} fill="none" stroke="#d1fae5" strokeWidth={7} />
    <circle cx={30} cy={30} r={r} fill="none" stroke={SERIES.green} strokeWidth={7} strokeLinecap="round" strokeDasharray={`${(pct / 100) * c} ${c}`} />
  </svg>;
}

export const monthLabel = (key: string, long = false) => {
  const [y, m] = key.split('-').map(Number);
  return new Intl.DateTimeFormat(locale(), long ? { month: 'long', year: 'numeric', timeZone: 'UTC' } : { month: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, 1)));
};

/** Single-series area chart of monthly net collections, with crosshair + tooltip on hover. */
export function MonthlyAreaChart({ data }: { data: { month: string; amount: number }[] }) {
  const [hover, setHover] = useState<number | null>(null);
  // The drawing follows the real width, so that labels stay 11 px on a phone instead of shrinking.
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(640);
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setW(Math.max(280, Math.round(entry.contentRect.width))));
    observer.observe(element);
    return () => observer.disconnect();
  }, [data.length > 0]);
  const h = 240, pad = { l: 48, r: 16, t: 16, b: 28 };
  const { max, ticks } = niceScale(Math.max(...data.map(d => d.amount), 0));
  const x = (i: number) => pad.l + (data.length === 1 ? (w - pad.l - pad.r) / 2 : (i / (data.length - 1)) * (w - pad.l - pad.r));
  const y = (v: number) => pad.t + (1 - Math.max(v, 0) / max) * (h - pad.t - pad.b);
  const line = data.map((d, i) => `${i ? 'L' : 'M'}${x(i)},${y(d.amount)}`).join(' ');
  const area = data.length ? `${line} L${x(data.length - 1)},${y(0)} L${x(0)},${y(0)} Z` : '';
  const last = data.length - 1;
  // On a narrow screen every other month is named, so that the names never overlap.
  const labelStep = data.length > 1 ? Math.max(1, Math.ceil(40 / ((w - pad.l - pad.r) / (data.length - 1)))) : 1;
  const active = hover ?? null;
  const onMove = (e: React.MouseEvent<SVGRectElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * w;
    let best = 0;
    data.forEach((_, i) => { if (Math.abs(x(i) - px) < Math.abs(x(best) - px)) best = i; });
    setHover(best);
  };
  if (!data.length) return <p className="py-16 text-center text-sm text-slate-400">{t('Aucun encaissement cette année.')}</p>;
  return <div ref={box} className="relative">
    <svg viewBox={`0 0 ${w} ${h}`} className="h-auto w-full" role="img" aria-label={t('Encaissements nets par mois')}>
      <defs><linearGradient id="dash-area" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor={SERIES.green} stopOpacity={0.16} /><stop offset="1" stopColor={SERIES.green} stopOpacity={0.02} /></linearGradient></defs>
      {ticks.map(v => <g key={v}><line x1={pad.l} x2={w - pad.r} y1={y(v)} y2={y(v)} stroke={GRID} strokeWidth={1} />
        <text x={pad.l - 8} y={y(v) + 4} textAnchor="end" fontSize={11} fill={TEXT_2} style={{ fontVariantNumeric: 'tabular-nums' }}>{compact(v)}</text></g>)}
      {data.map((d, i) => (i % labelStep === 0 || i === data.length - 1) && (i === data.length - 1 || data.length - 1 - i >= labelStep) && <text key={d.month} x={x(i)} y={h - 8} textAnchor="middle" fontSize={11} fill={TEXT_2}>{monthLabel(d.month)}</text>)}
      <path d={area} fill="url(#dash-area)" />
      <path d={line} fill="none" stroke={SERIES.green} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
      {active !== null && <line x1={x(active)} x2={x(active)} y1={pad.t} y2={y(0)} stroke="#94a3b8" strokeWidth={1} />}
      {(active !== null ? [active] : [last]).map(i => <circle key={i} cx={x(i)} cy={y(data[i].amount)} r={5} fill={SERIES.green} stroke="#fff" strokeWidth={2} />)}
      {active === null && <text x={Math.min(x(last), w - pad.r - 4)} y={y(data[last].amount) - 12} textAnchor={data.length > 1 ? 'end' : 'middle'} fontSize={12} fontWeight={600} fill="#1e293b">{compact(data[last].amount)}</text>}
      <rect x={pad.l} y={pad.t} width={w - pad.l - pad.r} height={h - pad.t - pad.b} fill="transparent" onMouseMove={onMove} onMouseLeave={() => setHover(null)} />
    </svg>
    {active !== null && <div className="pointer-events-none absolute top-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-lg"
      style={{ left: `${(x(active) / w) * 100}%`, transform: `translateX(${x(active) > w * 0.7 ? '-105%' : '8px'})` }}>
      <p className="font-semibold capitalize text-slate-800">{monthLabel(data[active].month, true)}</p>
      <p className="text-slate-600">{fcfa(data[active].amount)}</p>
    </div>}
  </div>;
}

/** Donut of a whole split into parts, 2px surface gap between segments, hover tooltip. */
export function Donut({ parts, centerLabel }: { parts: { label: string; value: number; color: string }[]; centerLabel: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const total = parts.reduce((s, p) => s + p.value, 0);
  const r = 70, sw = 20, c = 2 * Math.PI * r;
  const arcs = useMemo(() => {
    let offset = 0;
    return parts.map(p => { const len = total ? (p.value / total) * c : 0; const arc = { len, offset }; offset += len; return arc; });
  }, [parts, total, c]);
  const shown = hover !== null ? parts[hover] : null;
  return <div className="flex flex-col items-center gap-5">
    <div className="relative">
      <svg width={180} height={180} viewBox="0 0 180 180" role="img" aria-label={parts.map(p => `${p.label} : ${p.value}`).join(', ')} className="-rotate-90">
        <circle cx={90} cy={90} r={r} fill="none" stroke="#f1f5f9" strokeWidth={sw} />
        {parts.map((p, i) => arcs[i].len > 0 && <circle key={p.label} cx={90} cy={90} r={r} fill="none" stroke={p.color} strokeWidth={hover === i ? sw + 4 : sw}
          strokeDasharray={`${Math.max(arcs[i].len - 2, 0)} ${c}`} strokeDashoffset={-arcs[i].offset} className="cursor-pointer transition-all"
          onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} />)}
      </svg>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
        <span className="text-[11px] text-slate-500">{shown ? shown.label : centerLabel}</span>
        <span className="text-2xl font-bold text-slate-800">{shown ? shown.value : total}</span>
        <span className="text-[11px] text-slate-500">{shown && total ? `${Math.round((shown.value / total) * 100)} %` : t('élèves')}</span>
      </div>
    </div>
    <ul className="w-full space-y-2 text-sm">
      {parts.map((p, i) => <li key={p.label} className={`flex items-center justify-between gap-3 rounded-lg px-2 py-1 ${hover === i ? 'bg-slate-50' : ''}`} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
        <span className="flex items-center gap-2 text-slate-700"><span className="h-2.5 w-2.5 rounded-full" style={{ background: p.color }} />{p.label}</span>
        <span className="font-semibold text-slate-800" style={{ fontVariantNumeric: 'tabular-nums' }}>{p.value} <span className="font-normal text-slate-400">· {total ? Math.round((p.value / total) * 100) : 0} %</span></span>
      </li>)}
    </ul>
  </div>;
}

/** Month calendar: days with net collections carry a dot; hover/focus shows the amount. */
export function CollectionCalendar({ days, today }: { days: { day: string; amount: number }[]; today: string }) {
  const [hover, setHover] = useState<string | null>(null);
  if (!days.length) return null;
  const first = new Date(days[0].day + 'T00:00:00Z');
  const lead = (first.getUTCDay() + 6) % 7; // Monday first
  const cells: ({ day: string; amount: number } | null)[] = [...Array(lead).fill(null), ...days];
  const shown = days.find(d => d.day === hover);
  return <div>
    <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-medium text-slate-400">{[5, 6, 7, 8, 9, 10, 11].map(d => <span key={d}>{new Intl.DateTimeFormat(locale(), { weekday: 'narrow', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 1, d)))}</span>)}</div>
    <div className="mt-1 grid grid-cols-7 gap-1">
      {cells.map((cell, i) => cell ? <button type="button" key={cell.day} onMouseEnter={() => setHover(cell.day)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(cell.day)} onBlur={() => setHover(null)}
        aria-label={`${Number(cell.day.slice(8))} : ${cell.amount ? t('{0} encaissés', [fcfa(cell.amount)]) : t('aucun encaissement')}`}
        className={`relative flex h-9 flex-col items-center justify-center rounded-lg text-xs transition ${cell.day === today ? 'bg-emerald-800 font-bold text-white' : cell.day > today ? 'text-slate-300' : 'text-slate-700 hover:bg-slate-100'}`}>
        {Number(cell.day.slice(8))}
        {cell.amount > 0 && <span className="absolute bottom-1 h-1.5 w-1.5 rounded-full" style={{ background: cell.day === today ? '#a7f3d0' : SERIES.green }} />}
      </button> : <span key={`e${i}`} />)}
    </div>
    <p className="mt-2 h-4 text-center text-xs text-slate-500" aria-live="polite">{shown ? `${new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(shown.day + 'T00:00:00Z'))} : ${shown.amount ? fcfa(shown.amount) : t('aucun encaissement')}` : t('Point vert : jour avec encaissements')}</p>
  </div>;
}
