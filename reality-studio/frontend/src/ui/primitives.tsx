import type { ButtonHTMLAttributes, ReactNode } from 'react'

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(' ')
}

export function IconButton({ active, tone, className, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean; tone?: 'danger' | 'gold' }) {
  return (
    <button
      {...rest}
      className={cx(
        'inline-flex h-8 min-w-8 items-center justify-center gap-1.5 rounded-lg px-2 text-[12.5px] font-medium transition-all duration-200',
        'text-ink-300 hover:bg-white/[0.06] hover:text-ink-100 active:scale-[0.97] disabled:pointer-events-none disabled:opacity-35',
        active && 'bg-white/[0.08] text-ink-100',
        tone === 'danger' && 'text-alert hover:text-alert',
        tone === 'gold' && 'text-aurum hover:text-aurum',
        className,
      )}
    >
      {children}
    </button>
  )
}

export function Dot({ on, color = 'signal', pulse }: { on: boolean; color?: 'signal' | 'aurum' | 'alert' | 'violet'; pulse?: boolean }) {
  const c = { signal: 'bg-signal', aurum: 'bg-aurum', alert: 'bg-alert', violet: 'bg-violet-glow' }[color]
  return (
    <span className="relative inline-flex h-1.5 w-1.5">
      {on && pulse && <span className={cx('absolute inset-0 animate-ping rounded-full opacity-60', c)} />}
      <span className={cx('relative h-1.5 w-1.5 rounded-full transition-colors duration-300', on ? c : 'bg-ink-600')} />
    </span>
  )
}

export function Toggle({ on, onChange, label, hint }: { on: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label className="flex cursor-pointer items-start justify-between gap-4 py-1.5">
      <span className="min-w-0">
        <span className="block text-[13px] text-ink-200">{label}</span>
        {hint && <span className="block text-[11.5px] leading-snug text-ink-400">{hint}</span>}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        onClick={() => onChange(!on)}
        className={cx('relative mt-0.5 h-[18px] w-8 shrink-0 rounded-full transition-colors duration-200', on ? 'bg-aurum/80' : 'bg-ink-600')}
      >
        <span className={cx('absolute top-[2px] h-[14px] w-[14px] rounded-full bg-white shadow transition-all duration-200', on ? 'left-[16px]' : 'left-[2px]')} />
      </button>
    </label>
  )
}

export function Segmented<T extends string>({ value, options, onChange, size = 'md' }: { value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void; size?: 'sm' | 'md' }) {
  return (
    <div className="inline-flex rounded-lg bg-black/30 p-0.5 ring-1 ring-white/5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          className={cx(
            'rounded-md font-medium transition-all duration-200',
            size === 'sm' ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-1 text-[12px]',
            value === o.value ? 'bg-white/10 text-ink-100 shadow-sm' : 'text-ink-400 hover:text-ink-200',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function Panel({ title, right, children, className }: { title?: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx('glass-panel flex min-h-0 flex-col rounded-2xl', className)}>
      {(title || right) && (
        <header className="flex items-center justify-between px-4 pt-3.5 pb-2">
          <h2 className="label">{title}</h2>
          <div className="flex items-center gap-1">{right}</div>
        </header>
      )}
      {children}
    </section>
  )
}

export function Select<T extends string>({ value, onChange, options, className }: { value: T; onChange: (v: T) => void; options: { value: T; label: string }[]; className?: string }) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value as T)}
      className={cx('rounded-lg border border-white/8 bg-ink-850 px-2.5 py-1.5 text-[12.5px] text-ink-100 outline-none focus:border-aurum/50', className)}
    >
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  )
}
