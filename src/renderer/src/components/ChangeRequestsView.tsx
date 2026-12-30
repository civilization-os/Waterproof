import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  Code2,
  Eye,
  FileMinus2,
  FilePlus2,
  FilePenLine,
  GitMerge,
  GitPullRequest,
  MessageSquare,
  MessageSquareWarning,
  RefreshCw,
  Send,
  Sparkles,
  XCircle
} from 'lucide-react'
import { computeLineDiff, summarizeDiffStats } from '@core/diff'
import type {
  ChangeRequest,
  ChangeRequestStatus,
  ContentOperation,
  KnowledgeSnapshot,
  OpLogEntry,
  QualityIssueCategory,
  WorkspaceListSnapshot,
  WorkspaceSummary
} from '@core/types'
import { MarkdownRenderer } from './MarkdownRenderer'

interface ChangeRequestsViewProps {
  workspace: WorkspaceSummary
  onReproduceRagQuery: (query: string) => void
  onJumpToDocuments: () => void
  onReviewed: (workspaces: WorkspaceListSnapshot, snapshot: KnowledgeSnapshot) => void
}

type GovernanceTab = 'content_cr' | 'quality_feedback' | 'oplog'
type StatusFilter = 'all' | 'pending' | 'merged' | 'rejected'

const CATEGORY_LABELS: Record<QualityIssueCategory, string> = {
  missing_knowledge: '缺失知识',
  outdated_content: '内容过期 / 有误',
  irrelevant_recall: '召回偏题',
  bad_chunking: '切片太碎 / 截断',
  disambiguation_error: '实体歧义错判',
  other: '其他问题'
}

const STATUS_BADGE: Record<ChangeRequestStatus, { label: string; className: string }> = {
  open: {
    label: '待审阅',
    className: 'border-amber-500/35 bg-amber-500/12 text-amber-400'
  },
  changes_requested: {
    label: '需修改',
    className: 'border-orange-500/35 bg-orange-500/12 text-orange-400'
  },
  approved: {
    label: '已批准',
    className: 'border-sky-500/35 bg-sky-500/12 text-sky-400'
  },
  merged: {
    label: '已合并 / 解决',
    className: 'border-[var(--wp-emerald)]/35 bg-[var(--wp-emerald-soft)] text-[var(--wp-emerald-text)]'
  },
  rejected: {
    label: '已驳回',
    className: 'border-rose-500/35 bg-rose-500/12 text-rose-400'
  }
}

function formatTime(iso: string): string {
  try {
    const d = new Date(iso)
    return d.toLocaleString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    })
  } catch {
    return iso
  }
}

