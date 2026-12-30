import React, { useEffect, useState } from 'react'
import {
  BookOpen,
  Cpu,
  Folder,
  GitPullRequest,
  Lock,
  Orbit,
  Plus,
  Radio,
  Server,
  Settings,
  Sparkles,
  Trash2,
  Users
} from 'lucide-react'
import type {
  AppUpdateState,
  KnowledgeSnapshot,
  LlamaEngineStatus,
  McpStateSnapshot,
  WorkspaceSummary
} from '@core/types'
import type { ActiveTab } from '../types'

interface ContextSidebarProps {
  activeWorkspace: WorkspaceSummary
  activeTab: ActiveTab
  snapshot: KnowledgeSnapshot
  mcpState: McpStateSnapshot
  engineStatus: LlamaEngineStatus | null
  updateState: AppUpdateState | null
  selectedCollectionId: string | null
  onSelectTab: (tab: ActiveTab) => void
  onSelectCollection: (collectionId: string | null) => void
  onCreateCollection: (name: string) => Promise<void>
  onDeleteCollection: (collectionId: string) => Promise<void>
}

const ROLE_BADGE: Record<WorkspaceSummary['myRole'], { label: string; className: string }> = {
  owner: {
    label: 'Owner',
    className: 'border-[var(--wp-accent)]/35 bg-[var(--wp-accent-soft)] text-[var(--wp-accent-text)]'
  },
  admin: {
    label: 'Admin',
    className: 'border-emerald-500/35 bg-emerald-500/12 text-emerald-400'
  },
  member: {
    label: 'Member',
    className: 'border-sky-500/35 bg-sky-500/12 text-sky-400'
  },
  viewer: {
    label: 'Viewer',
    className: 'border-[var(--wp-border-strong)] bg-[var(--wp-hover)] text-[var(--wp-text-muted)]'
  }
}

