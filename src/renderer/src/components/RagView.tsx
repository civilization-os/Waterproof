import React, { useEffect, useMemo, useState } from 'react'
import {
  Search,
  GitBranch,
  ArrowUpRight,
  ArrowDownRight,
  Send,
  X,
  SlidersHorizontal,
  Save,
  MessageSquareWarning,
  CheckCircle2
} from 'lucide-react'
import type {
  Collection,
  CreateChangeRequestInput,
  QualityIssueCategory,
  RagResultItem,
  RagSearchResponse,
  WorkspaceKind
} from '@core/types'
import { MarkdownRenderer } from './MarkdownRenderer'

interface RagViewProps {
  collections: Collection[]
  workspaceKind?: WorkspaceKind
  initialQuery?: string
  initialFocusNode?: { id: string; label: string } | null
  onClearFocusNode: () => void
  onSendAsMcpSelfTest: (query: string) => Promise<void>
  onSubmitQualityFeedback?: (input: CreateChangeRequestInput) => Promise<void>
  onJumpToChanges?: () => void
  onOpenDocument: (docId: string) => void
}

const FEEDBACK_CATEGORIES: Array<{ value: QualityIssueCategory; label: string }> = [
  { value: 'missing_knowledge', label: '缺失知识' },
  { value: 'outdated_content', label: '内容过期 / 有误' },
  { value: 'irrelevant_recall', label: '召回偏题' },
  { value: 'bad_chunking', label: '切片太碎 / 截断' },
  { value: 'disambiguation_error', label: '实体歧义错判' },
  { value: 'other', label: '其他问题' }
]

const PRESET_QUERIES = [
  'token 刷新怎么处理？',
  '网关令牌桶 429 限流策略',
  'MCP stdio 与 HTTP 传输区别',
  '如何做消歧和重排序？'
]

