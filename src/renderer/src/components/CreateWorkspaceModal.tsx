import React, { useEffect, useId, useRef, useState } from 'react'
import { Globe, KeyRound, Lock, ShieldCheck, Users, X } from 'lucide-react'
import type { CreateTeamWorkspaceInput, JoinPolicy } from '@core/types'

interface CreateWorkspaceModalProps {
  open: boolean
  onClose: () => void
  onCreate: (input: CreateTeamWorkspaceInput) => Promise<void>
}

const COLOR_SWATCHES = [
  '#7C8CFF',
  '#34D399',
  '#F59E0B',
  '#38BDF8',
  '#EC4899',
  '#A78BFA',
  '#FB7185',
  '#2DD4BF'
]

const JOIN_POLICIES: Array<{
  value: JoinPolicy
  label: string
  desc: string
  icon: React.ReactNode
}> = [
  {
    value: 'approval_required',
    label: '需管理员审批',
    desc: '可被搜索发现，成员提交申请后由 Owner/Admin 批准入组',
    icon: <ShieldCheck className="h-3.5 w-3.5" />
  },
  {
    value: 'invite_code',
    label: '凭邀请码直入',
    desc: '输入本机生成的邀请码即可加入，适合跨子网/VPN 团队',
    icon: <KeyRound className="h-3.5 w-3.5" />
  },
  {
    value: 'open',
    label: '局域网公开直入',
    desc: '同网络成员搜到后可直接加入协同维护',
    icon: <Globe className="h-3.5 w-3.5" />
  },
  {
    value: 'private',
    label: '隐藏私密项目组',
    desc: '不在局域网列表广播，仅限持有邀请码与地址的成员加入',
    icon: <Lock className="h-3.5 w-3.5" />
  }
]

