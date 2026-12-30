import React, { useEffect, useId, useRef, useState } from 'react'
import { Check, Copy, Fingerprint, Shield, X } from 'lucide-react'
import type { UserIdentity } from '@core/types'

interface IdentityModalProps {
  open: boolean
  identity: UserIdentity
  onClose: () => void
  onSave: (patch: { displayName?: string; avatarColor?: string }) => Promise<void>
}

const AVATAR_COLORS = [
  '#7C8CFF',
  '#34D399',
  '#F59E0B',
  '#38BDF8',
  '#EC4899',
  '#A78BFA',
  '#FB7185',
  '#2DD4BF'
]

export const IdentityModal: React.FC<IdentityModalProps> = ({
  open,
  identity,
  onClose,
  onSave
}) => {
  const titleId = useId()
  const dialogRef = useRef<HTMLDialogElement | null>(null)
  const nameRef = useRef<HTMLInputElement | null>(null)
  const [displayName, setDisplayName] = useState(identity.displayName)
  const [avatarColor, setAvatarColor] = useState(identity.avatarColor)
  const [copiedId, setCopiedId] = useState(false)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open) {
      setDisplayName(identity.displayName)
      setAvatarColor(identity.avatarColor)
      setCopiedId(false)
      if (!dialog.open) {
        dialog.showModal()
      }
      setTimeout(() => nameRef.current?.focus(), 20)
    } else if (dialog.open) {
      dialog.close()
    }
  }, [open, identity])

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return
    let pressedOutside = false
    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect()
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom
    }
    const onDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e)
    }
    const onUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) dialog.close()
    }
    dialog.addEventListener('pointerdown', onDown)
    dialog.addEventListener('pointerup', onUp)
    return () => {
      dialog.removeEventListener('pointerdown', onDown)
      dialog.removeEventListener('pointerup', onUp)
    }
  }, [])

  const handleCopyId = async () => {
    await navigator.clipboard.writeText(identity.id)
    setCopiedId(true)
    setTimeout(() => setCopiedId(false), 1800)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!displayName.trim()) return
    setSaving(true)
    try {
      await onSave({ displayName: displayName.trim(), avatarColor })
      dialogRef.current?.close()
    } finally {
      setSaving(false)
    }
  }

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: 'any' } as Record<string, string>)}
      aria-labelledby={titleId}
      onClose={() => {
        if (dialogRef.current) dialogRef.current.returnValue = ''
        onClose()
      }}
    >
      <div className="w-[440px] max-w-[92vw] overflow-hidden rounded-2xl border border-[var(--wp-border-strong)] bg-[var(--wp-elevated)] text-[var(--wp-text)] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[var(--wp-border)] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <span
              className="flex h-8 w-8 items-center justify-center rounded-full text-[13px] font-semibold text-white"
              style={{ backgroundColor: avatarColor }}
            >
              {(displayName.trim() || 'W')[0].toUpperCase()}
            </span>
            <div>
              <h1 id={titleId} className="text-[14px] font-semibold text-[var(--wp-text-strong)]">
                本机设备身份
              </h1>
              <p className="text-[11px] text-[var(--wp-text-muted)]">
                基于 Ed25519 非对称密钥，局域网协同免注册且防伪造
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            aria-label="关闭窗口"
            className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--wp-text-muted)] transition hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          <div>
            <label className="mb-1.5 block text-[12px] font-medium text-[var(--wp-text-secondary)]">
              协作显示昵称
            </label>
            <input
              ref={nameRef}
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              maxLength={48}
              className="w-full rounded-lg border border-[var(--wp-border-strong)] bg-[var(--wp-input)] px-3 py-2 text-[13px] text-[var(--wp-text-strong)] outline-none focus:border-[var(--wp-accent)]"
            />
          </div>

          <div>
            <span className="mb-1.5 block text-[12px] font-medium text-[var(--wp-text-secondary)]">
              头像色
            </span>
            <div className="flex items-center gap-2">
              {AVATAR_COLORS.map((swatch) => (
                <button
                  key={swatch}
                  type="button"
                  onClick={() => setAvatarColor(swatch)}
                  aria-label={`选择头像色 ${swatch}`}
                  className={`h-6 w-6 rounded-full transition ${
                    avatarColor === swatch
                      ? 'scale-110 ring-2 ring-[var(--wp-text-strong)] ring-offset-2 ring-offset-[var(--wp-elevated)]'
                      : 'opacity-80 hover:opacity-100'
                  }`}
                  style={{ backgroundColor: swatch }}
                />
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-[var(--wp-border)] bg-[var(--wp-sub)] p-3">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--wp-text-secondary)]">
                <Fingerprint className="h-3.5 w-3.5 text-[var(--wp-accent)]" />
                <span>设备成员指纹 (Member ID)</span>
              </span>
              <button
                type="button"
                onClick={handleCopyId}
                className="flex items-center gap-1 rounded px-2 py-0.5 text-[11px] text-[var(--wp-text-muted)] transition hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
              >
                {copiedId ? (
                  <>
                    <Check className="h-3 w-3 text-[var(--wp-emerald)]" />
                    <span className="text-[var(--wp-emerald)]">已复制</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" />
                    <span>复制</span>
                  </>
                )}
              </button>
            </div>
            <div className="mt-1.5 font-mono text-[12px] text-[var(--wp-text-strong)]">
              {identity.id}
            </div>
            <div className="mt-2 flex items-center gap-1.5 text-[10.5px] text-[var(--wp-text-muted)]">
              <Shield className="h-3 w-3 shrink-0 text-[var(--wp-emerald)]" />
              <span>私钥仅保存在本地主进程，不向渲染层或远端暴露</span>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-[var(--wp-border)] pt-3">
            <button
              type="button"
              onClick={() => dialogRef.current?.close()}
              className="rounded-lg border border-[var(--wp-border)] px-3.5 py-1.5 text-[12px] text-[var(--wp-text-secondary)] transition hover:bg-[var(--wp-hover)]"
            >
              关闭
            </button>
            <button
              type="submit"
              disabled={saving || !displayName.trim()}
              className="rounded-lg bg-[var(--wp-accent)] px-4 py-1.5 text-[12px] font-medium text-[var(--wp-accent-ink)] transition hover:opacity-90 disabled:opacity-50"
            >
              {saving ? '保存中...' : '保存身份'}
            </button>
          </div>
        </form>
      </div>
    </dialog>
  )
}