export const RagView: React.FC<RagViewProps> = ({
  collections,
  workspaceKind,
  initialQuery,
  initialFocusNode,
  onClearFocusNode,
  onSendAsMcpSelfTest,
  onSubmitQualityFeedback,
  onJumpToChanges,
  onOpenDocument
}) => {
  const [query, setQuery] = useState(initialQuery || 'token 刷新怎么处理？')
  const [selectedEntityId, setSelectedEntityId] = useState<string | null>(null)
  const [enableDisambiguation, setEnableDisambiguation] = useState(true)
  const [enableGraphExpansion, setEnableGraphExpansion] = useState(true)
  const [enableRerank, setEnableRerank] = useState(true)
  const [showMixer, setShowMixer] = useState(false)
  const [bm25Weight, setBm25Weight] = useState(1.0)
  const [vectorWeight, setVectorWeight] = useState(1.0)
  const [graphWeight, setGraphWeight] = useState(0.7)
  const [rerankWeight, setRerankWeight] = useState(0.88)
  const [response, setResponse] = useState<RagSearchResponse | null>(null)
  const [activeChunkId, setActiveChunkId] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [mcpSentNotice, setMcpSentNotice] = useState(false)
  const [profileSavedNotice, setProfileSavedNotice] = useState(false)
  const [profileLoaded, setProfileLoaded] = useState(false)
  const [feedbackOpen, setFeedbackOpen] = useState(false)
  const [feedbackCategory, setFeedbackCategory] =
    useState<QualityIssueCategory>('irrelevant_recall')
  const [feedbackExpectedDoc, setFeedbackExpectedDoc] = useState('')
  const [feedbackNote, setFeedbackNote] = useState('')
  const [feedbackBusy, setFeedbackBusy] = useState(false)
  const [feedbackDone, setFeedbackDone] = useState(false)

  useEffect(() => {
    let cancelled = false
    window.waterproof.rag
      .getProfile()
      .then((prof) => {
        if (cancelled) return
        setBm25Weight(prof.bm25Weight)
        setVectorWeight(prof.vectorWeight)
        setGraphWeight(prof.graphWeight)
        setRerankWeight(prof.rerankWeight)
        setEnableDisambiguation(prof.enableDisambiguation)
        setEnableGraphExpansion(prof.enableGraphExpansion)
        setEnableRerank(prof.enableRerank)
        setProfileLoaded(true)
      })
      .catch(() => {
        if (!cancelled) setProfileLoaded(true)
      })
    return () => {
      cancelled = true
    }
  }, [])

  const executeSearch = async (
    q: string,
    overrideEntityId: string | null = selectedEntityId
  ) => {
    const trimmed = q.trim()
    if (!trimmed) return
    setLoading(true)
    try {
      const res = await window.waterproof.rag.search({
        query: trimmed,
        focusNodeId: initialFocusNode?.id ?? null,
        selectedEntityId: overrideEntityId,
        topK: 6,
        tokenBudget: 4000,
        enableDisambiguation,
        enableGraphExpansion,
        enableRerank,
        profile: {
          bm25Weight,
          vectorWeight,
          graphWeight,
          rerankWeight
        }
      })
      setResponse(res)
      setActiveChunkId(res.results[0]?.chunk.id ?? null)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (!profileLoaded) return
    if (initialQuery) {
      setQuery(initialQuery)
      setSelectedEntityId(null)
      executeSearch(initialQuery, null)
    } else {
      executeSearch(query, null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profileLoaded, initialQuery, initialFocusNode?.id, enableDisambiguation, enableGraphExpansion, enableRerank])

  const lastMixerKeyRef = React.useRef<string | null>(null)

  useEffect(() => {
    if (!profileLoaded) return
    const key = `${bm25Weight}|${vectorWeight}|${graphWeight}|${rerankWeight}`
    if (lastMixerKeyRef.current === null) {
      lastMixerKeyRef.current = key
      return
    }
    if (lastMixerKeyRef.current === key) return
    lastMixerKeyRef.current = key
    const timer = setTimeout(() => {
      executeSearch(query, selectedEntityId)
    }, 180)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profileLoaded, bm25Weight, vectorWeight, graphWeight, rerankWeight])

  const activeItem: RagResultItem | null = useMemo(() => {
    if (!response || response.results.length === 0) return null
    return (
      response.results.find((r) => r.chunk.id === activeChunkId) ??
      response.results[0]
    )
  }, [response, activeChunkId])

  const handleSaveAsDefaultProfile = async () => {
    await window.waterproof.rag.updateProfile({
      bm25Weight,
      vectorWeight,
      graphWeight,
      rerankWeight,
      enableDisambiguation,
      enableGraphExpansion,
      enableRerank,
      note: 'Updated from RAG Signal Mixer UI'
    })
    setProfileSavedNotice(true)
    setTimeout(() => setProfileSavedNotice(false), 2200)
  }

  const handleMcpTest = async () => {
    if (!query.trim()) return
    await onSendAsMcpSelfTest(query.trim())
    setMcpSentNotice(true)
    setTimeout(() => setMcpSentNotice(false), 2000)
  }

  const handleSubmitFeedback = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!response || !onSubmitQualityFeedback) return
    setFeedbackBusy(true)
    try {
      const selectedEntity =
        response.disambiguation.candidates.find(
          (c) => c.entityId === response.disambiguation.selectedEntityId
        )?.label ?? null
      const categoryLabel =
        FEEDBACK_CATEGORIES.find((c) => c.value === feedbackCategory)?.label ?? '效果不佳'

      await onSubmitQualityFeedback({
        kind: 'quality_feedback',
        title: `[RAG ${categoryLabel}] ${response.query.slice(0, 60)}`,
        description:
          feedbackNote.trim() ||
          `成员反馈检索「${response.query}」存在「${categoryLabel}」问题，请管理员复现并优化文档或参数。`,
        qualitySnapshot: {
          query: response.query,
          category: feedbackCategory,
          expectedDocHint: feedbackExpectedDoc.trim() || undefined,
          selectedEntityLabel: selectedEntity,
          ambiguousTerms: response.disambiguation.ambiguousTerms,
          rerankModel: response.stats.rerankModel,
          latencyMs: response.stats.latencyMs,
          topResults: response.results.slice(0, 5).map((r) => ({
            docId: r.chunk.docId,
            docTitle: r.chunk.docTitle,
            docPath: r.chunk.docPath,
            headingPath: r.chunk.headingPath,
            snippet: r.chunk.content.replace(/\s+/g, ' ').trim().slice(0, 220),
            bm25Score: r.bm25Score,
            vectorScore: r.vectorScore,
            graphScore: r.graphScore,
            rerankScore: r.rerankScore,
            rankDelta: r.rankDelta
          })),
          profileSnapshot: {
            bm25Weight,
            vectorWeight,
            graphWeight,
            rerankWeight,
            enableDisambiguation,
            enableGraphExpansion,
            enableRerank
          }
        }
      })
      setFeedbackDone(true)
      setFeedbackNote('')
      setFeedbackExpectedDoc('')
      setFeedbackOpen(false)
      setTimeout(() => setFeedbackDone(false), 5000)
    } finally {
      setFeedbackBusy(false)
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-[var(--wp-canvas)]">
      {/* 顶部极简搜索与流水线控制区 */}
      <div className="border-b border-[var(--wp-border)] px-6 py-3.5">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            setSelectedEntityId(null)
            executeSearch(query, null)
          }}
          className="flex items-center gap-3"
        >
          <div className="flex flex-1 items-center gap-2.5 rounded-lg border border-[var(--wp-border-strong)] bg-[var(--wp-sub)] px-3 py-2 focus-within:border-[var(--wp-accent)]">
            <Search className="h-4 w-4 text-[var(--wp-text-muted)]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="输入包含歧义或跨文档的检索问题..."
              className="w-full bg-transparent text-[13.5px] text-[var(--wp-text-strong)] placeholder-[var(--wp-text-faint)] outline-none"
            />
            {initialFocusNode && (
              <span className="flex shrink-0 items-center gap-1 rounded bg-[var(--wp-accent-soft)] px-2 py-0.5 text-[11px] text-[var(--wp-accent-text)]">
                <GitBranch className="h-3 w-3" />
                星图子图: {initialFocusNode.label}
                <button
                  type="button"
                  onClick={onClearFocusNode}
                  className="ml-0.5 hover:opacity-75"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            )}
          </div>

          <button
            type="submit"
            disabled={loading}
            className="rounded-lg bg-[var(--wp-accent)] px-4 py-2 text-[12.5px] font-medium text-[var(--wp-accent-ink)] transition hover:opacity-90 disabled:opacity-50"
          >
            {loading ? '检索中...' : '执行多阶段检索'}
          </button>

          {workspaceKind === 'team' && onSubmitQualityFeedback && response && (
            <button
              type="button"
              onClick={() => setFeedbackOpen((v) => !v)}
              className={`flex items-center gap-1.5 rounded-lg border px-3 py-2 text-[12px] font-medium transition ${
                feedbackOpen
                  ? 'border-amber-500/60 bg-amber-500/15 text-amber-400'
                  : 'border-amber-500/35 bg-amber-500/8 text-amber-400 hover:bg-amber-500/15'
              }`}
            >
              <MessageSquareWarning className="h-3.5 w-3.5" />
              <span>反馈效果不佳</span>
            </button>
          )}
        </form>

        {feedbackDone && (
          <div className="mt-2.5 flex items-center justify-between rounded-lg border border-[var(--wp-emerald)]/35 bg-[var(--wp-emerald-soft)] px-3 py-2 text-[12px] text-[var(--wp-emerald-text)]">
            <span className="flex items-center gap-1.5">
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>已打包本次查询与 Top-K 召回现场快照提交给项目组管理员</span>
            </span>
            {onJumpToChanges && (
              <button
                type="button"
                onClick={onJumpToChanges}
                className="rounded bg-[var(--wp-elevated)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--wp-text-strong)] hover:opacity-90"
              >
                去治理台查看
              </button>
            )}
          </div>
        )}

        {feedbackOpen && response && (
          <form
            onSubmit={handleSubmitFeedback}
            className="mt-3 space-y-2.5 rounded-xl border border-amber-500/35 bg-amber-500/5 p-3.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
              <span className="font-medium text-amber-400">
                提报 RAG 质量问题（自动附带 Query、消歧结果与 Top-{response.results.length} 召回分数快照）
              </span>
              <button
                type="button"
                onClick={() => setFeedbackOpen(false)}
                className="text-[11px] text-[var(--wp-text-muted)] hover:text-[var(--wp-text-strong)]"
              >
                收起
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {FEEDBACK_CATEGORIES.map((c) => (
                <button
                  key={c.value}
                  type="button"
                  onClick={() => setFeedbackCategory(c.value)}
                  className={`rounded-md border px-2.5 py-1 text-[11px] transition ${
                    feedbackCategory === c.value
                      ? 'border-amber-500 bg-amber-500/20 font-medium text-amber-300'
                      : 'border-[var(--wp-border)] bg-[var(--wp-canvas)] text-[var(--wp-text-muted)] hover:text-[var(--wp-text)]'
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>
            <div className="grid gap-2 md:grid-cols-2">
              <input
                type="text"
                value={feedbackExpectedDoc}
                onChange={(e) => setFeedbackExpectedDoc(e.target.value)}
                placeholder="期望命中的文档路径或缺失知识点（可选）"
                className="rounded-lg border border-[var(--wp-border)] bg-[var(--wp-canvas)] px-3 py-1.5 text-[12px] text-[var(--wp-text-strong)] outline-none focus:border-amber-500"
              />
              <input
                type="text"
                value={feedbackNote}
                onChange={(e) => setFeedbackNote(e.target.value)}
                placeholder="补充说明：为什么觉得本次检索效果不好？"
                className="rounded-lg border border-[var(--wp-border)] bg-[var(--wp-canvas)] px-3 py-1.5 text-[12px] text-[var(--wp-text-strong)] outline-none focus:border-amber-500"
              />
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={feedbackBusy}
                className="rounded-lg bg-amber-500 px-3.5 py-1.5 text-[12px] font-medium text-[#1b1304] transition hover:opacity-90 disabled:opacity-50"
              >
                {feedbackBusy ? '提交中...' : '打包现场并提交反馈'}
              </button>
            </div>
          </form>
        )}

        {/* 快捷测试问题与阶段开关 */}
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[var(--wp-text-faint)]">试跑示例:</span>
            {PRESET_QUERIES.map((pq) => (
              <button
                key={pq}
                type="button"
                onClick={() => {
                  setQuery(pq)
                  setSelectedEntityId(null)
                  executeSearch(pq, null)
                }}
                className="rounded px-2 py-0.5 text-[var(--wp-text-muted)] transition hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
              >
                {pq}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-3 text-[var(--wp-text-secondary)]">
            <button
              type="button"
              onClick={() => setShowMixer((v) => !v)}
              aria-expanded={showMixer}
              className={`flex items-center gap-1.5 rounded-md border px-2 py-0.5 font-mono text-[11px] transition ${
                showMixer
                  ? 'border-[var(--wp-accent)] bg-[var(--wp-accent-soft)] text-[var(--wp-accent-text)]'
                  : 'border-[var(--wp-border)] bg-[var(--wp-sub)] text-[var(--wp-text-secondary)] hover:border-[var(--wp-border-strong)]'
              }`}
            >
              <SlidersHorizontal className="h-3 w-3" />
              <span>混合推子台</span>
            </button>
            <label className="flex cursor-pointer items-center gap-1.5 hover:text-[var(--wp-text-strong)]">
              <input
                type="checkbox"
                checked={enableDisambiguation}
                onChange={(e) => setEnableDisambiguation(e.target.checked)}
                className="accent-[var(--wp-accent)]"
              />
              意图消歧
            </label>
            <label className="flex cursor-pointer items-center gap-1.5 hover:text-[var(--wp-text-strong)]">
              <input
                type="checkbox"
                checked={enableGraphExpansion}
                onChange={(e) => setEnableGraphExpansion(e.target.checked)}
                className="accent-[var(--wp-accent)]"
              />
              星图邻接扩散
            </label>
            <label className="flex cursor-pointer items-center gap-1.5 hover:text-[var(--wp-text-strong)]">
              <input
                type="checkbox"
                checked={enableRerank}
                onChange={(e) => setEnableRerank(e.target.checked)}
                className="accent-[var(--wp-accent)]"
              />
              Cross-Encoder 重排序
            </label>
          </div>
        </div>

        {/* 轻拟物三轨混合调音台推子（可折叠，实时调控检索参数） */}
        {showMixer && (
          <div className="wp-tactile-well mt-3 rounded-xl border border-[var(--wp-border)] px-4 py-3">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 font-mono text-[10.5px] text-[var(--wp-text-muted)]">
              <span>HYBRID SIGNAL MIXER · 实时权重调节</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setBm25Weight(1.0)
                    setVectorWeight(1.0)
                    setGraphWeight(0.7)
                    setRerankWeight(0.88)
                  }}
                  className="rounded border border-[var(--wp-border)] bg-[var(--wp-elevated)] px-2 py-0.5 text-[10.5px] text-[var(--wp-text-secondary)] transition hover:border-[var(--wp-accent)] hover:text-[var(--wp-text-strong)]"
                >
                  复位默认推子
                </button>
                <button
                  type="button"
                  onClick={handleSaveAsDefaultProfile}
                  className="flex items-center gap-1 rounded border border-[var(--wp-accent)]/40 bg-[var(--wp-accent-soft)] px-2.5 py-0.5 text-[10.5px] font-medium text-[var(--wp-accent-text)] transition hover:opacity-90"
                >
                  <Save className="h-3 w-3" />
                  {profileSavedNotice ? '已设为默认参数 ✓' : '保存为默认检索参数'}
                </button>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {[
                {
                  id: 'fader-bm25',
                  ch: 'CH 01',
                  label: 'BM25 词法权重',
                  val: bm25Weight,
                  min: 0,
                  max: 2,
                  step: 0.1,
                  onChange: setBm25Weight
                },
                {
                  id: 'fader-vec',
                  ch: 'CH 02',
                  label: 'Vector 语义权重',
                  val: vectorWeight,
                  min: 0,
                  max: 2,
                  step: 0.1,
                  onChange: setVectorWeight
                },
                {
                  id: 'fader-graph',
                  ch: 'CH 03',
                  label: '星图邻接权重',
                  val: graphWeight,
                  min: 0,
                  max: 2,
                  step: 0.1,
                  onChange: setGraphWeight
                },
                {
                  id: 'fader-rerank',
                  ch: 'CH 04',
                  label: 'Rerank 融合增益',
                  val: rerankWeight,
                  min: 0,
                  max: 1,
                  step: 0.05,
                  onChange: setRerankWeight
                }
              ].map((fader) => (
                <div
                  key={fader.id}
                  className="wp-tactile-card rounded-lg px-3 py-2"
                >
                  <div className="mb-1 flex items-center justify-between text-[11px]">
                    <label
                      htmlFor={fader.id}
                      className="font-medium text-[var(--wp-text-secondary)]"
                    >
                      <span className="mr-1.5 font-mono text-[10px] text-[var(--wp-text-faint)]">
                        {fader.ch}
                      </span>
                      {fader.label}
                    </label>
                    <span className="font-mono text-[11px] font-semibold text-[var(--wp-accent-text)] tabular-nums">
                      {fader.val.toFixed(2)}
                    </span>
                  </div>
                  <input
                    id={fader.id}
                    type="range"
                    min={fader.min}
                    max={fader.max}
                    step={fader.step}
                    value={fader.val}
                    aria-valuetext={fader.val.toFixed(2)}
                    onChange={(e) => fader.onChange(Number(e.target.value))}
                    className="wp-fader-range"
                    style={
                      {
                        '--attr-min': fader.min,
                        '--attr-max': fader.max,
                        '--control-value': fader.val
                      } as React.CSSProperties
                    }
                  />
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 消歧状态条 + 多路召回漏斗 */}
        {response && (
          <div className="mt-3 space-y-2 border-t border-[var(--wp-border-soft)] pt-3 text-[12px]">
            {response.disambiguation.candidates.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[var(--wp-text-muted)]">
                  意图消歧与改写
                  {response.disambiguation.ambiguousTerms.length > 0
                    ? ` (歧义词: ${response.disambiguation.ambiguousTerms.join(', ')})`
                    : ''}
                  :
                </span>
                {response.disambiguation.candidates.map((cand) => {
                  const isSelected =
                    cand.entityId === response.disambiguation.selectedEntityId
                  return (
                    <button
                      key={cand.entityId}
                      type="button"
                      onClick={() => {
                        setSelectedEntityId(cand.entityId)
                        executeSearch(query, cand.entityId)
                      }}
                      title={cand.reason}
                      className={`flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11.5px] transition tabular-nums ${
                        isSelected
                          ? 'border-[var(--wp-emerald)]/40 bg-[var(--wp-emerald-soft)] text-[var(--wp-emerald-text)]'
                          : cand.excluded
                            ? 'border-[var(--wp-border)] bg-[var(--wp-hover)] text-[var(--wp-text-faint)] line-through hover:text-[var(--wp-text)]'
                            : 'border-[var(--wp-border)] bg-[var(--wp-hover)] text-[var(--wp-text-secondary)] hover:text-[var(--wp-text-strong)]'
                      }`}
                    >
                      <span>{cand.label}</span>
                      <span className="font-mono text-[10.5px] opacity-75">
                        {Math.round(cand.confidence * 100)}%
                      </span>
                    </button>
                  )
                })}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-[var(--wp-text-muted)] tabular-nums">
              <span className="text-[var(--wp-text-secondary)]">召回漏斗:</span>
              <span>BM25 ({response.stats.bm25Hits})</span>
              <span className="opacity-40">+</span>
              <span>Vector ({response.stats.vectorHits})</span>
              <span className="opacity-40">+</span>
              <span>星图扩散 ({response.stats.graphHits})</span>
              <span className="opacity-40">→</span>
              <span>RRF 融合 {response.stats.fusedCandidates}</span>
              <span className="opacity-40">→</span>
              <span className="text-[var(--wp-accent-text)]">
                {response.stats.rerankModel} · {response.stats.latencyMs}ms
              </span>
            </div>
          </div>
        )}
      </div>

      {/* 下半部分：左侧重排序列表 + 右侧 Readwise 风格证据阅读器 */}
      <div className="flex min-h-0 flex-1">
        <div className="w-[410px] shrink-0 overflow-y-auto border-r border-[var(--wp-border)] py-1">
          {response?.results.map((item) => {
            const isSelected = activeItem?.chunk.id === item.chunk.id
            const col = collections.find((c) => c.id === item.chunk.collectionId)
            return (
              <button
                key={item.chunk.id}
                onClick={() => setActiveChunkId(item.chunk.id)}
                className={`flex w-full flex-col gap-1.5 border-b border-[var(--wp-border-soft)] px-5 py-3.5 text-left transition ${
                  isSelected ? 'bg-[var(--wp-active)]' : 'hover:bg-[var(--wp-hover)]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="font-mono text-[11px] text-[var(--wp-text-muted)] tabular-nums">
                      #{item.finalRank}
                    </span>
                    <span className="truncate text-[13px] font-medium text-[var(--wp-text-strong)]">
                      {item.chunk.docTitle}
                    </span>
                    <span className="font-mono text-[11px] text-[var(--wp-text-faint)]">
                      · #{String(item.chunk.chunkIndex + 1).padStart(2, '0')}
                    </span>
                  </div>

                  <div className="flex shrink-0 items-center gap-2 tabular-nums">
                    {item.rankDelta !== 0 && (
                      <span
                        title={`原始向量排名 #${item.vectorRank} → 重排后 #${item.finalRank}`}
                        className={`flex items-center font-mono text-[11px] ${
                          item.rankDelta > 0
                            ? 'text-[var(--wp-emerald)]'
                            : 'text-rose-500/85'
                        }`}
                      >
                        {item.rankDelta > 0 ? (
                          <ArrowUpRight className="h-3 w-3" />
                        ) : (
                          <ArrowDownRight className="h-3 w-3" />
                        )}
                        {item.rankDelta > 0 ? `+${item.rankDelta}` : item.rankDelta}
                      </span>
                    )}
                    <span className="rounded bg-[var(--wp-emerald-soft)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--wp-emerald-text)]">
                      Rerank {item.rerankScore.toFixed(2)}
                    </span>
                  </div>
                </div>

                <p className="line-clamp-2 text-[12px] leading-relaxed text-[var(--wp-text-secondary)]">
                  {item.chunk.content.replace(/^#+\s*/gm, '')}
                </p>

                <div className="flex items-center justify-between text-[10.5px] text-[var(--wp-text-muted)] tabular-nums">
                  <span>{col?.name}</span>
                  <span className="font-mono">
                    Vector {item.vectorScore.toFixed(2)} · BM25 {item.bm25Score.toFixed(2)} · Graph{' '}
                    {item.graphScore.toFixed(2)}
                  </span>
                </div>
              </button>
            )
          })}

          {response && response.results.length === 0 && (
            <div className="px-6 py-12 text-center text-[12.5px] text-[var(--wp-text-muted)]">
              未命中符合条件的切片，尝试切换知识集或放宽关键词。
            </div>
          )}
        </div>

        {/* 右侧 Readwise 风格证据阅读器 */}
        <div className="flex min-w-0 flex-1 flex-col">
          {activeItem ? (
            <>
              <div className="flex items-center justify-between border-b border-[var(--wp-border)] px-6 py-2.5 text-[12px]">
                <div className="text-[var(--wp-text-muted)] tabular-nums">
                  重排序后上下文预算 ·{' '}
                  <span className="font-mono text-[var(--wp-text-strong)]">
                    {response?.stats.assembledTokens ?? 0} / {response?.stats.tokenBudget ?? 4000} tokens
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => onOpenDocument(activeItem.chunk.docId)}
                    className="rounded px-2.5 py-1 text-[11.5px] text-[var(--wp-text-secondary)] transition hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
                  >
                    定位原文
                  </button>
                  <button
                    onClick={handleMcpTest}
                    className="flex items-center gap-1.5 rounded border border-[var(--wp-border-strong)] bg-[var(--wp-hover)] px-2.5 py-1 text-[11.5px] text-[var(--wp-text)] transition hover:border-[var(--wp-accent)]/50"
                  >
                    <Send className="h-3 w-3 text-[var(--wp-accent)]" />
                    {mcpSentNotice ? '已写入 MCP 调用流 ✓' : '作为 MCP 自检发送'}
                  </button>
                </div>
              </div>

              <div className="wp-tactile-well flex-1 overflow-y-auto px-6 py-6 md:px-8">
                <div className="wp-paper-sheet mx-auto max-w-3xl rounded-xl px-7 py-6">
                  <div className="mb-2 flex items-center gap-2 font-mono text-[11.5px] text-[var(--wp-text-muted)]">
                    <span>{activeItem.chunk.docPath}</span>
                    <span>·</span>
                    <span>Chunk #{activeItem.chunk.chunkIndex + 1}</span>
                    <span>·</span>
                    <span className="text-[var(--wp-emerald-text)]">
                      Rerank {activeItem.rerankScore.toFixed(3)}
                    </span>
                  </div>

                  <div className="mb-5 flex flex-wrap gap-1.5 border-b border-[var(--wp-border-soft)] pb-4">
                    {activeItem.rerankReasons.map((reason) => (
                      <span
                        key={reason}
                        className="rounded bg-[var(--wp-accent-soft)] px-2 py-0.5 text-[11px] text-[var(--wp-accent-text)]"
                      >
                        {reason}
                      </span>
                    ))}
                  </div>

                  <MarkdownRenderer
                    content={activeItem.chunk.content}
                    onEntityClick={(ent) => {
                      setQuery(ent)
                      setSelectedEntityId(null)
                      executeSearch(ent, null)
                    }}
                  />
                </div>
              </div>
            </>
          ) : (
            <div className="flex h-full items-center justify-center text-[13px] text-[var(--wp-text-muted)]">
              运行检索以查看消歧分析与重排序证据上下文
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
