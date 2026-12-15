import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  FileText,
  FolderUp,
  FilePlus2,
  Trash2,
  Lock,
  Sparkles,
  Search,
  BookOpen,
  Layers,
  Code2,
  ListTree,
  Pencil,
  Save,
  PanelLeftClose,
  PanelLeftOpen
} from 'lucide-react'
import type { ChunkRecord, Collection, DocumentRecord } from '@core/types'
import { MarkdownRenderer } from './MarkdownRenderer'
import { InlineConfirmButton } from './InlineConfirmButton'

interface DocumentsViewProps {
  collections: Collection[]
  documents: DocumentRecord[]
  selectedCollectionId: string | null
  selectedDocId: string | null
  onSelectDoc: (docId: string) => void
  onImportFiles: (collectionId: string) => Promise<void>
  onImportFolder: (collectionId: string) => Promise<void>
  onUpsertDoc: (input: {
    collectionId: string
    title: string
    path: string
    content: string
  }) => Promise<void>
  onDeleteDoc: (docId: string) => Promise<void>
  onJumpToRag: (query: string) => void
}

type ReaderMode = 'read' | 'edit' | 'chunks' | 'source'

export const DocumentsView: React.FC<DocumentsViewProps> = ({
  collections,
  documents,
  selectedCollectionId,
  selectedDocId,
  onSelectDoc,
  onImportFiles,
  onImportFolder,
  onUpsertDoc,
  onDeleteDoc,
  onJumpToRag
}) => {
  const [filterText, setFilterText] = useState('')
  const [chunks, setChunks] = useState<ChunkRecord[]>([])
  const [activeChunkId, setActiveChunkId] = useState<string | null>(null)
  const [readerMode, setReaderMode] = useState<ReaderMode>('read')
  const [showToc, setShowToc] = useState(true)
  const [docListCollapsed, setDocListCollapsed] = useState(false)
  const [activeHeadingIdx, setActiveHeadingIdx] = useState(0)
  const scrollContainerRef = useRef<HTMLDivElement | null>(null)
  const paperRef = useRef<HTMLDivElement | null>(null)
  const [creatingNote, setCreatingNote] = useState(false)
  const [noteTitle, setNoteTitle] = useState('')
  const [noteContent, setNoteContent] = useState('')
  const [editDraft, setEditDraft] = useState('')
  const [savingEdit, setSavingEdit] = useState(false)
  const [editNotice, setEditNotice] = useState<string | null>(null)

  const filteredDocs = useMemo(() => {
    const q = filterText.trim().toLowerCase()
    return documents
      .filter((d) => !selectedCollectionId || d.collectionId === selectedCollectionId)
      .filter(
        (d) =>
          !q ||
          d.title.toLowerCase().includes(q) ||
          d.path.toLowerCase().includes(q) ||
          d.entities.some((e) => e.toLowerCase().includes(q))
      )
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }, [documents, selectedCollectionId, filterText])

  const activeDoc = useMemo(
    () => filteredDocs.find((d) => d.id === selectedDocId) ?? filteredDocs[0] ?? null,
    [filteredDocs, selectedDocId]
  )

  const activeCollection = useMemo(
    () => collections.find((c) => c.id === activeDoc?.collectionId) ?? null,
    [collections, activeDoc]
  )

  // 提取 Markdown 标题大纲（避开代码块）
  const headings = useMemo(() => {
    if (!activeDoc) return []
    const lines = activeDoc.content.split(/\r?\n/)
    let inFence = false
    const list: Array<{ level: number; text: string; line: number }> = []
    lines.forEach((line, idx) => {
      if (/^\s*```/.test(line)) {
        inFence = !inFence
        return
      }
      if (inFence) return
      const m = line.match(/^(#{1,3})\s+(.+)$/)
      if (m) {
        list.push({ level: m[1].length, text: m[2].trim(), line: idx + 1 })
      }
    })
    return list
  }, [activeDoc])

  const targetImportCollectionId =
    selectedCollectionId ?? collections[0]?.id ?? 'col-auth'

  useEffect(() => {
    let cancelled = false
    if (!activeDoc) {
      setChunks([])
      setEditDraft('')
      return
    }
    setEditDraft(activeDoc.content)
    setActiveHeadingIdx(0)
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0
    }
    window.waterproof.kb.getDocChunks(activeDoc.id).then((list) => {
      if (!cancelled) {
        const sorted = [...list].sort((a, b) => a.chunkIndex - b.chunkIndex)
        setChunks(sorted)
        setActiveChunkId(sorted[0]?.id ?? null)
      }
    })
    return () => {
      cancelled = true
    }
  }, [activeDoc?.id, activeDoc?.updatedAt])

  const scrollToHeading = (index: number) => {
    const container = scrollContainerRef.current
    const paper = paperRef.current
    if (!container || !paper) return
    const headingEls = Array.from(
      paper.querySelectorAll<HTMLElement>('[data-wp-heading="true"]')
    )
    const targetText = headings[index]?.text?.replace(/[`*_~\[\]]/g, '').trim() ?? ''
    const el =
      headingEls[index] ??
      headingEls.find((node) => node.textContent?.trim() === targetText)
    if (!el) return
    setActiveHeadingIdx(index)
    const containerRect = container.getBoundingClientRect()
    const elRect = el.getBoundingClientRect()
    const nextTop = container.scrollTop + (elRect.top - containerRect.top) - 20
    container.scrollTo({ top: Math.max(0, nextTop), behavior: 'smooth' })
  }

  const handleReaderScroll = () => {
    const container = scrollContainerRef.current
    const paper = paperRef.current
    if (!container || !paper || readerMode !== 'read') return
    const headingEls = Array.from(
      paper.querySelectorAll<HTMLElement>('[data-wp-heading="true"]')
    )
    if (headingEls.length === 0) return
    const containerTop = container.getBoundingClientRect().top
    let current = 0
    for (let i = 0; i < headingEls.length; i++) {
      const offset = headingEls[i].getBoundingClientRect().top - containerTop
      if (offset <= 96) {
        current = i
      } else {
        break
      }
    }
    setActiveHeadingIdx(current)
  }

  const handleSaveExistingDoc = async () => {
    if (!activeDoc || !editDraft.trim()) return
    setSavingEdit(true)
    try {
      await onUpsertDoc({
        collectionId: activeDoc.collectionId,
        title: activeDoc.title,
        path: activeDoc.path,
        content: editDraft
      })
      setReaderMode('read')
      setEditNotice('已保存并完成重新切片与向量对齐 ✓')
      setTimeout(() => setEditNotice(null), 2600)
    } finally {
      setSavingEdit(false)
    }
  }

  const handleSaveNewNote = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!noteTitle.trim() || !noteContent.trim()) return
    const safeName = noteTitle.trim().endsWith('.md')
      ? noteTitle.trim()
      : `${noteTitle.trim()}.md`
    await onUpsertDoc({
      collectionId: targetImportCollectionId,
      title: safeName,
      path: `notes/${safeName}`,
      content: noteContent
    })
    setCreatingNote(false)
    setNoteTitle('')
    setNoteContent('')
  }

  return (
    <div className="flex h-full min-h-0 bg-[var(--wp-canvas)]">
      {/* 左侧书架索引抽屉（窄屏可折叠以释放阅读空间） */}
      {!docListCollapsed && (
      <div className="wp-tactile-well flex w-[280px] shrink-0 flex-col border-r border-[var(--wp-border)]">
        <div className="flex items-center gap-2 border-b border-[var(--wp-border)] bg-[var(--wp-elevated)] px-3 py-2.5">
          <Search className="h-3.5 w-3.5 shrink-0 text-[var(--wp-text-muted)]" />
          <input
            type="text"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder="筛选卷宗、路径或实体..."
            className="w-full bg-transparent text-[12.5px] text-[var(--wp-text-strong)] placeholder-[var(--wp-text-faint)] outline-none"
          />
          <button
            type="button"
            onClick={() => setDocListCollapsed(true)}
            title="收起卷宗列表以专注阅读"
            className="rounded p-0.5 text-[var(--wp-text-muted)] transition hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
          >
            <PanelLeftClose className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="flex items-center justify-between border-b border-[var(--wp-border-soft)] bg-[var(--wp-sub)] px-3 py-1.5 text-[11px] text-[var(--wp-text-muted)]">
          <span className="font-mono tabular-nums">{filteredDocs.length} 卷文档</span>
          <div className="flex items-center gap-1">
            <button
              onClick={() => onImportFiles(targetImportCollectionId)}
              title="导入本地文件"
              className="rounded px-1.5 py-0.5 text-[var(--wp-text-secondary)] transition hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
            >
              导入文件
            </button>
            <button
              onClick={() => onImportFolder(targetImportCollectionId)}
              title="索引本地目录"
              className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[var(--wp-text-secondary)] transition hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
            >
              <FolderUp className="h-3 w-3" />
              目录
            </button>
            <button
              onClick={() => setCreatingNote(true)}
              title="新建 Markdown 笔记"
              className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[var(--wp-accent)] transition hover:bg-[var(--wp-accent-soft)]"
            >
              <FilePlus2 className="h-3 w-3" />
            </button>
          </div>
        </div>

        <div className="flex-1 space-y-1.5 overflow-y-auto p-2.5">
          {filteredDocs.map((doc) => {
            const isActive = activeDoc?.id === doc.id
            const col = collections.find((c) => c.id === doc.collectionId)
            return (
              <button
                key={doc.id}
                onClick={() => onSelectDoc(doc.id)}
                className={`group relative flex w-full flex-col gap-1 overflow-hidden rounded-lg border px-3 py-2.5 text-left transition ${
                  isActive
                    ? 'wp-tactile-card border-[var(--wp-accent)]/60 ring-1 ring-[var(--wp-accent)]/25'
                    : 'border-transparent bg-[var(--wp-elevated)]/60 hover:border-[var(--wp-border)] hover:bg-[var(--wp-elevated)]'
                }`}
              >
                <span
                  className="absolute inset-y-2 left-0 w-[3px] rounded-r-full"
                  style={{ backgroundColor: col?.color ?? 'var(--wp-accent)' }}
                />
                <div className="flex items-center justify-between gap-2 pl-1">
                  <div className="flex min-w-0 items-center gap-2">
                    <FileText
                      className={`h-3.5 w-3.5 shrink-0 ${
                        isActive ? 'text-[var(--wp-accent)]' : 'text-[var(--wp-text-muted)]'
                      }`}
                    />
                    <span
                      className={`truncate text-[13px] font-medium ${
                        isActive ? 'text-[var(--wp-text-strong)]' : 'text-[var(--wp-text)]'
                      }`}
                    >
                      {doc.title}
                    </span>
                  </div>
                  {col && !col.mcpExposed && (
                    <span title="隐私知识集，不暴露给 MCP" className="shrink-0">
                      <Lock className="h-3 w-3 text-[var(--wp-text-muted)]" />
                    </span>
                  )}
                </div>
                <div className="flex items-center justify-between pl-6 text-[10.5px] text-[var(--wp-text-muted)] tabular-nums">
                  <span className="truncate font-mono">{doc.path}</span>
                  <span className="shrink-0 rounded bg-[var(--wp-hover)] px-1 py-0.2 font-mono">
                    {(doc.sizeBytes / 1024).toFixed(1)} KB
                  </span>
                </div>
              </button>
            )
          })}

          {filteredDocs.length === 0 && (
            <div className="px-4 py-10 text-center text-[12px] text-[var(--wp-text-muted)]">
              当前视图暂无文档，可点击上方“导入文件”或“目录”建立本地索引。
            </div>
          )}
        </div>
      </div>
      )}

      {/* 右侧富文本阅读器（阅读视图 / 切片对照 / 源码） */}
      <div className="flex min-w-0 flex-1 flex-col">
        {creatingNote ? (
          <form onSubmit={handleSaveNewNote} className="flex h-full flex-col p-6">
            <div className="mb-4 flex items-center justify-between">
              <div className="text-[14px] font-medium text-[var(--wp-text-strong)]">
                新建本地知识笔记（支持公式 / Mermaid 图表 / 表格）
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCreatingNote(false)}
                  className="rounded-md px-2.5 py-1 text-[12px] text-[var(--wp-text-muted)] hover:bg-[var(--wp-hover)]"
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="rounded-md bg-[var(--wp-accent)] px-3 py-1 text-[12px] font-medium text-[var(--wp-accent-ink)] hover:opacity-90"
                >
                  保存并切片索引
                </button>
              </div>
            </div>
            <input
              type="text"
              value={noteTitle}
              onChange={(e) => setNoteTitle(e.target.value)}
              placeholder="文件名（例如：rag-rerank-notes.md）"
              className="mb-3 border-b border-[var(--wp-border)] bg-transparent pb-2 text-[15px] font-medium text-[var(--wp-text-strong)] placeholder-[var(--wp-text-faint)] outline-none"
            />
            <div className="grid min-h-0 flex-1 grid-cols-2 gap-6">
              <textarea
                value={noteContent}
                onChange={(e) => setNoteContent(e.target.value)}
                placeholder="# 标题&#10;&#10;支持 LaTeX 公式 $$E=mc^2$$、```mermaid 图表、表格与 [[双链实体]]..."
                className="resize-none border-r border-[var(--wp-border)] bg-transparent pr-4 font-mono text-[13px] leading-6 text-[var(--wp-text)] placeholder-[var(--wp-text-faint)] outline-none"
              />
              <div className="overflow-y-auto pr-2">
                {noteContent.trim() ? (
                  <MarkdownRenderer content={noteContent} onEntityClick={onJumpToRag} />
                ) : (
                  <div className="text-[12.5px] text-[var(--wp-text-faint)]">
                    右侧实时预览区（公式、Mermaid 图表与代码高亮将在此渲染）
                  </div>
                )}
              </div>
            </div>
          </form>
        ) : activeDoc ? (
          <>
            {/* 顶部工具与模式切换栏 */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--wp-border)] px-6 py-2">
              <div className="flex min-w-0 items-center gap-2 text-[12px] text-[var(--wp-text-muted)]">
                <button
                  type="button"
                  onClick={() => setDocListCollapsed((v) => !v)}
                  title={docListCollapsed ? '展开卷宗列表' : '收起卷宗列表'}
                  className="rounded p-1 text-[var(--wp-text-muted)] transition hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
                >
                  {docListCollapsed ? (
                    <PanelLeftOpen className="h-3.5 w-3.5 text-[var(--wp-accent)]" />
                  ) : (
                    <PanelLeftClose className="h-3.5 w-3.5" />
                  )}
                </button>
                <span>{activeCollection?.name ?? '未分类'}</span>
                <span className="opacity-40">/</span>
                <span className="truncate font-mono text-[var(--wp-text-secondary)]">
                  {activeDoc.path}
                </span>
              </div>

              <div className="flex items-center gap-2">
                {editNotice && (
                  <span className="text-[11.5px] text-[var(--wp-emerald-text)]">
                    {editNotice}
                  </span>
                )}

                {/* 四态阅读模式切换 */}
                <div className="flex rounded-md border border-[var(--wp-border)] bg-[var(--wp-sub)] p-0.5 text-[11px]">
                  {(
                    [
                      { key: 'read', label: '阅读', icon: <BookOpen className="h-3 w-3" /> },
                      { key: 'edit', label: '编辑', icon: <Pencil className="h-3 w-3" /> },
                      {
                        key: 'chunks',
                        label: `切片 (${chunks.length})`,
                        icon: <Layers className="h-3 w-3" />
                      },
                      { key: 'source', label: '源码', icon: <Code2 className="h-3 w-3" /> }
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.key}
                      onClick={() => {
                        if (m.key === 'edit') setEditDraft(activeDoc.content)
                        setReaderMode(m.key)
                      }}
                      className={`flex items-center gap-1 rounded px-2 py-0.5 transition tabular-nums ${
                        readerMode === m.key
                          ? 'bg-[var(--wp-active)] font-medium text-[var(--wp-text-strong)]'
                          : 'text-[var(--wp-text-muted)] hover:text-[var(--wp-text-strong)]'
                      }`}
                    >
                      {m.icon}
                      <span>{m.label}</span>
                    </button>
                  ))}
                </div>

                {readerMode === 'read' && headings.length > 1 && (
                  <button
                    onClick={() => setShowToc((v) => !v)}
                    title="显示/隐藏文档大纲"
                    className={`rounded p-1 transition ${
                      showToc
                        ? 'bg-[var(--wp-active)] text-[var(--wp-text-strong)]'
                        : 'text-[var(--wp-text-muted)] hover:bg-[var(--wp-hover)]'
                    }`}
                  >
                    <ListTree className="h-3.5 w-3.5" />
                  </button>
                )}

                <button
                  onClick={() => onJumpToRag(activeDoc.entities[0] || activeDoc.title)}
                  className="flex items-center gap-1 rounded px-2 py-1 text-[11.5px] text-[var(--wp-accent-text)] transition hover:bg-[var(--wp-accent-soft)]"
                >
                  <Sparkles className="h-3 w-3" />
                  RAG 验证
                </button>
                <InlineConfirmButton
                  key={activeDoc.id}
                  compact
                  variant="muted"
                  title="删除文档"
                  confirmLabel="确认删除"
                  icon={<Trash2 className="h-3.5 w-3.5" />}
                  onConfirm={() => onDeleteDoc(activeDoc.id)}
                />
              </div>
            </div>

            {/* 书桌纸张阅读主区 */}
            {readerMode === 'edit' ? (
              <div className="wp-tactile-well flex min-h-0 flex-1 flex-col p-5">
                <div className="mb-3 flex items-center justify-between">
                  <div className="font-mono text-[11.5px] text-[var(--wp-text-muted)]">
                    原地编辑 · 保存后将自动重新切片、抽取实体并对齐 512d 向量
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setEditDraft(activeDoc.content)
                        setReaderMode('read')
                      }}
                      className="rounded-md border border-[var(--wp-border)] bg-[var(--wp-elevated)] px-2.5 py-1 text-[12px] text-[var(--wp-text-muted)] transition hover:text-[var(--wp-text-strong)]"
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      disabled={savingEdit || !editDraft.trim()}
                      onClick={handleSaveExistingDoc}
                      className="flex items-center gap-1.5 rounded-md bg-[var(--wp-accent)] px-3 py-1 text-[12px] font-medium text-[var(--wp-accent-ink)] transition hover:opacity-90 disabled:opacity-50"
                    >
                      <Save className="h-3.5 w-3.5" />
                      {savingEdit ? '索引中...' : '保存并重建索引'}
                    </button>
                  </div>
                </div>
                <div className="grid min-h-0 flex-1 grid-cols-2 gap-5">
                  <textarea
                    value={editDraft}
                    onChange={(e) => setEditDraft(e.target.value)}
                    className="wp-tactile-card resize-none rounded-xl p-4 font-mono text-[13px] leading-6 text-[var(--wp-text)] outline-none focus:border-[var(--wp-accent)]"
                  />
                  <div className="wp-paper-sheet overflow-y-auto rounded-xl px-7 py-6">
                    <MarkdownRenderer content={editDraft} onEntityClick={onJumpToRag} />
                  </div>
                </div>
              </div>
            ) : (
            <div className="wp-tactile-well flex min-h-0 flex-1">
              <div
                ref={scrollContainerRef}
                onScroll={handleReaderScroll}
                className="flex-1 overflow-y-auto px-6 py-6 md:px-10"
              >
                <div
                  ref={paperRef}
                  className="wp-paper-sheet mx-auto max-w-4xl rounded-xl px-7 py-7 md:px-10 md:py-8"
                >
                  {/* 识别实体条与纸张页眉 */}
                  <div className="mb-6 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--wp-border)] pb-4">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] font-medium text-[var(--wp-text-muted)]">
                        关联实体:
                      </span>
                      {activeDoc.entities.length > 0 ? (
                        activeDoc.entities.map((ent) => (
                          <button
                            key={ent}
                            onClick={() => onJumpToRag(ent)}
                            className="rounded-md border border-[var(--wp-border)] bg-[var(--wp-sub)] px-2 py-0.5 text-[11px] text-[var(--wp-text-secondary)] transition hover:border-[var(--wp-accent)]/40 hover:bg-[var(--wp-accent-soft)] hover:text-[var(--wp-accent-text)]"
                          >
                            {ent}
                          </button>
                        ))
                      ) : (
                        <span className="text-[11px] text-[var(--wp-text-faint)]">纯文本索引</span>
                      )}
                    </div>

                    <div className="font-mono text-[10.5px] text-[var(--wp-text-faint)] tabular-nums">
                      {chunks.length} CHUNKS · {(activeDoc.sizeBytes / 1024).toFixed(1)} KB
                    </div>
                  </div>

                  {readerMode === 'read' && (
                    <MarkdownRenderer
                      content={activeDoc.content}
                      onEntityClick={onJumpToRag}
                    />
                  )}

                  {readerMode === 'chunks' && (
                    <div className="space-y-3.5">
                      {chunks.map((chunk) => {
                        const isChunkSelected = activeChunkId === chunk.id
                        return (
                          <div
                            key={chunk.id}
                            onClick={() => setActiveChunkId(chunk.id)}
                            className={`wp-tactile-card group relative grid cursor-pointer grid-cols-[1fr_116px] gap-5 rounded-xl px-4 py-3.5 transition ${
                              isChunkSelected
                                ? 'border-[var(--wp-accent)]/60 ring-1 ring-[var(--wp-accent)]/25'
                                : 'hover:border-[var(--wp-border-strong)]'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="mb-1.5 font-mono text-[11px] text-[var(--wp-accent)]">
                                {chunk.headingPath.join(' › ')}
                              </div>
                              <MarkdownRenderer
                                content={chunk.content}
                                onEntityClick={onJumpToRag}
                                compact
                              />
                            </div>

                            <div
                              className={`flex flex-col justify-between border-l-2 pl-3 font-mono text-[11px] tabular-nums transition ${
                                isChunkSelected
                                  ? 'border-[var(--wp-accent)] text-[var(--wp-accent-text)]'
                                  : 'border-[var(--wp-border-strong)] text-[var(--wp-text-muted)]'
                              }`}
                            >
                              <div>
                                <div className="font-semibold">
                                  CARD #{String(chunk.chunkIndex + 1).padStart(2, '0')}
                                </div>
                                <div className="mt-0.5 text-[var(--wp-text-muted)]">
                                  {chunk.tokenCount} tokens
                                </div>
                              </div>
                              <div className="text-[10px] text-[var(--wp-text-faint)]">
                                L{chunk.startLine}–{chunk.endLine}
                              </div>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}

                  {readerMode === 'source' && (
                    <pre className="overflow-x-auto rounded-lg border border-[var(--wp-border)] bg-[var(--wp-code-bg)] p-4 font-mono text-[12.5px] leading-6 text-[var(--wp-text)]">
                      {activeDoc.content}
                    </pre>
                  )}
                </div>
              </div>

              {/* 右侧书签式大纲 TOC（可点击跳转 + 滚动位置自动高亮） */}
              {readerMode === 'read' && showToc && headings.length > 1 && (
                <aside className="hidden w-[215px] shrink-0 overflow-y-auto border-l border-[var(--wp-border)] bg-[var(--wp-elevated)]/70 px-3.5 py-6 lg:block">
                  <div className="mb-3 flex items-center gap-1.5 px-1 font-mono text-[10.5px] font-medium tracking-wider text-[var(--wp-text-faint)]">
                    <span className="h-1.5 w-1.5 rounded-full bg-[var(--wp-accent)]" />
                    PAGE INDEX
                  </div>
                  <nav aria-label="文档大纲导航" className="space-y-0.5 border-l border-[var(--wp-border)] pl-2">
                    {headings.map((h, i) => {
                      const isActive = activeHeadingIdx === i
                      return (
                        <button
                          key={`${h.line}-${i}`}
                          type="button"
                          onClick={() => scrollToHeading(i)}
                          style={{ paddingLeft: `${6 + (h.level - 1) * 9}px` }}
                          className={`relative block w-full truncate rounded-r py-1 pr-1.5 text-left text-[11.5px] transition ${
                            isActive
                              ? 'bg-[var(--wp-accent-soft)] font-medium text-[var(--wp-accent-text)]'
                              : 'text-[var(--wp-text-muted)] hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]'
                          }`}
                          title={h.text}
                        >
                          {isActive && (
                            <span className="absolute -left-[9px] top-1.5 bottom-1.5 w-[2px] rounded-full bg-[var(--wp-accent)]" />
                          )}
                          {h.text}
                        </button>
                      )
                    })}
                  </nav>
                </aside>
              )}
            </div>
            )}
          </>
        ) : (
          <div className="flex h-full items-center justify-center text-[13px] text-[var(--wp-text-muted)]">
            选择左侧文档以开始富文本阅读（支持公式、图表与切片对照）
          </div>
        )}
      </div>
    </div>
  )
}
