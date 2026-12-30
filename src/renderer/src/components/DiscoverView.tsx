import React, { useEffect, useState } from 'react'
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  Compass,
  Globe,
  KeyRound,
  Plus,
  Radio,
  RefreshCw,
  Search,
  UserPlus,
  Users
} from 'lucide-react'
import type {
  CollabHostStatus,
  DiscoveredProjectBeacon,
  JoinPolicy,
  KnowledgeSnapshot,
  WorkspaceListSnapshot,
  WorkspaceSummary
} from '@core/types'

interface DiscoverViewProps {
  workspaces: WorkspaceSummary[]
  hostStatus: CollabHostStatus | null
  onSelectWorkspace: (workspaceId: string) => void
  onJoinedWorkspace: (workspaces: WorkspaceListSnapshot, snapshot?: KnowledgeSnapshot) => void
  onOpenCreateModal: () => void
}

function formatJoinPolicy(policy: JoinPolicy): string {
  switch (policy) {
    case 'approval_required':
      return '需管理员审批'
    case 'invite_code':
      return '邀请码直入'
    case 'open':
      return '公开直入'
    case 'private':
      return '隐藏私密'
  }
}

export const DiscoverView: React.FC<DiscoverViewProps> = ({
  workspaces,
  hostStatus,
  onSelectWorkspace,
  onJoinedWorkspace,
  onOpenCreateModal
}) => {
  const [searchQuery, setSearchQuery] = useState('')
  const [directInput, setDirectInput] = useState('')
  const [probing, setProbing] = useState(false)
  const [probeError, setProbeError] = useState<string | null>(null)
  const [probedBeacons, setProbedBeacons] = useState<DiscoveredProjectBeacon[]>([])
  const [lanBeacons, setLanBeacons] = useState<DiscoveredProjectBeacon[]>([])
  const [scanning, setScanning] = useState(false)

  // 针对某个项目组展开的加入表单状态
  const [joiningKey, setJoiningKey] = useState<string | null>(null)
  const [inviteCodes, setInviteCodes] = useState<Record<string, string>>({})
  const [joinMessages, setJoinMessages] = useState<Record<string, string>>({})
  const [joinFeedback, setJoinFeedback] = useState<
    Record<string, { status: 'joined' | 'pending' | 'rejected'; message: string }>
  >({})

  useEffect(() => {
    window.waterproof.collab.listDiscovered().then(setLanBeacons)
    const unsub = window.waterproof.collab.onDiscoveredChanged(setLanBeacons)
    return () => unsub()
  }, [])

  const handleRefreshScan = async () => {
    setScanning(true)
    try {
      const list = await window.waterproof.collab.refreshDiscovery()
      setLanBeacons(list)
    } finally {
      setTimeout(() => setScanning(false), 350)
    }
  }

  const handleProbe = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!directInput.trim()) return
    setProbing(true)
    setProbeError(null)
    try {
      const res = await window.waterproof.collab.probeEndpoint(directInput.trim())
      if (res.error) {
        setProbeError(res.error)
        setProbedBeacons([])
      } else {
        setProbedBeacons(res.beacons)
        if (res.inviteCode && res.beacons.length > 0) {
          const nextCodes: Record<string, string> = {}
          for (const b of res.beacons) {
            nextCodes[`${b.hostUrl}|${b.workspaceId}`] = res.inviteCode
          }
          setInviteCodes((prev) => ({ ...prev, ...nextCodes }))
        }
        if (res.beacons.length === 0) {
          setProbeError('该主机已连通，但当前没有设为「可发现」的公开项目组。')
        }
      }
    } finally {
      setProbing(false)
    }
  }

  const handleJoinBeacon = async (beacon: DiscoveredProjectBeacon) => {
    const key = `${beacon.hostUrl}|${beacon.workspaceId}`
    setJoiningKey(key)
    try {
      const res = await window.waterproof.collab.joinProject({
        hostUrl: beacon.hostUrl,
        workspaceId: beacon.workspaceId,
        inviteCode: inviteCodes[key],
        message: joinMessages[key]
      })
      setJoinFeedback((prev) => ({
        ...prev,
        [key]: { status: res.result.status, message: res.result.message }
      }))
      if (res.result.status === 'joined') {
        onJoinedWorkspace(res.workspaces, res.snapshot)
      }
    } catch (err) {
      setJoinFeedback((prev) => ({
        ...prev,
        [key]: {
          status: 'rejected',
          message: err instanceof Error ? err.message : String(err)
        }
      }))
    } finally {
      setJoiningKey(null)
    }
  }

  const joinedIds = new Set(workspaces.map((w) => w.id))
  const hostedTeams = workspaces.filter((w) => w.kind === 'team' && w.isSelfHosted)
  const q = searchQuery.trim().toLowerCase()

  const matchesSearch = (name: string, desc: string, host?: string) => {
    if (!q) return true
    return (
      name.toLowerCase().includes(q) ||
      desc.toLowerCase().includes(q) ||
      (host ?? '').toLowerCase().includes(q)
    )
  }

  // 合并直连探测与局域网广播发现的项目组（去重）
  const discoveredMap = new Map<string, DiscoveredProjectBeacon>()
  for (const b of lanBeacons) {
    discoveredMap.set(`${b.hostUrl}|${b.workspaceId}`, b)
  }
  for (const b of probedBeacons) {
    discoveredMap.set(`${b.hostUrl}|${b.workspaceId}`, b)
  }
  const remoteBeacons = Array.from(discoveredMap.values()).filter((b) =>
    matchesSearch(b.name, b.description, b.hostDisplayName)
  )
  const filteredHosted = hostedTeams.filter((w) => matchesSearch(w.name, w.description))

  return (
    <div className="flex h-full flex-col overflow-y-auto bg-[var(--wp-canvas)] px-7 py-6">
      <div className="mx-auto w-full max-w-4xl space-y-6">
        {/* 顶栏 */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--wp-border)] pb-5">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--wp-emerald)]/35 bg-[var(--wp-emerald-soft)] text-[var(--wp-emerald)]">
              <Compass className="h-5 w-5" />
            </span>
            <div>
              <h1 className="text-[17px] font-semibold tracking-tight text-[var(--wp-text-strong)]">
                发现项目组（局域网 & 可联通网络）
              </h1>
              <p className="text-[12px] text-[var(--wp-text-muted)]">
                同局域网通过 UDP 广播自动发现附近在线主机，跨网段 / VPN 凭地址或邀请链接直连加入
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenCreateModal}
            className="flex items-center gap-1.5 rounded-lg bg-[var(--wp-accent)] px-3.5 py-2 text-[12px] font-medium text-[var(--wp-accent-ink)] transition hover:opacity-90"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>创建并托管项目组</span>
          </button>
        </div>

        {/* 本机协同主机运行状态条 */}
        {hostStatus && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--wp-border)] bg-[var(--wp-sub)] px-4 py-2.5 text-[11.5px]">
            <div className="flex flex-wrap items-center gap-3">
              <span className="flex items-center gap-1.5 font-medium text-[var(--wp-text-strong)]">
                <span
                  className="h-2 w-2 rounded-full"
                  style={{
                    backgroundColor: hostStatus.running
                      ? 'var(--wp-emerald)'
                      : 'var(--wp-text-faint)'
                  }}
                />
                <span>{hostStatus.running ? '协同主机运行中' : '协同主机未启动'}</span>
              </span>
              <span className="font-mono text-[var(--wp-text-muted)]">{hostStatus.hostUrl}</span>
              <span className="rounded bg-[var(--wp-hover)] px-2 py-0.5 text-[10.5px] text-[var(--wp-text-muted)]">
                UDP 广播 :{hostStatus.discoveryPort}{' '}
                {hostStatus.lanDiscoveryActive ? '· 已开启' : '· 未启用'}
              </span>
            </div>
            <span className="font-mono text-[11px] text-[var(--wp-text-faint)] tabular-nums">
              托管 {hostStatus.hostedProjectCount} 个项目 · 在线协作成员 {hostStatus.connectedPeers}
            </span>
          </div>
        )}

        {/* 跨网段直连 / 粘贴邀请链接 */}
        <section className="rounded-xl border border-[var(--wp-border)] bg-[var(--wp-sub)] p-4">
          <h2 className="flex items-center gap-2 text-[13px] font-semibold text-[var(--wp-text-strong)]">
            <KeyRound className="h-3.5 w-3.5 text-[var(--wp-accent)]" />
            <span>跨网段直连 / 粘贴邀请链接</span>
          </h2>
          <form onSubmit={handleProbe} className="mt-2.5 flex gap-2">
            <input
              type="text"
              value={directInput}
              onChange={(e) => setDirectInput(e.target.value)}
              placeholder="粘贴 wp://192.168.x.x:3345/proj_xxx?code=XXXX-XXXX 或输入主机 IP:端口"
              className="flex-1 rounded-lg border border-[var(--wp-border-strong)] bg-[var(--wp-input)] px-3 py-2 font-mono text-[12px] text-[var(--wp-text-strong)] outline-none focus:border-[var(--wp-accent)]"
            />
            <button
              type="submit"
              disabled={probing || !directInput.trim()}
              className="flex items-center gap-1.5 rounded-lg border border-[var(--wp-border-strong)] bg-[var(--wp-elevated)] px-4 py-2 text-[12px] font-medium text-[var(--wp-text-strong)] transition hover:border-[var(--wp-accent)] disabled:opacity-50"
            >
              <span>{probing ? '探测中...' : '探测连接'}</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </form>
          {probeError && (
            <div className="mt-2.5 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-[11.5px] text-rose-400">
              {probeError}
            </div>
          )}
        </section>

        {/* 局域网与探测发现的远端项目组 */}
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-[13px] font-semibold text-[var(--wp-text-strong)]">
              <Globe className="h-3.5 w-3.5 text-[var(--wp-accent)]" />
              <span>网络中发现的协同项目组 ({remoteBeacons.length})</span>
            </h2>
            <div className="flex items-center gap-2">
              <div className="relative w-56">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--wp-text-faint)]" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="搜索项目组、描述或房主..."
                  className="w-full rounded-lg border border-[var(--wp-border)] bg-[var(--wp-input)] py-1.5 pl-8 pr-3 text-[12px] text-[var(--wp-text-strong)] outline-none focus:border-[var(--wp-accent)]"
                />
              </div>
              <button
                type="button"
                onClick={handleRefreshScan}
                disabled={scanning}
                className="flex items-center gap-1.5 rounded-lg border border-[var(--wp-border)] bg-[var(--wp-sub)] px-2.5 py-1.5 text-[11.5px] text-[var(--wp-text-secondary)] transition hover:border-[var(--wp-border-strong)] hover:text-[var(--wp-text-strong)]"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${scanning ? 'animate-spin' : ''}`} />
                <span>刷新扫描</span>
              </button>
            </div>
          </div>

          {remoteBeacons.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--wp-border-strong)] bg-[var(--wp-sub)]/60 py-8 text-center">
              <p className="text-[12.5px] font-medium text-[var(--wp-text-secondary)]">
                当前局域网暂未扫描到其他在线项目组
              </p>
              <p className="mt-1 text-[11.5px] text-[var(--wp-text-muted)]">
                同事在同一局域网创建并开启「允许局域网搜索发现」后会自动出现在此，或在上方粘贴跨网段邀请链接探测。
              </p>
            </div>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {remoteBeacons.map((beacon) => {
                const key = `${beacon.hostUrl}|${beacon.workspaceId}`
                const isJoined = joinedIds.has(beacon.workspaceId) || beacon.alreadyJoined
                const needsCode =
                  beacon.joinPolicy === 'invite_code' || beacon.joinPolicy === 'private'
                const needsApproval = beacon.joinPolicy === 'approval_required'
                const fb = joinFeedback[key]
                const busy = joiningKey === key

                return (
                  <div
                    key={key}
                    className="flex flex-col justify-between rounded-xl border border-[var(--wp-border)] bg-[var(--wp-sub)] p-4 transition hover:border-[var(--wp-border-strong)]"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <span
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[12px] font-semibold text-white"
                            style={{ backgroundColor: beacon.color }}
                          >
                            {beacon.name[0]?.toUpperCase()}
                          </span>
                          <div>
                            <div className="text-[13.5px] font-semibold text-[var(--wp-text-strong)]">
                              {beacon.name}
                            </div>
                            <div className="text-[11px] text-[var(--wp-text-muted)]">
                              房主：{beacon.hostDisplayName} · {formatJoinPolicy(beacon.joinPolicy)}
                            </div>
                          </div>
                        </div>
                        <span className="rounded border border-[var(--wp-accent)]/30 bg-[var(--wp-accent-soft)] px-2 py-0.5 font-mono text-[10px] text-[var(--wp-accent-text)]">
                          {beacon.source === 'lan' ? 'LAN' : '直连'}
                        </span>
                      </div>

                      <p className="mt-2 line-clamp-2 text-[12px] text-[var(--wp-text-muted)]">
                        {beacon.description}
                      </p>

                      {!isJoined && (needsCode || needsApproval) && (
                        <div className="mt-3 space-y-1.5">
                          {needsCode && (
                            <input
                              type="text"
                              value={inviteCodes[key] ?? ''}
                              onChange={(e) =>
                                setInviteCodes((prev) => ({ ...prev, [key]: e.target.value }))
                              }
                              placeholder="输入邀请码 (如 XXXX-XXXX)"
                              className="w-full rounded-md border border-[var(--wp-border-strong)] bg-[var(--wp-input)] px-2.5 py-1.5 font-mono text-[11.5px] text-[var(--wp-text-strong)] outline-none focus:border-[var(--wp-accent)]"
                            />
                          )}
                          {needsApproval && (
                            <input
                              type="text"
                              value={joinMessages[key] ?? ''}
                              onChange={(e) =>
                                setJoinMessages((prev) => ({ ...prev, [key]: e.target.value }))
                              }
                              placeholder="申请备注（可选，如：前端组张三）"
                              className="w-full rounded-md border border-[var(--wp-border)] bg-[var(--wp-input)] px-2.5 py-1.5 text-[11.5px] text-[var(--wp-text-strong)] outline-none focus:border-[var(--wp-accent)]"
                            />
                          )}
                        </div>
                      )}

                      {fb && (
                        <div
                          className={`mt-2.5 flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[11px] ${
                            fb.status === 'joined'
                              ? 'bg-[var(--wp-emerald-soft)] text-[var(--wp-emerald-text)]'
                              : fb.status === 'pending'
                                ? 'bg-amber-500/12 text-amber-400'
                                : 'bg-rose-500/12 text-rose-400'
                          }`}
                        >
                          {fb.status === 'joined' ? (
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                          ) : fb.status === 'pending' ? (
                            <Clock className="h-3.5 w-3.5 shrink-0" />
                          ) : null}
                          <span>{fb.message}</span>
                        </div>
                      )}
                    </div>

                    <div className="mt-4 flex items-center justify-between border-t border-[var(--wp-border)] pt-3">
                      <span className="flex items-center gap-2.5 font-mono text-[11px] text-[var(--wp-text-faint)] tabular-nums">
                        <span className="flex items-center gap-1">
                          <Users className="h-3 w-3" />
                          {beacon.memberCount}
                        </span>
                        <span>{beacon.docCount} 篇</span>
                        <span>r{beacon.revision}</span>
                      </span>

                      {isJoined ? (
                        <button
                          type="button"
                          onClick={() => onSelectWorkspace(beacon.workspaceId)}
                          className="rounded-md bg-[var(--wp-elevated)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--wp-text-strong)] transition hover:bg-[var(--wp-active)]"
                        >
                          进入空间
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleJoinBeacon(beacon)}
                          className="flex items-center gap-1 rounded-md bg-[var(--wp-accent)] px-3 py-1 text-[11.5px] font-medium text-[var(--wp-accent-ink)] transition hover:opacity-90 disabled:opacity-50"
                        >
                          <UserPlus className="h-3 w-3" />
                          <span>
                            {busy
                              ? '连接中...'
                              : fb?.status === 'pending'
                                ? '刷新审批状态'
                                : needsApproval
                                  ? '申请加入'
                                  : '立即加入'}
                          </span>
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </section>

        {/* 本机托管项目组列表 */}
        <section className="space-y-3">
          <h2 className="flex items-center gap-2 text-[13px] font-semibold text-[var(--wp-text-strong)]">
            <Radio className="h-3.5 w-3.5 text-[var(--wp-emerald)]" />
            <span>本机当前托管的项目组 ({filteredHosted.length})</span>
          </h2>

          {filteredHosted.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--wp-border-strong)] bg-[var(--wp-sub)]/60 py-8 text-center">
              <p className="text-[12.5px] font-medium text-[var(--wp-text-secondary)]">
                还没有由本机创建托管的团队项目组
              </p>
            </div>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {filteredHosted.map((ws) => (
                <div
                  key={ws.id}
                  className="flex flex-col justify-between rounded-xl border border-[var(--wp-border)] bg-[var(--wp-sub)] p-4 transition hover:border-[var(--wp-border-strong)]"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <span
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[12px] font-semibold text-white"
                          style={{ backgroundColor: ws.color }}
                        >
                          {ws.name[0]?.toUpperCase()}
                        </span>
                        <div>
                          <div className="text-[13.5px] font-semibold text-[var(--wp-text-strong)]">
                            {ws.name}
                          </div>
                          <div className="text-[11px] text-[var(--wp-text-muted)]">
                            {ws.discoverable ? '局域网可搜' : '隐藏模式'} ·{' '}
                            {formatJoinPolicy(ws.joinPolicy)}
                          </div>
                        </div>
                      </div>
                      <span className="rounded border border-[var(--wp-emerald)]/30 bg-[var(--wp-emerald-soft)] px-2 py-0.5 font-mono text-[10px] text-[var(--wp-emerald-text)]">
                        Host
                      </span>
                    </div>
                    <p className="mt-2.5 line-clamp-2 text-[12px] text-[var(--wp-text-muted)]">
                      {ws.description}
                    </p>
                  </div>

                  <div className="mt-4 flex items-center justify-between border-t border-[var(--wp-border)] pt-3">
                    <span className="flex items-center gap-3 font-mono text-[11px] text-[var(--wp-text-faint)] tabular-nums">
                      <span className="flex items-center gap-1">
                        <Users className="h-3 w-3" />
                        {ws.memberCount}
                      </span>
                      <span>{ws.docCount} 篇文档</span>
                      <span>r{ws.revision}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => onSelectWorkspace(ws.id)}
                      className="rounded-md bg-[var(--wp-elevated)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--wp-text-strong)] transition hover:bg-[var(--wp-active)]"
                    >
                      进入空间
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
