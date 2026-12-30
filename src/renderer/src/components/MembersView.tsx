import React, { useEffect, useState } from 'react'
import {
  Check,
  Clock,
  Copy,
  Crown,
  Globe,
  KeyRound,
  Lock,
  LogOut,
  Radio,
  RefreshCw,
  Shield,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserMinus,
  Users,
  X
} from 'lucide-react'
import type {
  CollabHostStatus,
  JoinPolicy,
  ProjectMember,
  UpdateWorkspaceMetaInput,
  WorkspaceRole,
  WorkspaceSummary
} from '@core/types'

interface MembersViewProps {
  workspace: WorkspaceSummary
  myMemberId: string
  hostStatus: CollabHostStatus | null
  onUpdateWorkspace: (patch: UpdateWorkspaceMetaInput) => Promise<void>
  onDeleteWorkspace: () => Promise<void>
  onLeaveWorkspace: () => Promise<void>
  onSyncWorkspace: () => Promise<{ synced: boolean; revision: number; error?: string }>
  onWorkspacesUpdated: () => Promise<void>
}

const JOIN_POLICY_OPTIONS: Array<{ value: JoinPolicy; label: string; desc: string }> = [
  {
    value: 'approval_required',
    label: '需管理员审批',
    desc: '局域网可搜，申请后由 Owner / Admin 批准加入'
  },
  {
    value: 'invite_code',
    label: '邀请码直入',
    desc: '输入邀请码直接入组，适合跨子网 / VPN 团队'
  },
  {
    value: 'open',
    label: '公开直入',
    desc: '同网络成员搜索后可直接加入维护'
  },
  {
    value: 'private',
    label: '隐藏私密',
    desc: '不广播发现，仅限持地址与邀请码加入'
  }
]

const RBAC_MATRIX: Array<{
  capability: string
  owner: boolean
  admin: boolean
  member: boolean
  viewer: boolean
}> = [
  { capability: '浏览文档、星图、RAG 检索与本地 MCP 接入', owner: true, admin: true, member: true, viewer: true },
  { capability: '提交「效果不佳 / RAG 质量反馈」请求', owner: true, admin: true, member: true, viewer: true },
  { capability: '提交「文档新增 / 修订 / 删除」变更请求 (PR)', owner: true, admin: true, member: true, viewer: false },
  { capability: '免审直接写入、合并变更请求、处理质量反馈', owner: true, admin: true, member: false, viewer: false },
  { capability: '审批入组申请、移除普通成员', owner: true, admin: true, member: false, viewer: false },
  { capability: '指派 / 撤销 Admin 管理员角色、修改网络策略', owner: true, admin: false, member: false, viewer: false }
]

