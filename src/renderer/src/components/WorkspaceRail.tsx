import React from 'react'
import { Compass, Home, Plus } from 'lucide-react'
import type { UserIdentity, WorkspaceSummary } from '@core/types'

interface WorkspaceRailProps {
  workspaces: WorkspaceSummary[]
  activeWorkspaceId: string
  isDiscoverActive: boolean
  identity: UserIdentity
  onSelectWorkspace: (workspaceId: string) => void
  onOpenCreateModal: () => void
  onOpenDiscover: () => void
  onOpenIdentityModal: () => void
}

function getMonogram(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) return 'W'
  // 中文取首字，英文取首字母或前两词首字母（避免英汉混拼如 R评）
  if (/[\u4e00-\u9fa5]/.test(trimmed[0])) {
    return trimmed[0]
  }
  const words = trimmed.split(/[\s_-]+/).filter(Boolean)
  if (words.length >= 2 && /^[A-Za-z0-9]/.test(words[1][0])) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase()
  }
  return words[0].slice(0, 2).toUpperCase()
}

function getStatusDotColor(state: WorkspaceSummary['connectionState']): string {
  if (state === 'hosting' || state === 'synced') return 'var(--wp-emerald)'
  if (state === 'syncing') return '#f59e0b'
  if (state === 'offline') return 'var(--wp-text-faint)'
  return 'transparent'
}

