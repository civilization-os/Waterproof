import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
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
  PanelLeftOpen,
  ChevronRight,
  ChevronDown,
  FolderInput,
  GitPullRequest
} from 'lucide-react'
import type {
  ChunkRecord,
  Collection,
  CreateChangeRequestInput,
  DocumentRecord,
  WorkspaceKind,
  WorkspaceRole
} from '@core/types'
import { MarkdownRenderer } from './MarkdownRenderer'
import { InlineConfirmButton } from './InlineConfirmButton'

interface DocumentsViewProps {
  collections: Collection[]
  documents: DocumentRecord[]
  selectedCollectionId: string | null
  selectedDocId: string | null
  workspaceKind?: WorkspaceKind
  workspaceRole?: WorkspaceRole
  workspaceRevision?: number
  onSelectDoc: (docId: string) => void
  onImportFiles: (collectionId: string, targetFolder?: string) => Promise<void>
  onImportFolder: (collectionId: string, targetFolder?: string) => Promise<void>
  onCreateFolder: (collectionId: string, folderPath: string) => Promise<void>
  onDeleteFolder: (collectionId: string, folderPath: string) => Promise<void>
  onMoveDocument: (docId: string, targetFolderPath: string) => Promise<void>
  onUpsertDoc: (input: {
    collectionId: string
    title: string
    path: string
    content: string
  }) => Promise<void>
  onDeleteDoc: (docId: string) => Promise<void>
  onSubmitContentCr?: (input: CreateChangeRequestInput) => Promise<void>
  onJumpToRag: (query: string) => void
}

type ReaderMode = 'read' | 'edit' | 'chunks' | 'source'

interface FolderTreeNode {
  key: string
  collectionId: string
  name: string
  folderPath: string
  folders: FolderTreeNode[]
  docs: DocumentRecord[]
  totalDocs: number
}

function getDirOfPath(docPath: string): string {
  const norm = docPath.replace(/\\/g, '/')
  const idx = norm.lastIndexOf('/')
  return idx > 0 ? norm.slice(0, idx) : ''
}

function getBaseName(docPath: string): string {
  const norm = docPath.replace(/\\/g, '/')
  const idx = norm.lastIndexOf('/')
  return idx >= 0 ? norm.slice(idx + 1) : norm
}

function buildCollectionTree(
  collection: Collection,
  colDocs: DocumentRecord[],
  includeExplicitFolders: boolean
): FolderTreeNode {
  const root: FolderTreeNode = {
    key: `col:${collection.id}`,
    collectionId: collection.id,
    name: collection.name,
    folderPath: '',
    folders: [],
    docs: [],
    totalDocs: 0
  }

  const folderMap = new Map<string, FolderTreeNode>()
  folderMap.set('', root)

  const ensureFolder = (folderPath: string): FolderTreeNode => {
    const clean = folderPath
      .replace(/\\/g, '/')
      .split('/')
      .filter((s) => s.length > 0 && s !== '.' && s !== '..')
      .join('/')
    if (!clean) return root
    const existing = folderMap.get(clean)
    if (existing) return existing

    const parts = clean.split('/')
    let parent = root
    for (let i = 0; i < parts.length; i++) {
      const subPath = parts.slice(0, i + 1).join('/')
      let node = folderMap.get(subPath)
      if (!node) {
        node = {
          key: `dir:${collection.id}:${subPath}`,
          collectionId: collection.id,
          name: parts[i],
          folderPath: subPath,
          folders: [],
          docs: [],
          totalDocs: 0
        }
        folderMap.set(subPath, node)
        parent.folders.push(node)
      }
      parent = node
    }
    return parent
  }

  if (includeExplicitFolders) {
    for (const f of collection.folders ?? []) {
      ensureFolder(f)
    }
  }

  for (const doc of colDocs) {
    const dir = getDirOfPath(doc.path)
    const target = dir ? ensureFolder(dir) : root
    target.docs.push(doc)
  }

  const finalize = (node: FolderTreeNode): number => {
    node.folders.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
    node.docs.sort((a, b) => a.title.localeCompare(b.title, 'zh-CN'))
    let count = node.docs.length
    for (const child of node.folders) {
      count += finalize(child)
    }
    node.totalDocs = count
    return count
  }

  finalize(root)
  return root
}