export const MembersView: React.FC<MembersViewProps> = ({
  workspace,
  myMemberId,
  hostStatus,
  onUpdateWorkspace,
  onDeleteWorkspace,
  onLeaveWorkspace,
  onSyncWorkspace,
  onWorkspacesUpdated
}) => {
  const [members, setMembers] = useState<ProjectMember[]>([])
  const [copiedInvite, setCopiedInvite] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)

  const refreshMembers = async () => {
    const list = await window.waterproof.workspace.getMembers(workspace.id)
    setMembers(list)
  }

  useEffect(() => {
    refreshMembers()
    setConfirmDelete(false)
    setConfirmRemoveId(null)
    setNotice(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspace.id, workspace.memberCount, workspace.pendingMemberCount, workspace.updatedAt])

  useEffect(() => {
    if (!confirmDelete) return
    const t = setTimeout(() => setConfirmDelete(false), 5000)
    return () => clearTimeout(t)
  }, [confirmDelete])

  useEffect(() => {
    if (!confirmRemoveId) return
    const t = setTimeout(() => setConfirmRemoveId(null), 4500)
    return () => clearTimeout(t)
  }, [confirmRemoveId])

  const effectiveHostUrl = workspace.isSelfHosted
    ? hostStatus?.hostUrl || workspace.hostEndpoint || ''
    : workspace.hostEndpoint || ''

  const shareLink = effectiveHostUrl
    ? `${effectiveHostUrl.replace(/^http/, 'wp')}/${workspace.id}${workspace.inviteCode ? `?code=${workspace.inviteCode}` : ''}`
    : workspace.inviteCode ?? ''

  const handleCopyShare = async () => {
    if (!shareLink) return
    await navigator.clipboard.writeText(shareLink)
    setCopiedInvite(true)
    setTimeout(() => setCopiedInvite(false), 1800)
  }

  const handleUpdate = async (patch: UpdateWorkspaceMetaInput) => {
    setBusy(true)
    setNotice(null)
    try {
      await onUpdateWorkspace(patch)
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusy(false)
    }
  }

  const handleApprove = async (memberId: string, role: WorkspaceRole = 'member') => {
    setBusy(true)
    setNotice(null)
    try {
      const res = await window.waterproof.collab.approveMember(workspace.id, memberId, role)
      setMembers(res.members)
      await onWorkspacesUpdated()
      setNotice({ kind: 'ok', text: `已批准加入项目组（初始角色：${role}）` })
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusy(false)
    }
  }

  const handleReject = async (memberId: string) => {
    setBusy(true)
    setNotice(null)
    try {
      const res = await window.waterproof.collab.rejectMember(workspace.id, memberId)
      setMembers(res.members)
      await onWorkspacesUpdated()
      setNotice({ kind: 'ok', text: '已拒绝该入组申请' })
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusy(false)
    }
  }

  const handleRoleChange = async (memberId: string, nextRole: WorkspaceRole) => {
    setBusy(true)
    setNotice(null)
    try {
      const res = await window.waterproof.collab.setMemberRole(workspace.id, memberId, nextRole)
      setMembers(res.members)
      await onWorkspacesUpdated()
      setNotice({ kind: 'ok', text: `成员角色已更新为 ${nextRole}` })
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusy(false)
    }
  }

  const handleRemove = async (memberId: string) => {
    setBusy(true)
    setNotice(null)
    try {
      const res = await window.waterproof.collab.removeMember(workspace.id, memberId)
      setMembers(res.members)
      setConfirmRemoveId(null)
      await onWorkspacesUpdated()
      setNotice({ kind: 'ok', text: '已移出该项目组' })
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setBusy(false)
    }
  }

  const handleManualSync = async () => {
    setSyncing(true)
    setNotice(null)
    try {
      const res = await onSyncWorkspace()
      setNotice(
        res.synced
          ? { kind: 'ok', text: `已同步至最新修订 r${res.revision}` }
          : { kind: 'err', text: res.error || '同步失败，当前处于离线只读镜像模式' }
      )
      await refreshMembers()
    } finally {
      setSyncing(false)
    }
  }

  const activeMembers = members.filter((m) => m.status === 'active')
  const pendingMembers = members.filter((m) => m.status === 'pending')
  const isOwner = workspace.myRole === 'owner'
  const isAdminOrOwner = workspace.myRole === 'owner' || workspace.myRole === 'admin'

  const canChangeTargetRole = (target: ProjectMember) => {
    if (target.role === 'owner' || target.memberId === myMemberId) return false
    if (isOwner) return true
    if (workspace.myRole === 'admin' && target.role !== 'admin') return true
    return false
  }

  const canRemoveTarget = (target: ProjectMember) => {
    if (target.role === 'owner' || target.memberId === myMemberId) return false
    if (isOwner) return true
    if (workspace.myRole === 'admin' && (target.role === 'member' || target.role === 'viewer')) {
      return true
    }
    return false
  }

  return (
    <div className="flex h-full flex-col overflow-y-auto bg-[var(--wp-canvas)] px-7 py-6">
      <div className="mx-auto w-full max-w-4xl space-y-6">
        {/* 头部概要 */}
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--wp-border)] pb-5">
          <div className="flex items-center gap-2.5">
            <span
              className="flex h-8 w-8 items-center justify-center rounded-xl text-white shadow-xs"
              style={{ backgroundColor: workspace.color }}
            >
              <Users className="h-4 w-4" />
            </span>
            <div>
              <h1 className="text-[17px] font-semibold tracking-tight text-[var(--wp-text-strong)]">
                {workspace.name} · 成员与权限
              </h1>
              <p className="text-[12px] text-[var(--wp-text-muted)]">{workspace.description}</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {!workspace.isSelfHosted && (
              <button
                type="button"
                onClick={handleManualSync}
                disabled={syncing}
                className="flex items-center gap-1.5 rounded-full border border-[var(--wp-border-strong)] bg-[var(--wp-sub)] px-2.5 py-1 text-[11px] text-[var(--wp-text-secondary)] transition hover:text-[var(--wp-text-strong)]"
              >
                <RefreshCw className={`h-3 w-3 ${syncing ? 'animate-spin' : ''}`} />
                <span>{syncing ? '同步中...' : '立即同步'}</span>
              </button>
            )}
            <span
              className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${
                workspace.connectionState === 'offline'
                  ? 'border-[var(--wp-border-strong)] bg-[var(--wp-sub)] text-[var(--wp-text-muted)]'
                  : 'border-[var(--wp-emerald)]/30 bg-[var(--wp-emerald-soft)] text-[var(--wp-emerald-text)]'
              }`}
            >
              <Radio className="h-3 w-3" />
              <span>
                {workspace.isSelfHosted
                  ? '本机桌面端主机托管'
                  : workspace.connectionState === 'offline'
                    ? '离线只读镜像'
                    : '已连接主机 · 实时同步'}
              </span>
            </span>
            <span className="rounded-full border border-[var(--wp-border)] bg-[var(--wp-sub)] px-2.5 py-1 font-mono text-[11px] text-[var(--wp-text-muted)] tabular-nums">
              Revision r{workspace.revision}
            </span>
          </div>
        </div>

        {notice && (
          <div
            className={`rounded-lg border px-3.5 py-2 text-[12px] ${
              notice.kind === 'ok'
                ? 'border-[var(--wp-emerald)]/35 bg-[var(--wp-emerald-soft)] text-[var(--wp-emerald-text)]'
                : 'border-rose-500/35 bg-rose-500/10 text-rose-400'
            }`}
          >
            {notice.text}
          </div>
        )}

        {/* 待审批入组申请队列（Owner / Admin 专属） */}
        {isAdminOrOwner && pendingMembers.length > 0 && (
          <section className="rounded-xl border border-amber-500/35 bg-amber-500/5 p-4">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-[13px] font-semibold text-amber-400">
                <Clock className="h-3.5 w-3.5" />
                <span>待审批入组申请 ({pendingMembers.length})</span>
              </h2>
              <span className="text-[11px] text-[var(--wp-text-muted)]">
                批准后对方将自动拉取项目镜像并建立实时 SSE 同步
              </span>
            </div>

            <div className="divide-y divide-[var(--wp-border)] rounded-lg border border-[var(--wp-border)] bg-[var(--wp-canvas)]">
              {pendingMembers.map((m) => (
                <div
                  key={m.memberId}
                  className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-3"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[12px] font-semibold text-white"
                      style={{ backgroundColor: m.avatarColor }}
                    >
                      {(m.displayName || 'U')[0].toUpperCase()}
                    </span>
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium text-[var(--wp-text-strong)]">
                        {m.displayName}
                      </div>
                      <div className="font-mono text-[10.5px] text-[var(--wp-text-faint)]">
                        {m.memberId}
                        {m.joinMessage ? ` · 备注：${m.joinMessage}` : ''}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleApprove(m.memberId, 'member')}
                      className="flex items-center gap-1 rounded-md bg-[var(--wp-emerald)] px-2.5 py-1 text-[11.5px] font-medium text-[#062016] transition hover:opacity-90 disabled:opacity-50"
                    >
                      <Check className="h-3 w-3" />
                      <span>批准为成员</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleApprove(m.memberId, 'viewer')}
                      className="rounded-md border border-[var(--wp-border-strong)] bg-[var(--wp-elevated)] px-2.5 py-1 text-[11.5px] text-[var(--wp-text-secondary)] transition hover:text-[var(--wp-text-strong)] disabled:opacity-50"
                    >
                      批准为只读
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleReject(m.memberId)}
                      className="flex items-center gap-1 rounded-md border border-rose-500/35 px-2.5 py-1 text-[11.5px] text-rose-400 transition hover:bg-rose-500/10 disabled:opacity-50"
                    >
                      <X className="h-3 w-3" />
                      <span>拒绝</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* 邀请与网络准入卡片（本机托管时可编辑，远端成员仅看主机地址） */}
        {workspace.isSelfHosted ? (
          <section className="space-y-4 rounded-xl border border-[var(--wp-border)] bg-[var(--wp-sub)] p-4">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-[13px] font-semibold text-[var(--wp-text-strong)]">
                <Globe className="h-3.5 w-3.5 text-[var(--wp-accent)]" />
                <span>局域网发现与跨网段邀请</span>
              </h2>
              <span className="rounded bg-[var(--wp-emerald-soft)] px-2 py-0.5 text-[10.5px] text-[var(--wp-emerald-text)]">
                {hostStatus?.running
                  ? `协同主机在线 · ${hostStatus.connectedPeers} 位实时同步成员`
                  : '等待主机启动'}
              </span>
            </div>

            <div className="grid gap-3 md:grid-cols-2">
              <div className="rounded-lg border border-[var(--wp-border)] bg-[var(--wp-canvas)] p-3">
                <div className="flex items-center justify-between text-[11.5px] text-[var(--wp-text-muted)]">
                  <span className="flex items-center gap-1.5">
                    <KeyRound className="h-3.5 w-3.5 text-[var(--wp-accent)]" />
                    <span>项目组邀请链接 / 邀请码</span>
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleUpdate({ regenerateInviteCode: true })}
                      title="重置邀请码"
                      className="rounded p-1 text-[var(--wp-text-muted)] transition hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
                    >
                      <RefreshCw className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={handleCopyShare}
                      className="flex items-center gap-1 rounded bg-[var(--wp-hover)] px-2 py-0.5 text-[11px] text-[var(--wp-text-secondary)] transition hover:text-[var(--wp-text-strong)]"
                    >
                      {copiedInvite ? (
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
                </div>
                <div className="mt-2 truncate rounded bg-[var(--wp-input)] px-2.5 py-1.5 font-mono text-[11.5px] text-[var(--wp-text-strong)]">
                  {shareLink}
                </div>
                <div className="mt-1.5 flex items-center justify-between text-[10.5px] text-[var(--wp-text-faint)]">
                  <span>邀请码：{workspace.inviteCode}</span>
                  <span>主机地址：{effectiveHostUrl}</span>
                </div>
              </div>

              <div className="space-y-2.5 rounded-lg border border-[var(--wp-border)] bg-[var(--wp-canvas)] p-3">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-[12px] font-medium text-[var(--wp-text-strong)]">
                      局域网可搜索发现
                    </div>
                    <div className="text-[10.5px] text-[var(--wp-text-muted)]">
                      允许同局域网设备通过 UDP 广播搜到该项目组
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    disabled={busy || workspace.joinPolicy === 'private'}
                    checked={workspace.discoverable}
                    onChange={(e) => handleUpdate({ discoverable: e.target.checked })}
                    className="h-4 w-4 accent-[var(--wp-accent)]"
                  />
                </div>

                <div className="grid grid-cols-2 gap-1.5 pt-1">
                  {JOIN_POLICY_OPTIONS.map((opt) => {
                    const active = workspace.joinPolicy === opt.value
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          handleUpdate({
                            joinPolicy: opt.value,
                            discoverable: opt.value === 'private' ? false : workspace.discoverable
                          })
                        }
                        title={opt.desc}
                        className={`rounded-md border px-2 py-1 text-left text-[11px] transition ${
                          active
                            ? 'border-[var(--wp-accent)] bg-[var(--wp-accent-soft)] font-medium text-[var(--wp-accent-text)]'
                            : 'border-[var(--wp-border)] text-[var(--wp-text-muted)] hover:border-[var(--wp-border-strong)] hover:text-[var(--wp-text)]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>
          </section>
        ) : (
          <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--wp-border)] bg-[var(--wp-sub)] px-4 py-3 text-[12px]">
            <div>
              <span className="text-[var(--wp-text-muted)]">远端主机地址：</span>
              <span className="font-mono text-[var(--wp-text-strong)]">{effectiveHostUrl}</span>
            </div>
            <span className="text-[11px] text-[var(--wp-text-muted)]">
              我的角色：<strong className="uppercase text-[var(--wp-accent-text)]">{workspace.myRole}</strong>
            </span>
          </section>
        )}

        {/* 成员列表（支持角色指派与移除） */}
        <section className="rounded-xl border border-[var(--wp-border)] bg-[var(--wp-sub)] p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-[13px] font-semibold text-[var(--wp-text-strong)]">
              <UserCheck className="h-3.5 w-3.5 text-[var(--wp-emerald)]" />
              <span>当前成员 ({activeMembers.length})</span>
            </h2>
            <span className="text-[11px] text-[var(--wp-text-muted)]">
              {isOwner
                ? '作为 Owner，你可以直接指派 Admin 管理员或调整成员权限'
                : workspace.myRole === 'admin'
                  ? '作为 Admin，你可以审批入组并管理普通成员'
                  : '联系 Owner / Admin 可调整你的角色权限'}
            </span>
          </div>

          <div className="divide-y divide-[var(--wp-border)] rounded-lg border border-[var(--wp-border)] bg-[var(--wp-canvas)]">
            {activeMembers.map((m) => {
              const editableRole = canChangeTargetRole(m)
              const removable = canRemoveTarget(m)
              const isConfirmingRemove = confirmRemoveId === m.memberId

              return (
                <div
                  key={m.memberId}
                  className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[12px] font-semibold text-white"
                      style={{ backgroundColor: m.avatarColor }}
                    >
                      {(m.displayName || 'U')[0].toUpperCase()}
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-[13px] font-medium text-[var(--wp-text-strong)]">
                          {m.displayName}
                        </span>
                        {m.memberId === myMemberId && (
                          <span className="rounded bg-[var(--wp-hover)] px-1.5 py-0.2 text-[10px] text-[var(--wp-text-muted)]">
                            我
                          </span>
                        )}
                        {m.role === 'owner' && <Crown className="h-3.5 w-3.5 text-amber-400" />}
                      </div>
                      <div className="font-mono text-[10.5px] text-[var(--wp-text-faint)]">
                        {m.memberId}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    {editableRole ? (
                      <select
                        value={m.role}
                        disabled={busy}
                        onChange={(e) => handleRoleChange(m.memberId, e.target.value as WorkspaceRole)}
                        aria-label={`调整 ${m.displayName} 的角色`}
                        className="rounded-md border border-[var(--wp-border-strong)] bg-[var(--wp-input)] px-2 py-1 font-mono text-[11px] uppercase text-[var(--wp-text-strong)] outline-none focus:border-[var(--wp-accent)]"
                      >
                        {isOwner && <option value="admin">ADMIN</option>}
                        <option value="member">MEMBER</option>
                        <option value="viewer">VIEWER</option>
                      </select>
                    ) : (
                      <span className="rounded-md border border-[var(--wp-accent)]/30 bg-[var(--wp-accent-soft)] px-2 py-0.5 font-mono text-[11px] uppercase text-[var(--wp-accent-text)]">
                        {m.role}
                      </span>
                    )}

                    {removable &&
                      (isConfirmingRemove ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleRemove(m.memberId)}
                            className="rounded bg-rose-600 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-rose-500"
                          >
                            确认移出
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmRemoveId(null)}
                            className="rounded border border-[var(--wp-border)] px-1.5 py-0.5 text-[11px] text-[var(--wp-text-muted)]"
                          >
                            取消
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmRemoveId(m.memberId)}
                          title={`移除成员 ${m.displayName}`}
                          aria-label={`移除成员 ${m.displayName}`}
                          className="rounded p-1 text-[var(--wp-text-muted)] transition hover:bg-rose-500/15 hover:text-rose-400"
                        >
                          <UserMinus className="h-3.5 w-3.5" />
                        </button>
                      ))}
                  </div>
                </div>
              )
            })}
          </div>
        </section>

        {/* RBAC 角色权限矩阵 */}
        <section className="rounded-xl border border-[var(--wp-border)] bg-[var(--wp-sub)] p-4">
          <h2 className="mb-3 flex items-center gap-2 text-[13px] font-semibold text-[var(--wp-text-strong)]">
            <ShieldCheck className="h-3.5 w-3.5 text-[var(--wp-accent)]" />
            <span>项目组角色权限矩阵 (RBAC)</span>
          </h2>
          <div className="overflow-x-auto rounded-lg border border-[var(--wp-border)] bg-[var(--wp-canvas)]">
            <table className="w-full text-left text-[12px]">
              <thead className="border-b border-[var(--wp-border)] bg-[var(--wp-sub)] text-[11px] text-[var(--wp-text-muted)]">
                <tr>
                  <th className="px-3.5 py-2 font-medium">能力范围</th>
                  <th className="px-3 py-2 text-center font-medium">Owner</th>
                  <th className="px-3 py-2 text-center font-medium">Admin</th>
                  <th className="px-3 py-2 text-center font-medium">Member</th>
                  <th className="px-3 py-2 text-center font-medium">Viewer</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--wp-border)]">
                {RBAC_MATRIX.map((row) => (
                  <tr key={row.capability}>
                    <td className="px-3.5 py-2 text-[var(--wp-text-secondary)]">
                      {row.capability}
                    </td>
                    {(['owner', 'admin', 'member', 'viewer'] as const).map((role) => (
                      <td key={role} className="px-3 py-2 text-center">
                        {row[role] ? (
                          <Check className="mx-auto h-3.5 w-3.5 text-[var(--wp-emerald)]" />
                        ) : (
                          <Lock className="mx-auto h-3 w-3 text-[var(--wp-text-faint)] opacity-45" />
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* 危险操作区：Owner 解散 / 远端成员退出 */}
        {workspace.isSelfHosted && isOwner ? (
          <section className="flex items-center justify-between rounded-xl border border-rose-500/25 bg-rose-500/5 px-4 py-3.5">
            <div>
              <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-rose-400">
                <Shield className="h-3.5 w-3.5" />
                <span>解散并删除此项目组</span>
              </div>
              <p className="mt-0.5 text-[11px] text-[var(--wp-text-muted)]">
                将删除本机该项目的分片目录、文档、索引与 OpLog，不影响「个人知识库」及其他项目组。
              </p>
            </div>
            {confirmDelete ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onDeleteWorkspace}
                  className="rounded-lg bg-rose-600 px-3 py-1.5 text-[12px] font-medium text-white transition hover:bg-rose-500"
                >
                  确认永久删除
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="rounded-lg border border-[var(--wp-border)] px-3 py-1.5 text-[12px] text-[var(--wp-text-muted)]"
                >
                  取消
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="flex items-center gap-1.5 rounded-lg border border-rose-500/35 px-3 py-1.5 text-[12px] text-rose-400 transition hover:bg-rose-500/15"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>删除项目组</span>
              </button>
            )}
          </section>
        ) : (
          !workspace.isSelfHosted && (
            <section className="flex items-center justify-between rounded-xl border border-rose-500/25 bg-rose-500/5 px-4 py-3.5">
              <div>
                <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-rose-400">
                  <LogOut className="h-3.5 w-3.5" />
                  <span>退出并移除本地镜像</span>
                </div>
                <p className="mt-0.5 text-[11px] text-[var(--wp-text-muted)]">
                  断开与远端主机的同步连接并清理本机缓存分片，不会删除远端主机上的团队数据。
                </p>
              </div>
              {confirmDelete ? (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onLeaveWorkspace}
                    className="rounded-lg bg-rose-600 px-3 py-1.5 text-[12px] font-medium text-white transition hover:bg-rose-500"
                  >
                    确认退出
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="rounded-lg border border-[var(--wp-border)] px-3 py-1.5 text-[12px] text-[var(--wp-text-muted)]"
                  >
                    取消
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="flex items-center gap-1.5 rounded-lg border border-rose-500/35 px-3 py-1.5 text-[12px] text-rose-400 transition hover:bg-rose-500/15"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>退出项目组</span>
                </button>
              )}
            </section>
          )
        )}
      </div>
    </div>
  )
}