export const ContextSidebar: React.FC<ContextSidebarProps> = ({
  activeWorkspace,
  activeTab,
  snapshot,
  mcpState,
  engineStatus,
  updateState,
  selectedCollectionId,
  onSelectTab,
  onSelectCollection,
  onCreateCollection,
  onDeleteCollection
}) => {
  const [creatingCollection, setCreatingCollection] = useState(false)
  const [newColName, setNewColName] = useState('')
  const [confirmDeleteColId, setConfirmDeleteColId] = useState<string | null>(null)

  useEffect(() => {
    if (!confirmDeleteColId) return
    const timer = setTimeout(() => setConfirmDeleteColId(null), 4500)
    return () => clearTimeout(timer)
  }, [confirmDeleteColId])

  useEffect(() => {
    setCreatingCollection(false)
    setConfirmDeleteColId(null)
  }, [activeWorkspace.id])

  const handleSubmitCollection = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newColName.trim()) return
    await onCreateCollection(newColName.trim())
    setNewColName('')
    setCreatingCollection(false)
  }

  const isTeam = activeWorkspace.kind === 'team'
  const roleBadge = ROLE_BADGE[activeWorkspace.myRole]

  const knowledgeNav: Array<{
    key: ActiveTab
    label: string
    icon: React.ReactNode
    hint: string
  }> = [
    { key: 'documents', label: '文档库', icon: <BookOpen className="h-3.5 w-3.5" />, hint: 'Alt 1' },
    { key: 'constellation', label: '知识星图', icon: <Orbit className="h-3.5 w-3.5" />, hint: 'Alt 2' },
    { key: 'rag', label: 'RAG 检索', icon: <Sparkles className="h-3.5 w-3.5" />, hint: 'Alt 3' }
  ]

  const governanceNav: Array<{
    key: ActiveTab
    label: string
    icon: React.ReactNode
    badge?: React.ReactNode
  }> = [
    {
      key: 'changes',
      label: '变更与反馈',
      icon: <GitPullRequest className="h-3.5 w-3.5" />,
      badge:
        activeWorkspace.pendingCrCount > 0 ? (
          <span className="rounded-full bg-rose-500/20 px-1.5 py-0.2 font-mono text-[10px] text-rose-400 tabular-nums">
            {activeWorkspace.pendingCrCount}
          </span>
        ) : (
          <span className="font-mono text-[10px] text-[var(--wp-text-faint)] tabular-nums">
            r{snapshot.revision}
          </span>
        )
    },
    {
      key: 'members',
      label: '成员与权限',
      icon: <Users className="h-3.5 w-3.5" />,
      badge:
        activeWorkspace.pendingMemberCount > 0 ? (
          <span className="rounded-full bg-amber-500/20 px-1.5 py-0.2 font-mono text-[10px] text-amber-400 tabular-nums">
            +{activeWorkspace.pendingMemberCount}
          </span>
        ) : (
          <span className="rounded bg-[var(--wp-hover)] px-1.5 py-0.2 font-mono text-[10px] text-[var(--wp-text-faint)] tabular-nums">
            {activeWorkspace.memberCount}
          </span>
        )
    }
  ]

  return (
    <aside className="flex w-[224px] shrink-0 flex-col bg-[var(--wp-sidebar)] px-2.5 pb-2.5 pt-2.5">
      {/* 空间抬头卡片 */}
      <div className="mb-2.5 rounded-lg border border-[var(--wp-border)] bg-[var(--wp-elevated)]/70 px-2.5 py-2">
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex min-w-0 items-center gap-1.5">
            <span
              className="h-2 w-2 shrink-0 rounded-full"
              style={{ backgroundColor: activeWorkspace.color }}
            />
            <span className="truncate text-[12.5px] font-semibold text-[var(--wp-text-strong)]">
              {activeWorkspace.name}
            </span>
          </div>
          <span
            className={`shrink-0 rounded border px-1.5 py-0.2 font-mono text-[9.5px] font-medium ${roleBadge.className}`}
          >
            {isTeam ? roleBadge.label : '私有'}
          </span>
        </div>

        <div className="mt-1.5 flex items-center justify-between text-[10.5px] text-[var(--wp-text-faint)]">
          <span className="flex items-center gap-1 truncate">
            {isTeam ? (
              <>
                <Radio
                  className={`h-2.5 w-2.5 ${
                    activeWorkspace.connectionState === 'offline'
                      ? 'text-[var(--wp-text-faint)]'
                      : activeWorkspace.connectionState === 'syncing'
                        ? 'animate-pulse text-amber-400'
                        : 'text-[var(--wp-emerald)]'
                  }`}
                />
                <span>
                  {activeWorkspace.isSelfHosted
                    ? '本机托管 Host'
                    : activeWorkspace.connectionState === 'offline'
                      ? '离线只读镜像'
                      : activeWorkspace.connectionState === 'syncing'
                        ? '正在同步...'
                        : '已同步 · 在线'}
                </span>
              </>
            ) : (
              <span>单机本地空间</span>
            )}
          </span>
          <span className="font-mono text-[10px] tabular-nums">r{snapshot.revision}</span>
        </div>
      </div>

      {/* 1. 知识资产 */}
      <div className="mb-1 px-2 text-[10.5px] font-medium tracking-wide text-[var(--wp-text-faint)]">
        知识资产
      </div>
      <nav className="space-y-0.5">
        {knowledgeNav.map((item) => {
          const active = activeTab === item.key
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => onSelectTab(item.key)}
              className={`group relative flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-[12.5px] transition ${
                active
                  ? 'bg-[var(--wp-active)] font-medium text-[var(--wp-text-strong)]'
                  : 'text-[var(--wp-text-secondary)] hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]'
              }`}
            >
              {active && (
                <span className="absolute left-0.5 top-1.5 bottom-1.5 w-[2.5px] rounded-full bg-[var(--wp-accent)]" />
              )}
              <span className="flex items-center gap-2.5">
                <span className={active ? 'text-[var(--wp-accent)]' : 'text-[var(--wp-text-muted)]'}>
                  {item.icon}
                </span>
                <span>{item.label}</span>
              </span>
              <span className="font-mono text-[10px] text-[var(--wp-text-faint)] opacity-0 transition group-hover:opacity-100">
                {item.hint}
              </span>
            </button>
          )
        })}
      </nav>

      {/* 2. 协作治理（仅团队项目组空间显示） */}
      {isTeam && (
        <>
          <div className="my-2 border-t border-[var(--wp-border)]" />
          <div className="mb-1 px-2 text-[10.5px] font-medium tracking-wide text-[var(--wp-text-faint)]">
            协作治理
          </div>
          <nav className="space-y-0.5">
            {governanceNav.map((item) => {
              const active = activeTab === item.key
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => onSelectTab(item.key)}
                  className={`relative flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-[12.5px] transition ${
                    active
                      ? 'bg-[var(--wp-active)] font-medium text-[var(--wp-text-strong)]'
                      : 'text-[var(--wp-text-secondary)] hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]'
                  }`}
                >
                  {active && (
                    <span className="absolute left-0.5 top-1.5 bottom-1.5 w-[2.5px] rounded-full bg-[var(--wp-accent)]" />
                  )}
                  <span className="flex items-center gap-2.5">
                    <span
                      className={active ? 'text-[var(--wp-accent)]' : 'text-[var(--wp-text-muted)]'}
                    >
                      {item.icon}
                    </span>
                    <span>{item.label}</span>
                  </span>
                  {item.badge}
                </button>
              )
            })}
          </nav>
        </>
      )}

      <div className="my-2 border-t border-[var(--wp-border)]" />

      {/* 3. 当前空间的知识集清单 */}
      <div className="mb-1.5 flex items-center justify-between px-2 text-[11px] font-medium text-[var(--wp-text-muted)]">
        <span>知识集</span>
        <button
          type="button"
          onClick={() => setCreatingCollection((v) => !v)}
          title="新建知识集"
          aria-label="新建知识集"
          className="rounded p-0.5 hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
        >
          <Plus className="h-3 w-3" />
        </button>
      </div>

      {creatingCollection && (
        <form onSubmit={handleSubmitCollection} className="mb-2 px-1">
          <input
            type="text"
            value={newColName}
            onChange={(e) => setNewColName(e.target.value)}
            placeholder="输入知识集名称..."
            autoFocus
            className="w-full rounded border border-[var(--wp-accent)]/40 bg-[var(--wp-canvas)] px-2 py-1 text-[12px] text-[var(--wp-text-strong)] outline-none"
          />
        </form>
      )}

      <div className="flex-1 space-y-1 overflow-y-auto pr-0.5">
        <button
          type="button"
          onClick={() => {
            onSelectCollection(null)
            onSelectTab('documents')
          }}
          className={`relative flex w-full items-center justify-between overflow-hidden rounded-md border px-2.5 py-1.5 text-[12px] transition ${
            selectedCollectionId === null && activeTab === 'documents'
              ? 'border-[var(--wp-border-strong)] bg-[var(--wp-elevated)] font-medium text-[var(--wp-text-strong)] shadow-2xs'
              : 'border-transparent text-[var(--wp-text-muted)] hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text)]'
          }`}
        >
          <span className="flex items-center gap-2 truncate">
            <span
              className="h-3.5 w-[3px] shrink-0 rounded-full"
              style={{ backgroundColor: activeWorkspace.color }}
            />
            <span className="truncate">全部卷宗</span>
          </span>
          <span className="rounded bg-[var(--wp-hover)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--wp-text-faint)] tabular-nums">
            {snapshot.documents.length}
          </span>
        </button>

        {snapshot.collections.map((col) => {
          const count = snapshot.documents.filter((d) => d.collectionId === col.id).length
          const active = selectedCollectionId === col.id && activeTab === 'documents'
          const isConfirming = confirmDeleteColId === col.id

          if (isConfirming) {
            return (
              <div
                key={col.id}
                className="rounded-md border border-rose-500/40 bg-rose-500/10 p-2 text-[11.5px]"
              >
                <div className="truncate font-medium text-[var(--wp-text-strong)]">
                  删除「{col.name}」?
                </div>
                <div className="mt-0.5 text-[10.5px] text-[var(--wp-text-muted)] tabular-nums">
                  将同步清理其下 {count} 篇文档与索引
                </div>
                <div className="mt-1.5 flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={async () => {
                      await onDeleteCollection(col.id)
                      setConfirmDeleteColId(null)
                    }}
                    className="flex-1 rounded bg-rose-600 px-2 py-0.5 text-[11px] font-medium text-white transition hover:bg-rose-500"
                  >
                    确认删除
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteColId(null)}
                    className="rounded border border-[var(--wp-border)] bg-[var(--wp-elevated)] px-2 py-0.5 text-[11px] text-[var(--wp-text-muted)] transition hover:text-[var(--wp-text-strong)]"
                  >
                    取消
                  </button>
                </div>
              </div>
            )
          }

          return (
            <div
              key={col.id}
              className={`group relative flex w-full items-center justify-between overflow-hidden rounded-md border px-2 py-1.5 text-[12px] transition ${
                active
                  ? 'border-[var(--wp-border-strong)] bg-[var(--wp-elevated)] font-medium text-[var(--wp-text-strong)] shadow-2xs'
                  : 'border-transparent text-[var(--wp-text-muted)] hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text)]'
              }`}
            >
              <button
                type="button"
                onClick={() => {
                  onSelectCollection(col.id)
                  onSelectTab('documents')
                }}
                className="flex min-w-0 flex-1 items-center gap-2 text-left"
              >
                <span
                  className="h-3.5 w-[3px] shrink-0 rounded-full"
                  style={{ backgroundColor: col.color }}
                />
                <Folder
                  className="h-3 w-3 shrink-0 opacity-80"
                  style={{ color: col.color }}
                />
                <span className="truncate">{col.name}</span>
              </button>

              <div className="ml-1 flex shrink-0 items-center gap-1 font-mono text-[10px] text-[var(--wp-text-faint)] tabular-nums">
                {!col.mcpExposed && <Lock className="h-2.5 w-2.5" />}
                <span className="rounded bg-[var(--wp-hover)] px-1.5 py-0.5">{count}</span>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteColId(col.id)}
                  title={`删除知识集「${col.name}」`}
                  aria-label={`删除知识集 ${col.name}`}
                  className="rounded p-0.5 text-[var(--wp-text-muted)] opacity-0 transition hover:bg-rose-500/15 hover:text-rose-500 group-hover:opacity-100 focus-visible:opacity-100"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            </div>
          )
        })}
      </div>

      {/* 4. 底部紧凑能力与系统栏 */}
      <div className="mt-2 space-y-1 border-t border-[var(--wp-border)] pt-2">
        <div className="grid grid-cols-2 gap-1">
          <button
            type="button"
            onClick={() => onSelectTab('mcp')}
            className={`flex items-center justify-between rounded-md px-2 py-1 text-[11.5px] transition ${
              activeTab === 'mcp'
                ? 'bg-[var(--wp-active)] font-medium text-[var(--wp-text-strong)]'
                : 'text-[var(--wp-text-muted)] hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]'
            }`}
          >
            <span className="flex items-center gap-1.5">
              <Server className="h-3 w-3" />
              <span>MCP</span>
            </span>
            <span
              className="h-1.5 w-1.5 rounded-full"
              style={{
                backgroundColor: mcpState.status.running
                  ? 'var(--wp-emerald)'
                  : 'var(--wp-text-faint)'
              }}
            />
          </button>

          <button
            type="button"
            onClick={() => onSelectTab('models')}
            className={`flex items-center justify-between rounded-md px-2 py-1 text-[11.5px] transition ${
              activeTab === 'models'
                ? 'bg-[var(--wp-active)] font-medium text-[var(--wp-text-strong)]'
                : 'text-[var(--wp-text-muted)] hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]'
            }`}
          >
            <span className="flex items-center gap-1.5">
              <Cpu className="h-3 w-3" />
              <span>模型</span>
            </span>
            {engineStatus && (
              <span className="font-mono text-[9.5px] uppercase text-[var(--wp-accent-text)]">
                {engineStatus.activeTier === 'fallback'
                  ? '内置'
                  : engineStatus.activeTier === 'balanced'
                    ? 'BAL'
                    : engineStatus.activeTier.toUpperCase()}
              </span>
            )}
          </button>
        </div>

        <div className="flex items-center justify-between pt-0.5">
          <button
            type="button"
            onClick={() => onSelectTab('settings')}
            className={`flex items-center gap-1.5 rounded-md px-2 py-1 text-[12px] transition ${
              activeTab === 'settings'
                ? 'bg-[var(--wp-active)] font-medium text-[var(--wp-text-strong)]'
                : 'text-[var(--wp-text-muted)] hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]'
            }`}
          >
            <Settings
              className={`h-3.5 w-3.5 ${activeTab === 'settings' ? 'text-[var(--wp-accent)]' : ''}`}
            />
            <span>设置</span>
            {(updateState?.status === 'available' || updateState?.status === 'downloaded') && (
              <span
                title="发现可用新版本"
                className="wp-led-online ml-0.5 h-1.5 w-1.5 rounded-full"
              />
            )}
          </button>
          <span className="pr-1 font-mono text-[10px] text-[var(--wp-text-faint)] tabular-nums">
            {snapshot.totalChunks}c · {snapshot.constellation.nodes.length}n
          </span>
        </div>
      </div>
    </aside>
  )
}