const OperationDiffCard: React.FC<{ op: ContentOperation }> = ({ op }) => {
  const [viewMode, setViewMode] = useState<'diff' | 'preview'>('diff')
  const before = op.beforeContent ?? ''
  const after = op.type === 'upsert_document' ? op.afterContent : ''
  const diffLines = useMemo(() => computeLineDiff(before, after), [before, after])
  const stats = useMemo(() => summarizeDiffStats(diffLines), [diffLines])

  const isCreate = op.type === 'upsert_document' && before === ''
  const isDelete = op.type === 'delete_document'

  return (
    <div className="overflow-hidden rounded-xl border border-[var(--wp-border)] bg-[var(--wp-sub)]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--wp-border)] bg-[var(--wp-elevated)]/70 px-3.5 py-2">
        <div className="flex min-w-0 items-center gap-2 text-[12px]">
          {isDelete ? (
            <FileMinus2 className="h-3.5 w-3.5 shrink-0 text-rose-400" />
          ) : isCreate ? (
            <FilePlus2 className="h-3.5 w-3.5 shrink-0 text-[var(--wp-emerald)]" />
          ) : (
            <FilePenLine className="h-3.5 w-3.5 shrink-0 text-[var(--wp-accent)]" />
          )}
          <span className="truncate font-mono text-[var(--wp-text-strong)]">{op.path}</span>
          <span
            className={`rounded px-1.5 py-0.2 text-[10px] font-medium ${
              isDelete
                ? 'bg-rose-500/15 text-rose-400'
                : isCreate
                  ? 'bg-[var(--wp-emerald-soft)] text-[var(--wp-emerald-text)]'
                  : 'bg-[var(--wp-accent-soft)] text-[var(--wp-accent-text)]'
            }`}
          >
            {isDelete ? '删除' : isCreate ? '新建' : '修订'}
          </span>
        </div>

        <div className="flex items-center gap-2.5">
          <span className="font-mono text-[11px] tabular-nums">
            <span className="text-[var(--wp-emerald)]">+{stats.added}</span>{' '}
            <span className="text-rose-400">-{stats.removed}</span>
          </span>
          {!isDelete && (
            <div className="flex rounded-md border border-[var(--wp-border)] bg-[var(--wp-sub)] p-0.5 text-[10.5px]">
              <button
                type="button"
                onClick={() => setViewMode('diff')}
                className={`flex items-center gap-1 rounded px-2 py-0.5 ${
                  viewMode === 'diff'
                    ? 'bg-[var(--wp-active)] font-medium text-[var(--wp-text-strong)]'
                    : 'text-[var(--wp-text-muted)]'
                }`}
              >
                <Code2 className="h-3 w-3" />
                Diff
              </button>
              <button
                type="button"
                onClick={() => setViewMode('preview')}
                className={`flex items-center gap-1 rounded px-2 py-0.5 ${
                  viewMode === 'preview'
                    ? 'bg-[var(--wp-active)] font-medium text-[var(--wp-text-strong)]'
                    : 'text-[var(--wp-text-muted)]'
                }`}
              >
                <Eye className="h-3 w-3" />
                预览
              </button>
            </div>
          )}
        </div>
      </div>

      {viewMode === 'diff' ? (
        <div className="max-h-[380px] overflow-auto bg-[var(--wp-code-bg)] font-mono text-[11.5px] leading-5">
          {diffLines.map((line, idx) => (
            <div
              key={idx}
              className={`grid grid-cols-[42px_42px_18px_1fr] px-2 ${
                line.kind === 'add'
                  ? 'bg-emerald-500/12 text-[var(--wp-emerald-text)]'
                  : line.kind === 'del'
                    ? 'bg-rose-500/12 text-rose-400'
                    : 'text-[var(--wp-text-secondary)]'
              }`}
            >
              <span className="select-none pr-2 text-right text-[10px] text-[var(--wp-text-faint)] tabular-nums">
                {line.oldLine ?? ''}
              </span>
              <span className="select-none pr-2 text-right text-[10px] text-[var(--wp-text-faint)] tabular-nums">
                {line.newLine ?? ''}
              </span>
              <span className="select-none font-bold">
                {line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ' '}
              </span>
              <span className="whitespace-pre-wrap break-all">{line.text || ' '}</span>
            </div>
          ))}
        </div>
      ) : (
        <div className="max-h-[380px] overflow-y-auto px-5 py-4">
          <MarkdownRenderer content={after} />
        </div>
      )}
    </div>
  )
}