export const WorkspaceRail: React.FC<WorkspaceRailProps> = ({
  workspaces,
  activeWorkspaceId,
  isDiscoverActive,
  identity,
  onSelectWorkspace,
  onOpenCreateModal,
  onOpenDiscover,
  onOpenIdentityModal
}) => {
  const personal = workspaces.find((w) => w.kind === 'personal')
  const teams = workspaces.filter((w) => w.kind === 'team')

  return (
    <nav
      aria-label="工作区空间切换"
      className="flex w-[56px] shrink-0 flex-col items-center justify-between border-r border-[var(--wp-border)] bg-[var(--wp-rail)] py-2.5 select-none"
    >
      {/* 上半区：个人知识库 + 团队项目组列表 */}
      <div className="flex w-full flex-col items-center gap-2 overflow-y-auto px-1.5">
        {personal && (
          <div className="relative flex w-full items-center justify-center">
            {!isDiscoverActive && activeWorkspaceId === personal.id && (
              <span className="absolute left-0 h-5 w-[3px] rounded-r-full bg-[var(--wp-accent)]" />
            )}
            <button
              type="button"
              onClick={() => onSelectWorkspace(personal.id)}
              title={`${personal.name} · ${personal.docCount} 篇文档 · 单机私有`}
              aria-label={personal.name}
              aria-current={
                !isDiscoverActive && activeWorkspaceId === personal.id ? 'page' : undefined
              }
              className={`flex h-[36px] w-[36px] items-center justify-center rounded-xl border transition ${
                !isDiscoverActive && activeWorkspaceId === personal.id
                  ? 'border-[var(--wp-accent)]/50 bg-[var(--wp-accent-soft)] text-[var(--wp-accent)] shadow-xs'
                  : 'border-[var(--wp-border)] bg-[var(--wp-elevated)] text-[var(--wp-text-muted)] hover:border-[var(--wp-border-strong)] hover:text-[var(--wp-text-strong)]'
              }`}
            >
              <Home className="h-4 w-4" />
            </button>
          </div>
        )}

        <div className="my-0.5 h-px w-6 bg-[var(--wp-border-strong)]/60" />

        {/* 团队项目组列表 */}
        {teams.map((ws) => {
          const isActive = !isDiscoverActive && activeWorkspaceId === ws.id
          const dotColor = getStatusDotColor(ws.connectionState)
          const roleLabel =
            ws.myRole === 'owner'
              ? '创建者'
              : ws.myRole === 'admin'
                ? '管理员'
                : ws.myRole === 'member'
                  ? '成员'
                  : '只读'
          return (
            <div key={ws.id} className="relative flex w-full items-center justify-center">
              {isActive && (
                <span
                  className="absolute left-0 h-5 w-[3px] rounded-r-full"
                  style={{ backgroundColor: ws.color }}
                />
              )}
              <button
                type="button"
                onClick={() => onSelectWorkspace(ws.id)}
                title={`${ws.name} (${roleLabel}) · ${ws.docCount} 篇文档 · ${ws.memberCount} 人 · r${ws.revision}`}
                aria-label={`切换到项目组 ${ws.name}`}
                aria-current={isActive ? 'page' : undefined}
                className={`relative flex h-[36px] w-[36px] items-center justify-center rounded-xl border text-[12px] font-semibold tracking-tight transition ${
                  isActive
                    ? 'scale-[1.02] text-white shadow-sm'
                    : 'border-[var(--wp-border)] bg-[var(--wp-elevated)] text-[var(--wp-text-secondary)] hover:border-[var(--wp-border-strong)] hover:text-[var(--wp-text-strong)]'
                }`}
                style={
                  isActive
                    ? {
                        backgroundColor: ws.color,
                        borderColor: ws.color
                      }
                    : {
                        boxShadow: `inset 0 0 0 1px ${ws.color}28`
                      }
                }
              >
                <span>{getMonogram(ws.name)}</span>
                {dotColor !== 'transparent' && (
                  <span
                    className="absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full border-2 border-[var(--wp-rail)]"
                    style={{ backgroundColor: dotColor }}
                  />
                )}
                {ws.pendingCrCount + ws.pendingMemberCount > 0 && (
                  <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 font-mono text-[9px] font-bold text-white">
                    {ws.pendingCrCount + ws.pendingMemberCount > 9
                      ? '9+'
                      : ws.pendingCrCount + ws.pendingMemberCount}
                  </span>
                )}
              </button>
            </div>
          )
        })}

        {/* 新建项目组 */}
        <button
          type="button"
          onClick={onOpenCreateModal}
          title="创建新项目组"
          aria-label="创建新项目组"
          className="mt-0.5 flex h-[34px] w-[34px] items-center justify-center rounded-xl border border-dashed border-[var(--wp-border-strong)] text-[var(--wp-text-muted)] transition hover:border-[var(--wp-accent)] hover:bg-[var(--wp-accent-soft)] hover:text-[var(--wp-accent)]"
        >
          <Plus className="h-4 w-4" />
        </button>
      </div>

      {/* 底部：局域网发现大厅 + 本机设备身份头像 */}
      <div className="flex w-full flex-col items-center gap-2 border-t border-[var(--wp-border)] pt-2.5">
        <div className="relative flex w-full items-center justify-center">
          {isDiscoverActive && (
            <span className="absolute left-0 h-5 w-[3px] rounded-r-full bg-[var(--wp-emerald)]" />
          )}
          <button
            type="button"
            onClick={onOpenDiscover}
            title="发现局域网 / 可联通网络项目组"
            aria-label="发现项目组"
            aria-current={isDiscoverActive ? 'page' : undefined}
            className={`flex h-[34px] w-[34px] items-center justify-center rounded-xl border transition ${
              isDiscoverActive
                ? 'border-[var(--wp-emerald)]/50 bg-[var(--wp-emerald-soft)] text-[var(--wp-emerald)]'
                : 'border-transparent text-[var(--wp-text-muted)] hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]'
            }`}
          >
            <Compass className="h-4 w-4" />
          </button>
        </div>

        <button
          type="button"
          onClick={onOpenIdentityModal}
          title={`本机身份：${identity.displayName} (${identity.id})`}
          aria-label="管理本机设备身份"
          className="flex h-[32px] w-[32px] items-center justify-center rounded-full border border-white/15 text-[11.5px] font-semibold text-white shadow-xs transition hover:scale-105"
          style={{ backgroundColor: identity.avatarColor }}
        >
          {getMonogram(identity.displayName)}
        </button>
      </div>
    </nav>
  )
}
