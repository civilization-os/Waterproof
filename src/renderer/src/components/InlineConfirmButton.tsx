import React, { useEffect, useState } from 'react'
import { Trash2 } from 'lucide-react'

interface InlineConfirmButtonProps {
  label?: string
  confirmLabel?: string
  title?: string
  icon?: React.ReactNode
  variant?: 'danger' | 'warning' | 'muted'
  disabled?: boolean
  compact?: boolean
  className?: string
  onConfirm: () => Promise<void> | void
}

/**
 * 轻拟物原地二次确认控件：点击后原地展开确认/取消按钮，4 秒未操作自动复位。
 */
export const InlineConfirmButton: React.FC<InlineConfirmButtonProps> = ({
  label,
  confirmLabel = '确认执行',
  title,
  icon,
  variant = 'danger',
  disabled = false,
  compact = false,
  className = '',
  onConfirm
}) => {
  const [confirming, setConfirming] = useState(false)
  const [pending, setPending] = useState(false)

  useEffect(() => {
    if (!confirming) return
    const timer = setTimeout(() => setConfirming(false), 4500)
    return () => clearTimeout(timer)
  }, [confirming])

  if (confirming) {
    const confirmTone =
      variant === 'warning'
        ? 'bg-amber-600 hover:bg-amber-500 text-white'
        : 'bg-rose-600 hover:bg-rose-500 text-white'

    return (
      <div className="inline-flex items-center gap-1 rounded-md border border-[var(--wp-border-strong)] bg-[var(--wp-elevated)] p-0.5 shadow-2xs">
        <button
          type="button"
          disabled={pending}
          onClick={async (e) => {
            e.stopPropagation()
            setPending(true)
            try {
              await onConfirm()
            } finally {
              setPending(false)
              setConfirming(false)
            }
          }}
          className={`flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium transition disabled:opacity-50 ${confirmTone}`}
        >
          {pending ? '处理中...' : confirmLabel}
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={(e) => {
            e.stopPropagation()
            setConfirming(false)
          }}
          className="rounded px-1.5 py-0.5 text-[11px] text-[var(--wp-text-muted)] transition hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
        >
          取消
        </button>
      </div>
    )
  }

  const idleTone =
    variant === 'danger'
      ? 'border-rose-500/30 text-rose-500 hover:border-rose-500/50 hover:bg-rose-500/10'
      : variant === 'warning'
        ? 'border-[var(--wp-border-strong)] text-[var(--wp-text-secondary)] hover:border-amber-500/50 hover:text-amber-500'
        : 'border-[var(--wp-border)] text-[var(--wp-text-muted)] hover:border-rose-500/40 hover:text-rose-500'

  return (
    <button
      type="button"
      disabled={disabled}
      title={title ?? label}
      aria-label={title ?? label ?? confirmLabel}
      onClick={(e) => {
        e.stopPropagation()
        setConfirming(true)
      }}
      className={`inline-flex items-center gap-1 rounded-md border transition disabled:opacity-40 ${
        compact ? 'px-1.5 py-1 text-[11px]' : 'px-2.5 py-1 text-[11.5px]'
      } ${idleTone} ${className}`}
    >
      {icon ?? <Trash2 className="h-3 w-3" />}
      {label && <span>{label}</span>}
    </button>
  )
}