export const ChangeRequestsView: React.FC<ChangeRequestsViewProps> = ({
  workspace,
  onReproduceRagQuery,
  onJumpToDocuments,
  onReviewed
}) => {
  const [subTab, setSubTab] = useState<GovernanceTab>('content_cr')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [crList, setCrList] = useState<ChangeRequest[]>([])
  const [selectedCrId, setSelectedCrId] = useState<string | null>(null)
  const [opLog, setOpLog] = useState<OpLogEntry[]>([])
  const [loading, setLoading] = useState(false)
  const [commentText, setCommentText] = useState('')
  const [reviewNote, setReviewNote] = useState('')
  const [actionBusy, setActionBusy] = useState(false)
  const [actionNotice, setActionNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(
    null
  )

  const loadAll = useCallback(async () => {
    setLoading(true)
    try {
      const [crs, logs] = await Promise.all([
        window.waterproof.cr.list(workspace.id),
        window.waterproof.workspace.getOpLog(workspace.id, 80)
      ])
      setCrList(crs)
      setOpLog(logs)
    } finally {
      setLoading(false)
    }
  }, [workspace.id])

  useEffect(() => {
    loadAll()
    setActionNotice(null)
    const unsub = window.waterproof.cr.onChanged((payload) => {
      if (payload.workspaceId === workspace.id) {
        setCrList(payload.list)
      }
    })
    return () => unsub()
  }, [loadAll, workspace.id, workspace.revision])

  const contentCrs = useMemo(
    () => crList.filter((c) => c.kind === 'content_change'),
    [crList]
  )
  const feedbackCrs = useMemo(
    () => crList.filter((c) => c.kind === 'quality_feedback'),
    [crList]
  )

  const openContentCount = contentCrs.filter(
    (c) => c.status === 'open' || c.status === 'changes_requested'
  ).length
  const openFeedbackCount = feedbackCrs.filter(
    (c) => c.status === 'open' || c.status === 'changes_requested'
  ).length

  const visibleList = useMemo(() => {
    const base = subTab === 'content_cr' ? contentCrs : feedbackCrs
    if (statusFilter === 'all') return base
    if (statusFilter === 'pending') {
      return base.filter((c) => c.status === 'open' || c.status === 'changes_requested')
    }
    return base.filter((c) => c.status === statusFilter)
  }, [subTab, contentCrs, feedbackCrs, statusFilter])

  const selectedCr = useMemo(
    () => visibleList.find((c) => c.id === selectedCrId) ?? visibleList[0] ?? null,
    [visibleList, selectedCrId]
  )

  const canReview = workspace.myRole === 'owner' || workspace.myRole === 'admin'

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedCr || !commentText.trim()) return
    setActionBusy(true)
    setActionNotice(null)
    try {
      const res = await window.waterproof.cr.comment(
        workspace.id,
        selectedCr.id,
        commentText.trim()
      )
      setCrList(res.list)
      setCommentText('')
    } catch (err) {
      setActionNotice({ kind: 'err', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setActionBusy(false)
    }
  }

  const handleReview = async (action: 'merge' | 'resolve' | 'request_changes' | 'reject') => {
    if (!selectedCr) return
    setActionBusy(true)
    setActionNotice(null)
    try {
      const res = await window.waterproof.cr.review(workspace.id, selectedCr.id, {
        action,
        note: reviewNote.trim() || undefined
      })
      setCrList(res.list)
      setReviewNote('')
      onReviewed(res.workspaces, res.snapshot)
      const label =
        action === 'merge'
          ? '已批准合并到主库并自动广播全员同步'
          : action === 'resolve'
            ? '已标记该 RAG 质量反馈为已解决'
            : action === 'request_changes'
              ? '已退回并要求补充修改'
              : '已驳回该变更请求'
      setActionNotice({ kind: 'ok', text: label })
      const logs = await window.waterproof.workspace.getOpLog(workspace.id, 80)
      setOpLog(logs)
    } catch (err) {
      setActionNotice({ kind: 'err', text: err instanceof Error ? err.message : String(err) })
    } finally {
      setActionBusy(false)
    }
  }

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[var(--wp-canvas)]">
      {/* 顶部治理栏 */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--wp-border)] px-6 py-3.5">
        <div>
          <h1 className="flex items-center gap-2 text-[15.5px] font-semibold text-[var(--wp-text-strong)]">
            <GitPullRequest className="h-4 w-4 text-[var(--wp-accent)]" />
            <span>{workspace.name} · 变更与质量治理台</span>
          </h1>
          <p className="mt-0.5 text-[11.5px] text-[var(--wp-text-muted)]">
            成员提报内容修订 PR 与 RAG 效果反馈，管理员审阅行级 Diff / 复现现场并一键合并生效
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 rounded-lg border border-[var(--wp-border)] bg-[var(--wp-sub)] p-1">
            <button
              type="button"
              onClick={() => setSubTab('content_cr')}
              className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[12px] transition ${
                subTab === 'content_cr'
                  ? 'bg-[var(--wp-elevated)] font-medium text-[var(--wp-text-strong)] shadow-2xs'
                  : 'text-[var(--wp-text-muted)] hover:text-[var(--wp-text)]'
              }`}
            >
              <GitPullRequest className="h-3.5 w-3.5 text-[var(--wp-accent)]" />
              <span>内容变更 PR</span>
              <span
                className={`rounded px-1.5 font-mono text-[10px] tabular-nums ${
                  openContentCount > 0
                    ? 'bg-amber-500/20 text-amber-400'
                    : 'bg-[var(--wp-hover)] text-[var(--wp-text-faint)]'
                }`}
              >
                {openContentCount > 0 ? `${openContentCount} 待审` : contentCrs.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setSubTab('quality_feedback')}
              className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[12px] transition ${
                subTab === 'quality_feedback'
                  ? 'bg-[var(--wp-elevated)] font-medium text-[var(--wp-text-strong)] shadow-2xs'
                  : 'text-[var(--wp-text-muted)] hover:text-[var(--wp-text)]'
              }`}
            >
              <MessageSquareWarning className="h-3.5 w-3.5 text-amber-400" />
              <span>RAG 效果反馈</span>
              <span
                className={`rounded px-1.5 font-mono text-[10px] tabular-nums ${
                  openFeedbackCount > 0
                    ? 'bg-amber-500/20 text-amber-400'
                    : 'bg-[var(--wp-hover)] text-[var(--wp-text-faint)]'
                }`}
              >
                {openFeedbackCount > 0 ? `${openFeedbackCount} 待处理` : feedbackCrs.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setSubTab('oplog')}
              className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[12px] transition ${
                subTab === 'oplog'
                  ? 'bg-[var(--wp-elevated)] font-medium text-[var(--wp-text-strong)] shadow-2xs'
                  : 'text-[var(--wp-text-muted)] hover:text-[var(--wp-text)]'
              }`}
            >
              <Activity className="h-3.5 w-3.5 text-[var(--wp-emerald)]" />
              <span>OpLog 审计流</span>
              <span className="rounded bg-[var(--wp-hover)] px-1.5 font-mono text-[10px] tabular-nums">
                {opLog.length}
              </span>
            </button>
          </div>

          <button
            type="button"
            onClick={loadAll}
            disabled={loading}
            title="刷新治理台"
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--wp-border)] bg-[var(--wp-sub)] text-[var(--wp-text-muted)] transition hover:text-[var(--wp-text-strong)]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* 主体：OpLog 视图 OR 左右分栏审查工作台 */}
      {subTab === 'oplog' ? (
        <div className="flex-1 overflow-y-auto px-6 py-5">
          <div className="mx-auto max-w-4xl space-y-3">
            <div className="text-[12px] text-[var(--wp-text-muted)]">
              当前工作区已落盘至 <code className="font-mono text-[11px]">oplog.jsonl</code>，最新修订号{' '}
              <span className="font-mono font-medium text-[var(--wp-text-strong)]">
                r{workspace.revision}
              </span>
            </div>

            {opLog.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--wp-border-strong)] py-12 text-center text-[12.5px] text-[var(--wp-text-muted)]">
                暂无操作日志，新建或修改文档后会自动记录增量修订。
              </div>
            ) : (
              <div className="divide-y divide-[var(--wp-border)] rounded-xl border border-[var(--wp-border)] bg-[var(--wp-sub)]">
                {opLog.map((entry) => (
                  <div
                    key={entry.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-[12px]"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="shrink-0 rounded border border-[var(--wp-accent)]/30 bg-[var(--wp-accent-soft)] px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-[var(--wp-accent-text)] tabular-nums">
                        r{entry.revision}
                      </span>
                      <span className="shrink-0 rounded bg-[var(--wp-hover)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--wp-text-muted)]">
                        {entry.action}
                      </span>
                      <span className="truncate text-[var(--wp-text-strong)]">{entry.summary}</span>
                    </div>
                    <div className="flex shrink-0 items-center gap-2 text-[11px] text-[var(--wp-text-faint)]">
                      <span>{entry.actorName}</span>
                      <span>·</span>
                      <span className="font-mono tabular-nums">{formatTime(entry.timestamp)}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* 左侧变更单列表 */}
          <div className="flex w-[320px] shrink-0 flex-col border-r border-[var(--wp-border)] bg-[var(--wp-sub)]">
            <div className="flex items-center gap-1 border-b border-[var(--wp-border)] px-3 py-2 text-[11px]">
              {(
                [
                  { id: 'all', label: '全部' },
                  { id: 'pending', label: '待处理' },
                  { id: 'merged', label: '已完成' },
                  { id: 'rejected', label: '已驳回' }
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setStatusFilter(f.id)}
                  className={`rounded-md px-2 py-1 transition ${
                    statusFilter === f.id
                      ? 'bg-[var(--wp-active)] font-medium text-[var(--wp-text-strong)]'
                      : 'text-[var(--wp-text-muted)] hover:text-[var(--wp-text)]'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="flex-1 space-y-1.5 overflow-y-auto p-2.5">
              {visibleList.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[var(--wp-border)] px-4 py-10 text-center text-[12px] text-[var(--wp-text-muted)]">
                  {subTab === 'content_cr' ? (
                    <>
                      <p className="font-medium text-[var(--wp-text-secondary)]">暂无内容变更请求</p>
                      <p className="mt-1 text-[11px] leading-relaxed">
                        在「文档库」编辑或新建文档时选择「提交变更请求 (PR)」即可在此审阅 Diff 并合并。
                      </p>
                    </>
                  ) : (
                    <>
                      <p className="font-medium text-[var(--wp-text-secondary)]">暂无 RAG 效果反馈</p>
                      <p className="mt-1 text-[11px] leading-relaxed">
                        在「RAG 检索」页点击「反馈效果不佳」会自动打包查询与召回快照提交至此。
                      </p>
                    </>
                  )}
                </div>
              ) : (
                visibleList.map((cr) => {
                  const active = selectedCr?.id === cr.id
                  const badge = STATUS_BADGE[cr.status]
                  return (
                    <button
                      key={cr.id}
                      type="button"
                      onClick={() => {
                        setSelectedCrId(cr.id)
                        setActionNotice(null)
                      }}
                      className={`w-full rounded-xl border p-3 text-left transition ${
                        active
                          ? 'border-[var(--wp-accent)]/60 bg-[var(--wp-elevated)] shadow-2xs'
                          : 'border-[var(--wp-border)] bg-[var(--wp-canvas)]/60 hover:border-[var(--wp-border-strong)]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="line-clamp-2 text-[12.5px] font-medium text-[var(--wp-text-strong)]">
                          {cr.title}
                        </span>
                        <span
                          className={`shrink-0 rounded border px-1.5 py-0.2 text-[10px] font-medium ${badge.className}`}
                        >
                          {badge.label}
                        </span>
                      </div>

                      <div className="mt-2 flex items-center justify-between text-[10.5px] text-[var(--wp-text-faint)]">
                        <span className="truncate">
                          {cr.authorName} · base r{cr.baseRevision}
                        </span>
                        <span className="flex shrink-0 items-center gap-2 font-mono tabular-nums">
                          {cr.comments.length > 0 && (
                            <span className="flex items-center gap-0.5">
                              <MessageSquare className="h-2.5 w-2.5" />
                              {cr.comments.length}
                            </span>
                          )}
                          <span>{formatTime(cr.updatedAt)}</span>
                        </span>
                      </div>
                    </button>
                  )
                })
              )}
            </div>
          </div>

          {/* 右侧详情与审批工作台 */}
          <div className="flex min-w-0 flex-1 flex-col overflow-y-auto px-6 py-5">
            {!selectedCr ? (
              <div className="m-auto max-w-md text-center text-[12.5px] text-[var(--wp-text-muted)]">
                从左侧选择一条变更请求或质量反馈查看详细内容、行级 Diff 与评审记录。
              </div>
            ) : (
              <div className="mx-auto w-full max-w-4xl space-y-5">
                {/* 抬头信息 */}
                <div className="border-b border-[var(--wp-border)] pb-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`rounded border px-2 py-0.5 text-[11px] font-medium ${
                            STATUS_BADGE[selectedCr.status].className
                          }`}
                        >
                          {STATUS_BADGE[selectedCr.status].label}
                        </span>
                        <h2 className="text-[16px] font-semibold text-[var(--wp-text-strong)]">
                          {selectedCr.title}
                        </h2>
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11.5px] text-[var(--wp-text-muted)]">
                        <span>
                          提报人：<strong className="text-[var(--wp-text-secondary)]">{selectedCr.authorName}</strong>{' '}
                          <span className="font-mono text-[10.5px] uppercase">({selectedCr.authorRole})</span>
                        </span>
                        <span>·</span>
                        <span className="font-mono">base r{selectedCr.baseRevision}</span>
                        <span>·</span>
                        <span className="font-mono">{formatTime(selectedCr.createdAt)}</span>
                      </div>
                    </div>

                    {(selectedCr.status === 'open' || selectedCr.status === 'changes_requested') &&
                      selectedCr.baseRevision < workspace.revision && (
                        <span className="flex items-center gap-1.5 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1 text-[11px] text-amber-400">
                          <AlertTriangle className="h-3.5 w-3.5" />
                          <span>主干已推进至 r{workspace.revision}，合并前请确认差异</span>
                        </span>
                      )}
                  </div>

                  {selectedCr.description && (
                    <p className="mt-3 rounded-lg border border-[var(--wp-border)] bg-[var(--wp-sub)] px-3.5 py-2.5 text-[12.5px] leading-relaxed text-[var(--wp-text-secondary)]">
                      {selectedCr.description}
                    </p>
                  )}

                  {selectedCr.reviewerName && (
                    <div className="mt-3 flex items-center gap-2 text-[11.5px] text-[var(--wp-text-muted)]">
                      <CheckCircle2 className="h-3.5 w-3.5 text-[var(--wp-emerald)]" />
                      <span>
                        审核人：{selectedCr.reviewerName}
                        {selectedCr.mergedRevision ? ` · 合并修订 r${selectedCr.mergedRevision}` : ''}
                      </span>
                    </div>
                  )}
                </div>

                {actionNotice && (
                  <div
                    className={`rounded-lg border px-3.5 py-2 text-[12px] ${
                      actionNotice.kind === 'ok'
                        ? 'border-[var(--wp-emerald)]/35 bg-[var(--wp-emerald-soft)] text-[var(--wp-emerald-text)]'
                        : 'border-rose-500/35 bg-rose-500/10 text-rose-400'
                    }`}
                  >
                    {actionNotice.text}
                  </div>
                )}

                {/* 内容变更 PR：行级 Diff */}
                {selectedCr.kind === 'content_change' && selectedCr.operations && (
                  <div className="space-y-3">
                    <div className="text-[12px] font-semibold text-[var(--wp-text-strong)]">
                      变更文件清单 ({selectedCr.operations.length})
                    </div>
                    {selectedCr.operations.map((op, idx) => (
                      <OperationDiffCard key={`${selectedCr.id}-${idx}`} op={op} />
                    ))}
                  </div>
                )}

                {/* RAG 效果不佳反馈：现场快照 */}
                {selectedCr.kind === 'quality_feedback' && selectedCr.qualitySnapshot && (
                  <div className="space-y-3 rounded-xl border border-amber-500/30 bg-amber-500/5 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="rounded bg-amber-500/20 px-2 py-0.5 text-[11px] font-medium text-amber-400">
                          {CATEGORY_LABELS[selectedCr.qualitySnapshot.category]}
                        </span>
                        <span className="font-mono text-[11px] text-[var(--wp-text-muted)]">
                          {selectedCr.qualitySnapshot.rerankModel} · {selectedCr.qualitySnapshot.latencyMs}ms
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onReproduceRagQuery(selectedCr.qualitySnapshot!.query)}
                          className="flex items-center gap-1.5 rounded-md bg-[var(--wp-accent)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--wp-accent-ink)] transition hover:opacity-90"
                        >
                          <Sparkles className="h-3 w-3" />
                          <span>在 RAG 调试台一键复现</span>
                        </button>
                        <button
                          type="button"
                          onClick={onJumpToDocuments}
                          className="flex items-center gap-1.5 rounded-md border border-[var(--wp-border-strong)] bg-[var(--wp-elevated)] px-2.5 py-1 text-[11.5px] text-[var(--wp-text-strong)] transition hover:border-[var(--wp-accent)]"
                        >
                          <BookOpen className="h-3 w-3" />
                          <span>前往文档库修订</span>
                        </button>
                      </div>
                    </div>

                    <div className="rounded-lg border border-[var(--wp-border)] bg-[var(--wp-canvas)] p-3 text-[12.5px]">
                      <div className="text-[11px] text-[var(--wp-text-muted)]">原始检索 Query</div>
                      <div className="mt-1 font-medium text-[var(--wp-text-strong)]">
                        “{selectedCr.qualitySnapshot.query}”
                      </div>
                      {selectedCr.qualitySnapshot.expectedDocHint && (
                        <div className="mt-2 text-[11.5px] text-[var(--wp-emerald-text)]">
                          期望命中 / 补充提示：{selectedCr.qualitySnapshot.expectedDocHint}
                        </div>
                      )}
                      {selectedCr.qualitySnapshot.selectedEntityLabel && (
                        <div className="mt-1 text-[11px] text-[var(--wp-text-muted)]">
                          当时消歧锁定实体：{selectedCr.qualitySnapshot.selectedEntityLabel}
                        </div>
                      )}
                    </div>

                    <div className="space-y-2">
                      <div className="text-[11.5px] font-medium text-[var(--wp-text-secondary)]">
                        当时召回 Top-{selectedCr.qualitySnapshot.topResults.length} 现场片段
                      </div>
                      {selectedCr.qualitySnapshot.topResults.map((hit, idx) => (
                        <div
                          key={`${hit.docId}-${idx}`}
                          className="rounded-lg border border-[var(--wp-border)] bg-[var(--wp-canvas)] p-3 text-[11.5px]"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-mono font-medium text-[var(--wp-text-strong)]">
                              #{idx + 1} {hit.docPath}
                            </span>
                            <span className="font-mono text-[10.5px] text-[var(--wp-text-muted)] tabular-nums">
                              Rerank {hit.rerankScore.toFixed(2)} · BM25 {hit.bm25Score.toFixed(2)} · Vec{' '}
                              {hit.vectorScore.toFixed(2)} · Graph {hit.graphScore.toFixed(2)}
                            </span>
                          </div>
                          <p className="mt-1.5 line-clamp-2 text-[var(--wp-text-muted)]">
                            {hit.snippet}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* 管理员审批操作栏 */}
                {canReview &&
                  (selectedCr.status === 'open' || selectedCr.status === 'changes_requested') && (
                    <section className="space-y-3 rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-sub)] p-4">
                      <div className="text-[12.5px] font-semibold text-[var(--wp-text-strong)]">
                        管理员审核决策 ({workspace.myRole.toUpperCase()})
                      </div>
                      <input
                        type="text"
                        value={reviewNote}
                        onChange={(e) => setReviewNote(e.target.value)}
                        placeholder="填写审核意见或合并说明（可选）..."
                        className="w-full rounded-lg border border-[var(--wp-border)] bg-[var(--wp-input)] px-3 py-2 text-[12px] text-[var(--wp-text-strong)] outline-none focus:border-[var(--wp-accent)]"
                      />
                      <div className="flex flex-wrap items-center gap-2">
                        {selectedCr.kind === 'content_change' ? (
                          <>
                            <button
                              type="button"
                              disabled={actionBusy}
                              onClick={() => handleReview('merge')}
                              className="flex items-center gap-1.5 rounded-lg bg-[var(--wp-emerald)] px-3.5 py-1.5 text-[12px] font-medium text-[#062016] transition hover:opacity-90 disabled:opacity-50"
                            >
                              <GitMerge className="h-3.5 w-3.5" />
                              <span>批准并合并到主库</span>
                            </button>
                            <button
                              type="button"
                              disabled={actionBusy}
                              onClick={() => handleReview('request_changes')}
                              className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-[12px] text-amber-400 transition hover:bg-amber-500/15 disabled:opacity-50"
                            >
                              要求修改
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            disabled={actionBusy}
                            onClick={() => handleReview('resolve')}
                            className="flex items-center gap-1.5 rounded-lg bg-[var(--wp-emerald)] px-3.5 py-1.5 text-[12px] font-medium text-[#062016] transition hover:opacity-90 disabled:opacity-50"
                          >
                            <Check className="h-3.5 w-3.5" />
                            <span>标记已解决</span>
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={actionBusy}
                          onClick={() => handleReview('reject')}
                          className="flex items-center gap-1 rounded-lg border border-rose-500/35 px-3 py-1.5 text-[12px] text-rose-400 transition hover:bg-rose-500/10 disabled:opacity-50"
                        >
                          <XCircle className="h-3.5 w-3.5" />
                          <span>驳回</span>
                        </button>
                      </div>
                    </section>
                  )}

                {/* 评审讨论区 */}
                <section className="space-y-3">
                  <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-[var(--wp-text-strong)]">
                    <MessageSquare className="h-3.5 w-3.5 text-[var(--wp-accent)]" />
                    <span>评审讨论 ({selectedCr.comments.length})</span>
                  </div>

                  {selectedCr.comments.length > 0 && (
                    <div className="space-y-2">
                      {selectedCr.comments.map((cmt) => (
                        <div
                          key={cmt.id}
                          className="rounded-lg border border-[var(--wp-border)] bg-[var(--wp-sub)] px-3.5 py-2.5 text-[12px]"
                        >
                          <div className="flex items-center justify-between text-[11px] text-[var(--wp-text-muted)]">
                            <span>
                              <strong className="text-[var(--wp-text-strong)]">{cmt.authorName}</strong>{' '}
                              <span className="font-mono text-[10px] uppercase">({cmt.authorRole})</span>
                            </span>
                            <span className="font-mono tabular-nums">{formatTime(cmt.createdAt)}</span>
                          </div>
                          <p className="mt-1.5 whitespace-pre-wrap text-[var(--wp-text-secondary)]">
                            {cmt.body}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}

                  <form onSubmit={handleAddComment} className="flex gap-2">
                    <input
                      type="text"
                      value={commentText}
                      onChange={(e) => setCommentText(e.target.value)}
                      placeholder="发表评审意见或补充上下文..."
                      className="flex-1 rounded-lg border border-[var(--wp-border)] bg-[var(--wp-input)] px-3 py-2 text-[12px] text-[var(--wp-text-strong)] outline-none focus:border-[var(--wp-accent)]"
                    />
                    <button
                      type="submit"
                      disabled={actionBusy || !commentText.trim()}
                      className="flex items-center gap-1.5 rounded-lg border border-[var(--wp-border-strong)] bg-[var(--wp-elevated)] px-3.5 py-2 text-[12px] font-medium text-[var(--wp-text-strong)] transition hover:border-[var(--wp-accent)] disabled:opacity-50"
                    >
                      <Send className="h-3.5 w-3.5" />
                      <span>发送</span>
                    </button>
                  </form>
                </section>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
