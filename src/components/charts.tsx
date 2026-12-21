// Two small charts, hand-drawn (no chart library: phones on 3G pay for every kB).
// One series each, so no legend; values live in the tooltip and the table next to each chart.
import { useState, type PointerEvent } from 'react'
import { cn } from '@/lib/utils'

export interface Bar { key: string | number; label: string; value: number; detail?: string; current?: boolean }

const tip = 'pointer-events-none absolute z-10 -translate-x-1/2 rounded-md bg-foreground px-2 py-1 text-xs whitespace-nowrap text-background shadow-sm'

/** Columns from one baseline, optional dashed target. Tap or hover a column for its value. */
export function Bars({ data, target, targetLabel, format, height = 120 }: {
  data: Bar[]; target?: number; targetLabel?: string; format: (n: number) => string; height?: number
}) {
  const [active, setActive] = useState<number | null>(null)
  const max = Math.max(target ?? 0, ...data.map((d) => d.value), 1)
  const pct = (n: number) => `${(n / max) * 100}%`
  const a = active == null ? null : data[active]
  return (
    <div className={`flex flex-col gap-1 ${target ? 'pt-4' : ''}`}>
      <div className="relative" style={{ height }} onPointerLeave={() => setActive(null)}>
        {target != null && target > 0 && (
          <div className="pointer-events-none absolute inset-x-0 border-t-[1.5px] border-dashed border-muted-foreground" style={{ bottom: pct(target) }}>
            <span className="absolute right-0 bottom-0.5 bg-card pl-1 text-[0.65rem] text-muted-foreground">{targetLabel} {format(target)}</span>
          </div>
        )}
        <div className="absolute inset-0 flex items-end gap-0.5 border-b border-border">
          {data.map((d, i) => (
            <button
              key={d.key}
              type="button"
              className="flex h-full min-w-0 flex-1 items-end justify-center rounded-none bg-transparent p-0 outline-none focus-visible:bg-muted"
              aria-label={`${d.label}: ${format(d.value)}${d.detail ? `, ${d.detail}` : ''}`}
              onPointerEnter={() => setActive(i)}
              onFocus={() => setActive(i)}
              onClick={() => setActive(i)}
            >
              <span
                className={cn('block w-full max-w-6 rounded-t-[4px] bg-primary transition-opacity duration-150', d.current && 'opacity-60', active != null && active !== i && 'opacity-40')}
                style={{ height: d.value ? `max(2px, ${pct(d.value)})` : 0 }}
              />
            </button>
          ))}
        </div>
        {a && (
          <div className={tip} style={{ left: `${((active! + 0.5) / data.length) * 100}%`, bottom: `calc(${pct(a.value)} + 6px)` }}>
            <b className="font-medium">{format(a.value)}</b> · {a.label}{a.detail ? <><br />{a.detail}</> : null}
          </div>
        )}
      </div>
      <div className="flex gap-0.5 text-[0.65rem] text-muted-foreground" aria-hidden="true">
        {data.map((d, i) => (
          // Thin the labels when there are many columns: first, last, and every few between.
          <span key={d.key} className="min-w-0 flex-1 truncate text-center">
            {data.length <= 8 || i === 0 || i === data.length - 1 || i % Math.ceil(data.length / 6) === 0 ? d.label : ''}
          </span>
        ))}
      </div>
    </div>
  )
}

/** A step line over time (the value holds until the next change). Crosshair + tooltip on hover/drag. */
export function StepLine({ points, format, formatAt, height = 120 }: {
  points: { at: string; value: number }[]; format: (n: number) => string; formatAt: (iso: string) => string; height?: number
}) {
  const [active, setActive] = useState<number | null>(null)
  if (points.length === 0) return null
  const t = points.map((p) => Date.parse(p.at))
  const t0 = t[0]!, span = Math.max(t[t.length - 1]! - t0, 1)
  const hi = Math.max(...points.map((p) => p.value), 1), lo = Math.min(0, ...points.map((p) => p.value))
  const x = (i: number) => (points.length === 1 ? 50 : ((t[i]! - t0) / span) * 100)
  const y = (v: number) => 100 - ((v - lo) / (hi - lo)) * 100
  const d = points.map((p, i) => (i === 0 ? `M0 ${y(p.value)} H${x(0)}` : `H${x(i)} V${y(p.value)}`)).join(' ') + ' H100'
  const a = active == null ? null : points[active]!

  function pick(e: PointerEvent<HTMLDivElement>) {
    const r = e.currentTarget.getBoundingClientRect()
    const at = t0 + ((e.clientX - r.left) / r.width) * span
    let i = 0
    while (i + 1 < t.length && t[i + 1]! <= at) i++
    setActive(i)
  }

  return (
    <div className="flex flex-col gap-1">
      <div
        className="relative touch-pan-y"
        style={{ height }}
        onPointerMove={pick}
        onPointerDown={pick}
        onPointerLeave={() => setActive(null)}
        role="img"
        aria-label={`${formatAt(points[0]!.at)} ${format(points[0]!.value)} → ${formatAt(points[points.length - 1]!.at)} ${format(points[points.length - 1]!.value)}`}
      >
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible">
          <line x1="0" x2="100" y1={y(0)} y2={y(0)} className="stroke-border" strokeWidth="1" vectorEffect="non-scaling-stroke" />
          <path d={d} fill="none" className="stroke-primary" strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          {a && <line x1={x(active!)} x2={x(active!)} y1="0" y2="100" className="stroke-muted-foreground" strokeWidth="1" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />}
        </svg>
        {a && (
          <>
            <span className="pointer-events-none absolute size-2.5 -translate-x-1/2 translate-y-1/2 rounded-full border-2 border-card bg-primary" style={{ left: `${x(active!)}%`, bottom: `${100 - y(a.value)}%` }} />
            <div className={tip} style={{ left: `clamp(15%, ${x(active!)}%, 85%)`, top: -4 }}>
              <b className="font-medium">{format(a.value)}</b> · {formatAt(a.at)}
            </div>
          </>
        )}
      </div>
      <div className="flex justify-between text-[0.65rem] text-muted-foreground" aria-hidden="true">
        <span>{formatAt(points[0]!.at)}</span>
        <span>{formatAt(points[points.length - 1]!.at)}</span>
      </div>
    </div>
  )
}