export const CreateWorkspaceModal: React.FC<CreateWorkspaceModalProps> = ({
  open,
  onClose,
  onCreate
}) => {
  const titleId = useId()
  const dialogRef = useRef<HTMLDialogElement | null>(null)
  const nameInputRef = useRef<HTMLInputElement | null>(null)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [color, setColor] = useState(COLOR_SWATCHES[0])
  const [joinPolicy, setJoinPolicy] = useState<JoinPolicy>('approval_required')
  const [discoverable, setDiscoverable] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open) {
      setName('')
      setDescription('')
      setColor(COLOR_SWATCHES[0])
      setJoinPolicy('approval_required')
      setDiscoverable(true)
      setError(null)
      if (!dialog.open) {
        dialog.showModal()
      }
      setTimeout(() => nameInputRef.current?.focus(), 20)
    } else if (dialog.open) {
      dialog.close()
    }
  }, [open])

  // 为不支持 closedby="any" 的环境补充点击遮罩关闭兜底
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim()) {
      setError('请输入项目组名称')
      nameInputRef.current?.focus()
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      await onCreate({
        name: name.trim(),
        description: description.trim(),
        color,
        joinPolicy,
        discoverable: joinPolicy === 'private' ? false : discoverable
      })
      dialogRef.current?.close()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSubmitting(false)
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
      <div className="w-[500px] max-w-[92vw] overflow-hidden rounded-2xl border border-[var(--wp-border-strong)] bg-[var(--wp-elevated)] text-[var(--wp-text)] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[var(--wp-border)] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <span
              className="flex h-7 w-7 items-center justify-center rounded-lg text-white shadow-xs"
              style={{ backgroundColor: color }}
            >
              <Users className="h-3.5 w-3.5" />
            </span>
            <div>
              <h1 id={titleId} className="text-[14px] font-semibold text-[var(--wp-text-strong)]">
                创建协同项目组
              </h1>
              <p className="text-[11px] text-[var(--wp-text-muted)]">
                由当前桌面端作为主机托管，独立分片目录 + OpLog 持久化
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
              项目组名称
            </label>
            <input
              ref={nameInputRef}
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：核心网关架构组 / 产品知识库"
              maxLength={60}
              className="w-full rounded-lg border border-[var(--wp-border-strong)] bg-[var(--wp-input)] px-3 py-2 text-[13px] text-[var(--wp-text-strong)] outline-none transition focus:border-[var(--wp-accent)]"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-[12px] font-medium text-[var(--wp-text-secondary)]">
              简介（可选）
            </label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="说明知识库范围，方便同局域网成员搜索识别"
              maxLength={200}
              className="w-full rounded-lg border border-[var(--wp-border)] bg-[var(--wp-input)] px-3 py-2 text-[12.5px] text-[var(--wp-text-strong)] outline-none transition focus:border-[var(--wp-accent)]"
            />
          </div>

          <div>
            <span className="mb-1.5 block text-[12px] font-medium text-[var(--wp-text-secondary)]">
              空间标识色
            </span>
            <div className="flex items-center gap-2">
              {COLOR_SWATCHES.map((swatch) => (
                <button
                  key={swatch}
                  type="button"
                  onClick={() => setColor(swatch)}
                  aria-label={`选择颜色 ${swatch}`}
                  className={`h-6 w-6 rounded-full transition ${
                    color === swatch
                      ? 'scale-110 ring-2 ring-[var(--wp-text-strong)] ring-offset-2 ring-offset-[var(--wp-elevated)]'
                      : 'opacity-80 hover:opacity-100'
                  }`}
                  style={{ backgroundColor: swatch }}
                />
              ))}
            </div>
          </div>

          <div>
            <span className="mb-1.5 block text-[12px] font-medium text-[var(--wp-text-secondary)]">
              准入策略
            </span>
            <div className="grid grid-cols-2 gap-2">
              {JOIN_POLICIES.map((p) => {
                const selected = joinPolicy === p.value
                return (
                  <button
                    key={p.value}
                    type="button"
                    onClick={() => {
                      setJoinPolicy(p.value)
                      if (p.value === 'private') setDiscoverable(false)
                      else setDiscoverable(true)
                    }}
                    className={`rounded-lg border p-2.5 text-left transition ${
                      selected
                        ? 'border-[var(--wp-accent)] bg-[var(--wp-accent-soft)]'
                        : 'border-[var(--wp-border)] bg-[var(--wp-sub)] hover:border-[var(--wp-border-strong)]'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--wp-text-strong)]">
                      <span className={selected ? 'text-[var(--wp-accent)]' : 'text-[var(--wp-text-muted)]'}>
                        {p.icon}
                      </span>
                      <span>{p.label}</span>
                    </div>
                    <p className="mt-1 text-[10.5px] leading-snug text-[var(--wp-text-muted)]">
                      {p.desc}
                    </p>
                  </button>
                )
              })}
            </div>
          </div>

          {joinPolicy !== 'private' && (
            <label className="flex cursor-pointer items-center justify-between rounded-lg border border-[var(--wp-border)] bg-[var(--wp-sub)] px-3 py-2.5">
              <div>
                <div className="text-[12px] font-medium text-[var(--wp-text-strong)]">
                  允许局域网搜索发现
                </div>
                <div className="text-[11px] text-[var(--wp-text-muted)]">
                  开启后同局域网成员可在发现大厅搜到此项目组；跨网段仍可凭邀请码加入
                </div>
              </div>
              <input
                type="checkbox"
                checked={discoverable}
                onChange={(e) => setDiscoverable(e.target.checked)}
                className="h-4 w-4 accent-[var(--wp-accent)]"
              />
            </label>
          )}

          {error && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-[12px] text-rose-400">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 border-t border-[var(--wp-border)] pt-3">
            <button
              type="button"
              onClick={() => dialogRef.current?.close()}
              className="rounded-lg border border-[var(--wp-border)] px-3.5 py-1.5 text-[12px] text-[var(--wp-text-secondary)] transition hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-[var(--wp-accent)] px-4 py-1.5 text-[12px] font-medium text-[var(--wp-accent-ink)] transition hover:opacity-90 disabled:opacity-50"
            >
              {submitting ? '正在创建...' : '创建并进入项目组'}
            </button>
          </div>
        </form>
      </div>
    </dialog>
  )
}