function collectAllFolderPathsForCollection(
  collection: Collection | null,
  docs: DocumentRecord[]
): string[] {
  if (!collection) return []
  const set = new Set<string>()
  const addAncestors = (raw: string) => {
    const parts = raw
      .replace(/\\/g, '/')
      .split('/')
      .filter((s) => s.length > 0 && s !== '.' && s !== '..')
    for (let i = 0; i < parts.length; i++) {
      set.add(parts.slice(0, i + 1).join('/'))
    }
  }
  for (const f of collection.folders ?? []) addAncestors(f)
  for (const d of docs) {
    if (d.collectionId !== collection.id) continue
    const dir = getDirOfPath(d.path)
    if (dir) addAncestors(dir)
  }
  return Array.from(set).sort()
}

export const DocumentsView: React.FC<DocumentsViewProps> = ({
  collections,
  documents,
  selectedCollectionId,
  selectedDocId,
  onSelectDoc,
  onImportFiles,
  onImportFolder,
  onCreateFolder,
  onDeleteFolder,
  onMoveDocument,
  onUpsertDoc,
  onDeleteDoc,
  onSubmitContentCr,
  onJumpToRag,
  workspaceKind,
  workspaceRole,
  workspaceRevision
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

  const [collapsedKeys, setCollapsedKeys] = useState<Set<string>>(() => new Set())
  const [selectedFolder, setSelectedFolder] = useState<{
    collectionId: string
    folderPath: string
  } | null>(null)

  const [creatingFolder, setCreatingFolder] = useState<{
    collectionId: string
    parentPath: string
  } | null>(null)
  const [newFolderName, setNewFolderName] = useState('')
  const [confirmDeleteFolderKey, setConfirmDeleteFolderKey] = useState<string | null>(null)

  const [creatingNote, setCreatingNote] = useState(false)
  const [noteCollectionId, setNoteCollectionId] = useState<string>('')
  const [noteFolder, setNoteFolder] = useState('')
  const [noteTitle, setNoteTitle] = useState('')
  const [noteContent, setNoteContent] = useState('')
  const [editDraft, setEditDraft] = useState('')
  const [savingEdit, setSavingEdit] = useState(false)
  const [editNotice, setEditNotice] = useState<string | null>(null)

  useEffect(() => {
    setSelectedFolder(null)
    setCreatingFolder(null)
    setConfirmDeleteFolderKey(null)
  }, [selectedCollectionId])

  useEffect(() => {
    if (!confirmDeleteFolderKey) return
    const timer = setTimeout(() => setConfirmDeleteFolderKey(null), 4500)
    return () => clearTimeout(timer)
  }, [confirmDeleteFolderKey])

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

  const activeDocFolder = activeDoc ? getDirOfPath(activeDoc.path) : ''
  const activeCollectionFolders = useMemo(
    () => collectAllFolderPathsForCollection(activeCollection, documents),
    [activeCollection, documents]
  )

  // 构建多级树状目录结构（单知识集模式直出目录树；全部分卷模式按知识集分组嵌套目录树）
  const collectionTrees = useMemo(() => {
    const hasSearch = Boolean(filterText.trim())
    const visibleCollections = selectedCollectionId
      ? collections.filter((c) => c.id === selectedCollectionId)
      : collections
    return visibleCollections.map((col) => {
      const colDocs = filteredDocs.filter((d) => d.collectionId === col.id)
      return buildCollectionTree(col, colDocs, !hasSearch)
    })
  }, [collections, filteredDocs, selectedCollectionId, filterText])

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
    selectedFolder?.collectionId ??
    selectedCollectionId ??
    activeDoc?.collectionId ??
    collections[0]?.id ??
    'col-auth'

  const targetImportFolder =
    selectedFolder && selectedFolder.collectionId === targetImportCollectionId
      ? selectedFolder.folderPath
      : undefined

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

  const toggleExpandKey = (key: string) => {
    setCollapsedKeys((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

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

  const isTeam = workspaceKind === 'team'
  const canDirectWrite = !isTeam || workspaceRole === 'owner' || workspaceRole === 'admin'
  const canProposeCr = isTeam && Boolean(onSubmitContentCr) && workspaceRole !== 'viewer'
  const isViewer = isTeam && workspaceRole === 'viewer'
  const [crSummary, setCrSummary] = useState('')

  const handleSaveExistingDoc = async () => {
    if (!activeDoc || !editDraft.trim()) return
    if (!canDirectWrite) {
      await handleProposeExistingDoc()
      return
    }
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

  const handleProposeExistingDoc = async () => {
    if (!activeDoc || !editDraft.trim() || !onSubmitContentCr) return
    setSavingEdit(true)
    try {
      await onSubmitContentCr({
        kind: 'content_change',
        title: crSummary.trim() || `修订文档：${activeDoc.title}`,
        description: crSummary.trim() || `提议更新 ${activeDoc.path} 的内容`,
        baseRevision: workspaceRevision,
        operations: [
          {
            type: 'upsert_document',
            docId: activeDoc.id,
            collectionId: activeDoc.collectionId,
            title: activeDoc.title,
            path: activeDoc.path,
            beforeContent: activeDoc.content,
            afterContent: editDraft
          }
        ]
      })
      setCrSummary('')
      setReaderMode('read')
      setEditNotice('已提交内容变更请求 (PR)，等待管理员审阅合并 ✓')
      setTimeout(() => setEditNotice(null), 3500)
    } finally {
      setSavingEdit(false)
    }
  }

  const handleDeleteOrProposeDoc = async (doc: DocumentRecord) => {
    if (canDirectWrite) {
      await onDeleteDoc(doc.id)
      return
    }
    if (!onSubmitContentCr || isViewer) return
    await onSubmitContentCr({
      kind: 'content_change',
      title: `提议删除文档：${doc.title}`,
      description: `成员提议从项目组中移除过期或冗余文档 ${doc.path}`,
      baseRevision: workspaceRevision,
      operations: [
        {
          type: 'delete_document',
          docId: doc.id,
          collectionId: doc.collectionId,
          title: doc.title,
          path: doc.path,
          beforeContent: doc.content
        }
      ]
    })
    setEditNotice('已提交删除文档请求 (PR)，等待管理员审核 ✓')
    setTimeout(() => setEditNotice(null), 3500)
  }

  const openNewNoteComposer = (colId: string, folderPath: string) => {
    setNoteCollectionId(colId)
    setNoteFolder(folderPath)
    setCreatingNote(true)
  }

  const handleSaveNewNote = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!noteTitle.trim() || !noteContent.trim()) return
    const safeName = noteTitle.trim().endsWith('.md')
      ? noteTitle.trim()
      : `${noteTitle.trim()}.md`
    const cleanFolder = noteFolder
      .replace(/\\/g, '/')
      .split('/')
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && s !== '.' && s !== '..')
      .join('/')
    const fullPath = cleanFolder ? `${cleanFolder}/${safeName}` : safeName
    const targetColId = noteCollectionId || targetImportCollectionId

    if (!canDirectWrite && onSubmitContentCr) {
      await onSubmitContentCr({
        kind: 'content_change',
        title: `新建文档：${safeName}`,
        description: `成员提议新增文档 ${fullPath}`,
        baseRevision: workspaceRevision,
        operations: [
          {
            type: 'upsert_document',
            collectionId: targetColId,
            title: safeName,
            path: fullPath,
            beforeContent: '',
            afterContent: noteContent
          }
        ]
      })
      setCreatingNote(false)
      setNoteTitle('')
      setNoteContent('')
      setEditNotice('已提交新建文档变更请求 (PR) ✓')
      setTimeout(() => setEditNotice(null), 3500)
      return
    }

    await onUpsertDoc({
      collectionId: targetColId,
      title: safeName,
      path: fullPath,
      content: noteContent
    })
    setCreatingNote(false)
    setNoteTitle('')
    setNoteContent('')
  }

  const handleCreateFolderSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!creatingFolder || !newFolderName.trim()) return
    const cleanInput = newFolderName
      .replace(/\\/g, '/')
      .split('/')
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && s !== '.' && s !== '..')
      .join('/')
    if (!cleanInput) return
    const fullPath = creatingFolder.parentPath
      ? `${creatingFolder.parentPath}/${cleanInput}`
      : cleanInput
    await onCreateFolder(creatingFolder.collectionId, fullPath)
    setSelectedFolder({ collectionId: creatingFolder.collectionId, folderPath: fullPath })
    setCollapsedKeys((prev) => {
      const next = new Set(prev)
      next.delete(`col:${creatingFolder.collectionId}`)
      if (creatingFolder.parentPath) {
        next.delete(`dir:${creatingFolder.collectionId}:${creatingFolder.parentPath}`)
      }
      return next
    })
    setCreatingFolder(null)
    setNewFolderName('')
  }

  const renderDocItem = (doc: DocumentRecord, depth: number) => {
    const isActive = activeDoc?.id === doc.id
    const col = collections.find((c) => c.id === doc.collectionId)
    const baseName = getBaseName(doc.path)
    return (
      <button
        key={doc.id}
        type="button"
        onClick={() => onSelectDoc(doc.id)}
        style={{ paddingLeft: `${10 + depth * 14}px` }}
        className={`group relative flex w-full items-center justify-between gap-2 rounded-md border py-1.5 pr-2 text-left transition ${
          isActive
            ? 'wp-tactile-card border-[var(--wp-accent)]/55 text-[var(--wp-text-strong)] ring-1 ring-[var(--wp-accent)]/20'
            : 'border-transparent text-[var(--wp-text-secondary)] hover:border-[var(--wp-border)] hover:bg-[var(--wp-elevated)]/70 hover:text-[var(--wp-text-strong)]'
        }`}
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <FileText
            className={`h-3.5 w-3.5 shrink-0 ${
              isActive ? 'text-[var(--wp-accent)]' : 'text-[var(--wp-text-muted)]'
            }`}
          />
          <span className="truncate text-[12.5px] font-medium">
            {doc.title || baseName}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1 font-mono text-[10px] text-[var(--wp-text-faint)] tabular-nums">
          {col && !col.mcpExposed && (
            <span title="隐私知识集，不暴露给 MCP">
              <Lock className="h-2.5 w-2.5 text-[var(--wp-text-muted)]" />
            </span>
          )}
          <span>{(doc.sizeBytes / 1024).toFixed(1)}K</span>
        </div>
      </button>
    )
  }

  const renderFolderNode = (node: FolderTreeNode, depth: number): React.ReactNode => {
    const isSearchActive = Boolean(filterText.trim())
    const isExpanded = isSearchActive || !collapsedKeys.has(node.key)
    const isFolderSelected =
      selectedFolder?.collectionId === node.collectionId &&
      selectedFolder.folderPath === node.folderPath
    const isConfirmingDel = confirmDeleteFolderKey === node.key

    if (isConfirmingDel) {
      return (
        <div
          key={node.key}
          style={{ marginLeft: `${depth * 14}px` }}
          className="my-1 rounded-md border border-rose-500/40 bg-rose-500/10 p-2 text-[11.5px]"
        >
          <div className="truncate font-medium text-[var(--wp-text-strong)]">
            删除文件夹「{node.name}」?
          </div>
          <div className="mt-0.5 text-[10.5px] text-[var(--wp-text-muted)] tabular-nums">
            其下 {node.totalDocs} 篇文档将移入设置废纸篓
          </div>
          <div className="mt-1.5 flex items-center gap-1.5">
            <button
              type="button"
              onClick={async () => {
                await onDeleteFolder(node.collectionId, node.folderPath)
                setConfirmDeleteFolderKey(null)
                if (isFolderSelected) setSelectedFolder(null)
              }}
              className="flex-1 rounded bg-rose-600 px-2 py-0.5 text-[11px] font-medium text-white transition hover:bg-rose-500"
            >
              移入废纸篓
            </button>
            <button
              type="button"
              onClick={() => setConfirmDeleteFolderKey(null)}
              className="rounded border border-[var(--wp-border)] bg-[var(--wp-elevated)] px-2 py-0.5 text-[11px] text-[var(--wp-text-muted)]"
            >
              取消
            </button>
          </div>
        </div>
      )
    }

    return (
      <div key={node.key} className="space-y-0.5">
        <div
          style={{ paddingLeft: `${6 + depth * 14}px` }}
          className={`group flex items-center justify-between rounded-md px-1.5 py-1 text-[12px] transition ${
            isFolderSelected
              ? 'bg-[var(--wp-active)] font-medium text-[var(--wp-text-strong)]'
              : 'text-[var(--wp-text-secondary)] hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]'
          }`}
        >
          <button
            type="button"
            onClick={() => {
              toggleExpandKey(node.key)
              setSelectedFolder({
                collectionId: node.collectionId,
                folderPath: node.folderPath
              })
            }}
            className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
          >
            {isExpanded ? (
              <ChevronDown className="h-3 w-3 shrink-0 text-[var(--wp-text-faint)]" />
            ) : (
              <ChevronRight className="h-3 w-3 shrink-0 text-[var(--wp-text-faint)]" />
            )}
            {isExpanded ? (
              <FolderOpen className="h-3.5 w-3.5 shrink-0 text-[var(--wp-accent)]" />
            ) : (
              <Folder className="h-3.5 w-3.5 shrink-0 text-[var(--wp-text-muted)]" />
            )}
            <span className="truncate font-medium">{node.name}</span>
          </button>

          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                openNewNoteComposer(node.collectionId, node.folderPath)
              }}
              title={`在「${node.folderPath}」中新建笔记`}
              className="rounded p-0.5 text-[var(--wp-text-muted)] opacity-0 transition hover:bg-[var(--wp-elevated)] hover:text-[var(--wp-accent)] group-hover:opacity-100"
            >
              <FilePlus2 className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                setCreatingFolder({
                  collectionId: node.collectionId,
                  parentPath: node.folderPath
                })
                setNewFolderName('')
              }}
              title={`在「${node.folderPath}」下新建子文件夹`}
              className="rounded p-0.5 text-[var(--wp-text-muted)] opacity-0 transition hover:bg-[var(--wp-elevated)] hover:text-[var(--wp-text-strong)] group-hover:opacity-100"
            >
              <FolderPlus className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                setConfirmDeleteFolderKey(node.key)
              }}
              title={`删除文件夹「${node.name}」`}
              className="rounded p-0.5 text-[var(--wp-text-muted)] opacity-0 transition hover:bg-rose-500/15 hover:text-rose-500 group-hover:opacity-100"
            >
              <Trash2 className="h-3 w-3" />
            </button>
            <span className="ml-0.5 rounded bg-[var(--wp-hover)] px-1 py-0.2 font-mono text-[10px] text-[var(--wp-text-faint)] tabular-nums">
              {node.totalDocs}
            </span>
          </div>
        </div>

        {isExpanded && (
          <div className="space-y-0.5">
            {node.folders.map((sub) => renderFolderNode(sub, depth + 1))}
            {node.docs.map((doc) => renderDocItem(doc, depth + 1))}
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 bg-[var(--wp-canvas)]">
      {/* 左侧多级目录树卷宗抽屉（窄屏可折叠以释放阅读空间） */}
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

          <div className="flex items-center justify-between border-b border-[var(--wp-border-soft)] bg-[var(--wp-sub)] px-2.5 py-1.5 text-[11px] text-[var(--wp-text-muted)]">
            <span className="font-mono tabular-nums">{filteredDocs.length} 卷文档</span>
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={() => onImportFiles(targetImportCollectionId, targetImportFolder)}
                title={
                  targetImportFolder
                    ? `导入文件到「${targetImportFolder}」`
                    : '导入本地文件'
                }
                className="rounded px-1.5 py-0.5 text-[var(--wp-text-secondary)] transition hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
              >
                导入文件
              </button>
              <button
                type="button"
                onClick={() => onImportFolder(targetImportCollectionId, targetImportFolder)}
                title={
                  targetImportFolder
                    ? `导入本地目录树到「${targetImportFolder}」`
                    : '索引本地目录（保留多级文件夹结构）'
                }
                className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[var(--wp-text-secondary)] transition hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
              >
                <FolderUp className="h-3 w-3" />
                目录
              </button>
              <button
                type="button"
                onClick={() => {
                  setCreatingFolder({
                    collectionId: targetImportCollectionId,
                    parentPath: targetImportFolder ?? ''
                  })
                  setNewFolderName('')
                }}
                title="新建文件夹（支持 a/b 多级路径）"
                className="rounded p-1 text-[var(--wp-text-secondary)] transition hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
              >
                <FolderPlus className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() =>
                  openNewNoteComposer(targetImportCollectionId, targetImportFolder ?? '')
                }
                title="新建 Markdown 笔记"
                className="rounded p-1 text-[var(--wp-accent)] transition hover:bg-[var(--wp-accent-soft)]"
              >
                <FilePlus2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {creatingFolder && (
            <form
              onSubmit={handleCreateFolderSubmit}
              className="border-b border-[var(--wp-border)] bg-[var(--wp-elevated)] px-2.5 py-2"
            >
              <div className="mb-1 flex items-center justify-between text-[10.5px] text-[var(--wp-text-muted)]">
                <span className="truncate">
                  {creatingFolder.parentPath
                    ? `在「${creatingFolder.parentPath}」下新建子文件夹`
                    : '新建文件夹（支持多级如 api/v2）'}
                </span>
                <button
                  type="button"
                  onClick={() => setCreatingFolder(null)}
                  className="text-[var(--wp-text-faint)] hover:text-[var(--wp-text-strong)]"
                >
                  取消
                </button>
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  placeholder="文件夹名（如 oauth2/flows）"
                  autoFocus
                  className="min-w-0 flex-1 rounded border border-[var(--wp-accent)]/40 bg-[var(--wp-canvas)] px-2 py-1 text-[11.5px] text-[var(--wp-text-strong)] outline-none"
                />
                <button
                  type="submit"
                  className="shrink-0 rounded bg-[var(--wp-accent)] px-2 py-1 text-[11px] font-medium text-[var(--wp-accent-ink)]"
                >
                  创建
                </button>
              </div>
            </form>
          )}

          <div className="flex-1 space-y-1.5 overflow-y-auto p-2">
            {selectedCollectionId ? (
              collectionTrees[0] ? (
                <div className="space-y-0.5">
                  {collectionTrees[0].folders.map((folder) => renderFolderNode(folder, 0))}
                  {collectionTrees[0].docs.map((doc) => renderDocItem(doc, 0))}
                </div>
              ) : null
            ) : (
              collectionTrees.map((colTree) => {
                const colMeta = collections.find((c) => c.id === colTree.collectionId)
                const isSearchActive = Boolean(filterText.trim())
                if (isSearchActive && colTree.totalDocs === 0) return null
                const isColExpanded = isSearchActive || !collapsedKeys.has(colTree.key)

                return (
                  <div key={colTree.key} className="space-y-0.5">
                    <button
                      type="button"
                      onClick={() => toggleExpandKey(colTree.key)}
                      className="flex w-full items-center justify-between rounded-md px-1.5 py-1 text-left text-[11.5px] font-medium text-[var(--wp-text-muted)] transition hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        {isColExpanded ? (
                          <ChevronDown className="h-3 w-3 shrink-0" />
                        ) : (
                          <ChevronRight className="h-3 w-3 shrink-0" />
                        )}
                        <span
                          className="h-2.5 w-[3px] shrink-0 rounded-full"
                          style={{ backgroundColor: colMeta?.color ?? 'var(--wp-accent)' }}
                        />
                        <span className="truncate">{colTree.name}</span>
                      </span>
                      <span className="font-mono text-[10px] text-[var(--wp-text-faint)] tabular-nums">
                        {colTree.totalDocs}
                      </span>
                    </button>

                    {isColExpanded && (
                      <div className="space-y-0.5">
                        {colTree.folders.map((folder) => renderFolderNode(folder, 1))}
                        {colTree.docs.map((doc) => renderDocItem(doc, 1))}
                      </div>
                    )}
                  </div>
                )
              })
            )}

            {filteredDocs.length === 0 && collectionTrees.every((t) => t.folders.length === 0) && (
              <div className="px-4 py-10 text-center text-[12px] text-[var(--wp-text-muted)]">
                当前视图暂无文档，可点击上方“新建文件夹”、“导入文件”或“目录”建立分层知识库。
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
                {canDirectWrite
                  ? '新建本地知识笔记（支持公式 / Mermaid 图表 / 表格）'
                  : '起草新建文档提案（将作为内容变更 PR 提交管理员审核）'}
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
                  {canDirectWrite ? '保存并切片索引' : '提交新建文档请求 (PR)'}
                </button>
              </div>
            </div>
            <div className="mb-3 grid grid-cols-1 gap-3 border-b border-[var(--wp-border)] pb-2.5 sm:grid-cols-2">
              <input
                type="text"
                value={noteTitle}
                onChange={(e) => setNoteTitle(e.target.value)}
                placeholder="文件名（例如：rag-rerank-notes.md）"
                className="bg-transparent text-[14.5px] font-medium text-[var(--wp-text-strong)] placeholder-[var(--wp-text-faint)] outline-none"
              />
              <input
                type="text"
                value={noteFolder}
                onChange={(e) => setNoteFolder(e.target.value)}
                placeholder="所属目录路径（留空为根目录，如 auth/oauth2）"
                className="rounded border border-[var(--wp-border)] bg-[var(--wp-sub)] px-2.5 py-1 font-mono text-[12px] text-[var(--wp-text)] placeholder-[var(--wp-text-faint)] outline-none focus:border-[var(--wp-accent)]"
              />
            </div>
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

                {/* 快速移动文档所属目录 */}
                <label
                  title="移动文档到其他目录"
                  className="ml-1 flex items-center gap-1 rounded border border-[var(--wp-border)] bg-[var(--wp-sub)] px-1.5 py-0.5 text-[11px] text-[var(--wp-text-muted)]"
                >
                  <FolderInput className="h-3 w-3 text-[var(--wp-accent)]" />
                  <select
                    aria-label="移动文档目录"
                    value={activeDocFolder}
                    onChange={(e) => onMoveDocument(activeDoc.id, e.target.value)}
                    className="max-w-[140px] cursor-pointer bg-transparent font-mono text-[11px] text-[var(--wp-text-secondary)] outline-none"
                  >
                    <option value="">根目录 (/)</option>
                    {activeCollectionFolders.map((fp) => (
                      <option key={fp} value={fp}>
                        {fp}/
                      </option>
                    ))}
                  </select>
                </label>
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
                {!isViewer && (
                  <InlineConfirmButton
                    key={activeDoc.id}
                    compact
                    variant="muted"
                    title={canDirectWrite ? '删除文档（移入废纸篓）' : '提议删除文档（生成 PR）'}
                    confirmLabel={canDirectWrite ? '确认删除' : '提交删除 PR'}
                    icon={<Trash2 className="h-3.5 w-3.5" />}
                    onConfirm={() => handleDeleteOrProposeDoc(activeDoc)}
                  />
                )}
              </div>
            </div>

            {/* 书桌纸张阅读主区 */}
            {readerMode === 'edit' ? (
              <div className="wp-tactile-well flex min-h-0 flex-1 flex-col p-5">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 font-mono text-[11.5px] text-[var(--wp-text-muted)]">
                    {isViewer ? (
                      <span className="text-amber-400">
                        只读成员（Viewer）不可修改文档，可在 RAG 检索页提交效果不佳反馈
                      </span>
                    ) : canDirectWrite ? (
                      <span>原地编辑 · 可直接保存生效，也可作为变更 PR 交团队审阅</span>
                    ) : (
                      <span className="text-amber-400">
                        提案模式（Member）· 保存后将生成带行级 Diff 的变更请求 (PR) 供管理员合并
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {canProposeCr && (
                      <input
                        type="text"
                        value={crSummary}
                        onChange={(e) => setCrSummary(e.target.value)}
                        placeholder="变更说明（提 PR 时可选）"
                        className="w-48 rounded-md border border-[var(--wp-border)] bg-[var(--wp-input)] px-2.5 py-1 text-[11.5px] text-[var(--wp-text-strong)] outline-none focus:border-[var(--wp-accent)]"
                      />
                    )}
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
                    {canProposeCr && canDirectWrite && (
                      <button
                        type="button"
                        disabled={savingEdit || !editDraft.trim()}
                        onClick={handleProposeExistingDoc}
                        className="flex items-center gap-1.5 rounded-md border border-[var(--wp-accent)]/40 bg-[var(--wp-accent-soft)] px-2.5 py-1 text-[12px] font-medium text-[var(--wp-accent-text)] transition hover:opacity-90 disabled:opacity-50"
                      >
                        <GitPullRequest className="h-3.5 w-3.5" />
                        <span>提交 PR 审阅</span>
                      </button>
                    )}
                    {!isViewer && (
                      <button
                        type="button"
                        disabled={savingEdit || !editDraft.trim()}
                        onClick={handleSaveExistingDoc}
                        className="flex items-center gap-1.5 rounded-md bg-[var(--wp-accent)] px-3 py-1 text-[12px] font-medium text-[var(--wp-accent-ink)] transition hover:opacity-90 disabled:opacity-50"
                      >
                        {canDirectWrite ? (
                          <Save className="h-3.5 w-3.5" />
                        ) : (
                          <GitPullRequest className="h-3.5 w-3.5" />
                        )}
                        {savingEdit
                          ? canDirectWrite
                            ? '索引中...'
                            : '提交中...'
                          : canDirectWrite
                            ? '保存并重建索引'
                            : '提交变更请求 (PR)'}
                      </button>
                    )}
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
