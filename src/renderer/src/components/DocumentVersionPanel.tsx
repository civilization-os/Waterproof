import React, { useEffect, useMemo, useState } from 'react'
import {
  History,
  RotateCcw,
  Tag,
  GitCompare,
  Eye,
  GitPullRequest,
  Check,
  X,
  RefreshCw
} from 'lucide-react'
import type { DocumentRecord, DocumentVersionRecord, DocumentVersionSource } from '@core/types'
import { computeLineDiff, summarizeDiffStats } from '@core/diff'
import { MarkdownRenderer } from './MarkdownRenderer'

interface DocumentVersionPanelProps {
  doc: DocumentRecord
  versions: DocumentVersionRecord[]
  loading: boolean
  canDirectWrite: boolean
  canProposeCr: boolean
  isViewer: boolean
  onRefresh: () => void
  onTagVersion: (versionId: string, tag: string) => Promise<void>
  onRestoreVersion: (version: DocumentVersionRecord) => Promise<void>
  onJumpToRag: (query: string) => void
}

const SOURCE_LABELS: Record<DocumentVersionSource, { label: string; cls: string }> = {
  initial: {
    label: '初始',
    cls: 'border-[var(--wp-border)] bg-[var(--wp-sub)] text-[var(--wp-text-muted)]'
  },
  direct_edit: {
    label: '编辑',
    cls: 'border-[var(--wp-accent)]/35 bg-[var(--wp-accent-soft)] text-[var(--wp-accent-text)]'
  },
  pr_merge: {
    label: 'PR 合并',
    cls: 'border-[var(--wp-emerald)]/35 bg-[var(--wp-emerald-soft)] text-[var(--wp-emerald-text)]'
  },
  rollback: {
    label: '回滚',
    cls: 'border-amber-500/35 bg-amber-500/10 text-amber-400'
  },
  import: {
    label: '导入',
    cls: 'border-sky-500/35 bg-sky-500/10 text-sky-400'
  },
  rename: {
    label: '重命名',
    cls: 'border-purple-500/35 bg-purple-500/10 text-purple-400'
  }
}

function formatVersionTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getMonth() + 1}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export const DocumentVersionPanel: React.FC<DocumentVersionPanelProps> = ({
  doc,
  versions,
  loading,
  canDirectWrite,
  canProposeCr,
  isViewer,
  onRefresh,
  onTagVersion,
  onRestoreVersion,
  onJumpToRag
}) => {
  const [selectedId, setSelectedId] = useState<string>(versions[0]?.id ?? '')
  const [compareBaseId, setCompareBaseId] = useState<string>('prev')
  const [viewMode, setViewMode] = useState<'diff' | 'preview'>('diff')
  const [editingTagId, setEditingTagId] = useState<string | null>(null)
  const [tagInput, setTagInput] = useState('')
  const [restoring, setRestoring] = useState(false)
  const [confirmRestoreId, setConfirmRestoreId] = useState<string | null>(null)

  useEffect(() => {
    if (versions.length > 0 && !versions.some((v) => v.id === selectedId)) {
      setSelectedId(versions[0].id)
      setCompareBaseId('prev')
    }
  }, [versions, selectedId])

  const selectedIndex = useMemo(
    () => Math.max(0, versions.findIndex((v) => v.id === selectedId)),
    [versions, selectedId]
  )
  const selectedVersion = versions[selectedIndex] ?? versions[0] ?? null
  const latestVersion = versions[0] ?? null

  const baseVersion = useMemo<DocumentVersionRecord | null>(() => {
    if (!selectedVersion) return null
    if (compareBaseId === 'prev') {
      return versions[selectedIndex + 1] ?? null
    }
    if (compareBaseId === 'current') {
      return latestVersion
    }
    return versions.find((v) => v.id === compareBaseId) ?? null
  }, [selectedVersion, compareBaseId, versions, selectedIndex, latestVersion])

  const diffLines = useMemo(() => {
    if (!selectedVersion) return []
    const before = baseVersion ? baseVersion.content : ''
    return computeLineDiff(before, selectedVersion.content)
  }, [selectedVersion, baseVersion])

  const diffStats = useMemo(() => summarizeDiffStats(diffLines), [diffLines])

  const isLatestSelected =
    selectedVersion && latestVersion && selectedVersion.id === latestVersion.id

  const handleSaveTag = async (versionId: string) => {
    await onTagVersion(versionId, tagInput.trim())
    setEditingTagId(null)
    setTagInput('')
  }

  const handleRestore = async () => {
    if (!selectedVersion) return
    setRestoring(true)
    try {
      await onRestoreVersion(selectedVersion)
      setConfirmRestoreId(null)
    } finally {
      setRestoring(false)
    }
  }

  return (
    <div className="wp-tactile-well flex min-h-0 flex-1">
      {/* 左侧版本时间轴 */}
      <div className="flex w-[285px] shrink-0 flex-col border-r border-[var(--wp-border)] bg-[var(--wp-elevated)]/60">
        <div className="flex items-center justify-between border-b border-[var(--wp-border)] px-3.5 py-2.5">
          <div className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--wp-text-strong)]">
            <History className="h-3.5 w-3.5 text-[var(--wp-accent)]" />
            <span>版本历史</span>
            <span className="rounded bg-[var(--wp-hover)] px-1.5 py-0.2 font-mono text-[10px] text-[var(--wp-text-faint)] tabular-nums">
              {versions.length}
            </span>
          </div>
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            title="刷新版本记录"
            className="rounded p-1 text-[var(--wp-text-muted)] transition hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        <div className="flex-1 space-y-1.5 overflow-y-auto p-2.5">
          {versions.map((ver, idx) => {
            const isSelected = selectedVersion?.id === ver.id
            const meta = SOURCE_LABELS[ver.source] ?? SOURCE_LABELS.direct_edit
            const isEditingTag = editingTagId === ver.id
            return (
              <div
                key={ver.id}
                onClick={() => {
                  setSelectedId(ver.id)
                  setConfirmRestoreId(null)
                }}
                className={`group cursor-pointer rounded-lg border p-2.5 transition ${
                  isSelected
                    ? 'wp-tactile-card border-[var(--wp-accent)]/55 ring-1 ring-[var(--wp-accent)]/20'
                    : 'border-[var(--wp-border-soft)] bg-[var(--wp-elevated)] hover:border-[var(--wp-border-strong)]'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="font-mono text-[12px] font-semibold text-[var(--wp-text-strong)] tabular-nums">
                      v{ver.versionNumber}
                    </span>
                    <span
                      className={`rounded border px-1.5 py-0.2 text-[9.5px] font-medium ${meta.cls}`}
                    >
                      {meta.label}
                    </span>
                    {idx === 0 && (
                      <span className="rounded bg-[var(--wp-emerald-soft)] px-1 py-0.2 font-mono text-[9px] text-[var(--wp-emerald-text)]">
                        当前
                      </span>
                    )}
                  </div>
                  <span className="shrink-0 font-mono text-[10px] text-[var(--wp-text-faint)] tabular-nums">
                    {formatVersionTime(ver.createdAt)}
                  </span>
                </div>

                <div className="mt-1 line-clamp-2 text-[11.5px] text-[var(--wp-text-secondary)]">
                  {ver.summary || '内容更新'}
                </div>

                <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1 text-[10.5px]">
                  <span className="truncate text-[var(--wp-text-muted)]">{ver.authorName}</span>
                  <div className="flex items-center gap-1.5 font-mono tabular-nums">
                    {ver.addedLines > 0 && (
                      <span className="text-emerald-400">+{ver.addedLines}</span>
                    )}
                    {ver.removedLines > 0 && (
                      <span className="text-rose-400">-{ver.removedLines}</span>
                    )}
                  </div>
                </div>

                {isEditingTag ? (
                  <div
                    className="mt-2 flex items-center gap-1"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <input
                      type="text"
                      value={tagInput}
                      onChange={(e) => setTagInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleSaveTag(ver.id)
                        if (e.key === 'Escape') setEditingTagId(null)
                      }}
                      placeholder="里程碑标签，如 评审定稿"
                      autoFocus
                      className="min-w-0 flex-1 rounded border border-[var(--wp-accent)]/50 bg-[var(--wp-canvas)] px-1.5 py-0.5 text-[11px] text-[var(--wp-text-strong)] outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => handleSaveTag(ver.id)}
                      className="rounded bg-[var(--wp-accent)] p-1 text-[var(--wp-accent-ink)]"
                      title="保存标签"
                    >
                      <Check className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingTagId(null)}
                      className="rounded border border-[var(--wp-border)] p-1 text-[var(--wp-text-muted)]"
                      title="取消"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ) : (
                  <div className="mt-1.5 flex items-center justify-between gap-1">
                    {ver.tag ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/35 bg-amber-500/10 px-2 py-0.2 text-[10px] font-medium text-amber-400">
                        <Tag className="h-2.5 w-2.5" />
                        {ver.tag}
                      </span>
                    ) : (
                      <span />
                    )}
                    {canDirectWrite && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          setEditingTagId(ver.id)
                          setTagInput(ver.tag ?? '')
                        }}
                        className="rounded px-1.5 py-0.5 text-[10px] text-[var(--wp-text-faint)] opacity-0 transition hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)] group-hover:opacity-100"
                      >
                        {ver.tag ? '改标签' : '+ 打标签'}
                      </button>
                    )}
                  </div>
                )}
              </div>
            )
          })}

          {!loading && versions.length === 0 && (
            <div className="px-3 py-8 text-center text-[12px] text-[var(--wp-text-muted)]">
              暂无历史版本记录
            </div>
          )}
        </div>
      </div>

      {/* 右侧 Diff / 历史版本预览区 */}
      <div className="flex min-w-0 flex-1 flex-col">
        {selectedVersion ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--wp-border)] bg-[var(--wp-elevated)]/40 px-5 py-2.5">
              <div className="flex flex-wrap items-center gap-2 text-[12px]">
                <span className="font-mono font-semibold text-[var(--wp-text-strong)]">
                  v{selectedVersion.versionNumber}
                </span>
                <span className="text-[var(--wp-text-muted)]">·</span>
                <span className="max-w-[200px] truncate text-[var(--wp-text-secondary)]">
                  {selectedVersion.title}
                </span>
                {viewMode === 'diff' && (
                  <label className="ml-1 flex items-center gap-1.5 rounded-md border border-[var(--wp-border)] bg-[var(--wp-sub)] px-2 py-0.5 text-[11px] text-[var(--wp-text-muted)]">
                    <span>对比基线</span>
                    <select
                      value={compareBaseId}
                      onChange={(e) => setCompareBaseId(e.target.value)}
                      className="cursor-pointer bg-transparent font-mono text-[11px] text-[var(--wp-text-strong)] outline-none"
                    >
                      <option value="prev">
                        {versions[selectedIndex + 1]
                          ? `上一版 (v${versions[selectedIndex + 1].versionNumber})`
                          : '空文档（初始创建）'}
                      </option>
                      {latestVersion && selectedVersion.id !== latestVersion.id && (
                        <option value="current">当前最新 (v{latestVersion.versionNumber})</option>
                      )}
                      {versions
                        .filter((v) => v.id !== selectedVersion.id)
                        .map((v) => (
                          <option key={v.id} value={v.id}>
                            v{v.versionNumber}
                            {v.tag ? ` · ${v.tag}` : ''} ({formatVersionTime(v.createdAt)})
                          </option>
                        ))}
                    </select>
                  </label>
                )}
              </div>

              <div className="flex items-center gap-2">
                <div className="flex rounded-md border border-[var(--wp-border)] bg-[var(--wp-sub)] p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setViewMode('diff')}
                    className={`flex items-center gap-1 rounded px-2 py-0.5 transition ${
                      viewMode === 'diff'
                        ? 'bg-[var(--wp-active)] font-medium text-[var(--wp-text-strong)]'
                        : 'text-[var(--wp-text-muted)] hover:text-[var(--wp-text-strong)]'
                    }`}
                  >
                    <GitCompare className="h-3 w-3" />
                    <span>Diff 对比</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('preview')}
                    className={`flex items-center gap-1 rounded px-2 py-0.5 transition ${
                      viewMode === 'preview'
                        ? 'bg-[var(--wp-active)] font-medium text-[var(--wp-text-strong)]'
                        : 'text-[var(--wp-text-muted)] hover:text-[var(--wp-text-strong)]'
                    }`}
                  >
                    <Eye className="h-3 w-3" />
                    <span>渲染预览</span>
                  </button>
                </div>

                {!isLatestSelected && !isViewer && (canDirectWrite || canProposeCr) && (
                  confirmRestoreId === selectedVersion.id ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={restoring}
                        onClick={handleRestore}
                        className="flex items-center gap-1 rounded-md bg-amber-500 px-2.5 py-1 text-[11.5px] font-medium text-black transition hover:opacity-90 disabled:opacity-50"
                      >
                        {canDirectWrite ? (
                          <RotateCcw className="h-3 w-3" />
                        ) : (
                          <GitPullRequest className="h-3 w-3" />
                        )}
                        <span>
                          {restoring
                            ? '处理中...'
                            : canDirectWrite
                              ? `确认回滚到 v${selectedVersion.versionNumber}`
                              : `提交回滚到 v${selectedVersion.versionNumber} 的 PR`}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmRestoreId(null)}
                        className="rounded border border-[var(--wp-border)] px-2 py-1 text-[11px] text-[var(--wp-text-muted)]"
                      >
                        取消
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmRestoreId(selectedVersion.id)}
                      className="flex items-center gap-1.5 rounded-md border border-[var(--wp-accent)]/40 bg-[var(--wp-accent-soft)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--wp-accent-text)] transition hover:opacity-90"
                    >
                      {canDirectWrite ? (
                        <RotateCcw className="h-3.5 w-3.5" />
                      ) : (
                        <GitPullRequest className="h-3.5 w-3.5" />
                      )}
                      <span>{canDirectWrite ? '恢复到此版本' : '提议回滚到此版本'}</span>
                    </button>
                  )
                )}
              </div>
            </div>

            {viewMode === 'diff' ? (
              <div className="flex-1 overflow-auto p-5">
                <div className="mb-3 flex items-center justify-between text-[11.5px] text-[var(--wp-text-muted)]">
                  <span>
                    {baseVersion
                      ? `v${baseVersion.versionNumber} → v${selectedVersion.versionNumber}`
                      : `空文档 → v${selectedVersion.versionNumber}`}
                    <span className="ml-2 font-mono text-[10.5px] opacity-75">
                      {doc.path} · #{selectedVersion.contentHash}
                    </span>
                  </span>
                  <span className="font-mono text-[11px] tabular-nums">
                    <span className="mr-2 text-emerald-400">+{diffStats.added} 行</span>
                    <span className="text-rose-400">-{diffStats.removed} 行</span>
                  </span>
                </div>

                <div className="overflow-hidden rounded-xl border border-[var(--wp-border)] bg-[var(--wp-code-bg)] font-mono text-[12px] leading-5">
                  {diffLines.map((line, i) => {
                    const rowCls =
                      line.kind === 'add'
                        ? 'bg-emerald-500/12 text-emerald-300'
                        : line.kind === 'del'
                          ? 'bg-rose-500/12 text-rose-300'
                          : 'text-[var(--wp-text-secondary)]'
                    const sign = line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ' '
                    return (
                      <div key={i} className={`flex border-b border-white/[0.03] px-2 py-0.5 ${rowCls}`}>
                        <span className="w-10 shrink-0 select-none pr-2 text-right text-[10.5px] opacity-45 tabular-nums">
                          {line.oldLine ?? ''}
                        </span>
                        <span className="w-10 shrink-0 select-none pr-2 text-right text-[10.5px] opacity-45 tabular-nums">
                          {line.newLine ?? ''}
                        </span>
                        <span className="w-4 shrink-0 select-none text-center font-bold opacity-80">
                          {sign}
                        </span>
                        <span className="min-w-0 flex-1 whitespace-pre-wrap break-all">
                          {line.text || ' '}
                        </span>
                      </div>
                    )
                  })}
                </div>
              </div>
            ) : (
              <div className="flex-1 overflow-y-auto px-6 py-6 md:px-10">
                <div className="wp-paper-sheet mx-auto max-w-4xl rounded-xl px-7 py-7 md:px-10 md:py-8">
                  <MarkdownRenderer
                    content={selectedVersion.content}
                    onEntityClick={onJumpToRag}
                  />
                </div>
              </div>
            )}
          </>
        ) : (
          <div className="flex flex-1 items-center justify-center text-[13px] text-[var(--wp-text-muted)]">
            选择左侧历史版本以对比 Diff 或预览内容
          </div>
        )}
      </div>
    </div>
  )
}
