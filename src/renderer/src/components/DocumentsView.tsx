import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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
  ChevronUp,
  FolderInput,
  GitPullRequest,
  History,
  GitCompare,
  Columns2,
  AlignLeft,
  Maximize2,
  Minimize2,
  ChevronsUpDown,
  Bold,
  Heading2,
  Code,
  Table,
  Sigma,
  Workflow,
  Link2,
  ImagePlus,
  Check,
  X,
  ArrowUpRight
} from 'lucide-react'
import type {
  ChunkRecord,
  Collection,
  CreateChangeRequestInput,
  DocumentRecord,
  DocumentVersionRecord,
  WorkspaceKind,
  WorkspaceRole
} from '@core/types'
import { computeLineDiff, summarizeDiffStats } from '@core/diff'
import { MarkdownRenderer } from './MarkdownRenderer'
import { InlineConfirmButton } from './InlineConfirmButton'
import { DocumentVersionPanel } from './DocumentVersionPanel'

interface DocumentsViewProps {
  collections: Collection[]
  documents: DocumentRecord[]
  selectedCollectionId: string | null
  selectedDocId: string | null
  workspaceKind?: WorkspaceKind
  workspaceRole?: WorkspaceRole
  workspaceRevision?: number
  onSelectDoc: (docId: string) => void
  onSelectCollection?: (collectionId: string | null) => void
  onImportFiles: (collectionId: string, targetFolder?: string) => Promise<void>
  onImportFolder: (collectionId: string, targetFolder?: string) => Promise<void>
  onCreateFolder: (collectionId: string, folderPath: string) => Promise<void>
  onRenameFolder?: (
    collectionId: string,
    oldFolderPath: string,
    newFolderPath: string
  ) => Promise<void>
  onDeleteFolder: (collectionId: string, folderPath: string) => Promise<void>
  onMoveDocument: (docId: string, targetFolderPath: string) => Promise<void>
  onMoveDocumentTo?: (
    docId: string,
    targetCollectionId: string,
    targetFolderPath: string
  ) => Promise<void>
  onRenameDocument?: (docId: string, newTitle: string, newFileName?: string) => Promise<void>
  onRestoreDocVersion?: (docId: string, versionId: string) => Promise<void>
  onUpsertDoc: (input: {
    id?: string
    collectionId: string
    title: string
    path: string
    content: string
    versionSummary?: string
  }) => Promise<void>
  onDeleteDoc: (docId: string) => Promise<void>
  onSubmitContentCr?: (input: CreateChangeRequestInput) => Promise<void>
  onJumpToRag: (query: string) => void
}

type ReaderMode = 'read' | 'edit' | 'chunks' | 'source' | 'history'
type EditPaneMode = 'split' | 'write' | 'diff'

interface FolderTreeNode {
  key: string
  collectionId: string
  name: string
  folderPath: string
  folders: FolderTreeNode[]
  docs: DocumentRecord[]
  totalDocs: number
}

interface DragPayload {
  kind: 'doc' | 'folder'
  docId?: string
  collectionId: string
  folderPath?: string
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

function readBlobAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(reader.error ?? new Error('读取图片失败'))
    reader.readAsDataURL(file)
  })
}

export const DocumentsView: React.FC<DocumentsViewProps> = ({
  collections,
  documents,
  selectedCollectionId,
  selectedDocId,
  onSelectDoc,
  onSelectCollection,
  onImportFiles,
  onImportFolder,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onMoveDocument,
  onMoveDocumentTo,
  onRenameDocument,
  onRestoreDocVersion,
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
  const [versions, setVersions] = useState<DocumentVersionRecord[]>([])
  const [versionsLoading, setVersionsLoading] = useState(false)
  const [readerMode, setReaderMode] = useState<ReaderMode>('read')
  const [editPaneMode, setEditPaneMode] = useState<EditPaneMode>('split')
  const [showToc, setShowToc] = useState(true)
  const [docListCollapsed, setDocListCollapsed] = useState(false)
  const [activeHeadingIdx, setActiveHeadingIdx] = useState(0)

  const scrollContainerRef = useRef<HTMLDivElement | null>(null)
  const paperRef = useRef<HTMLDivElement | null>(null)
  const editTextareaRef = useRef<HTMLTextAreaElement | null>(null)
  const editPreviewRef = useRef<HTMLDivElement | null>(null)
  const noteTextareaRef = useRef<HTMLTextAreaElement | null>(null)
  const imageInputRef = useRef<HTMLInputElement | null>(null)
  const scrollSyncLockRef = useRef<'editor' | 'preview' | null>(null)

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

  // 原地重命名文件夹 / 文档状态
  const [renamingFolder, setRenamingFolder] = useState<{
    collectionId: string
    oldPath: string
    value: string
  } | null>(null)
  const [renamingDoc, setRenamingDoc] = useState<{
    docId: string
    value: string
  } | null>(null)

  // 拖拽状态
  const [dragPayload, setDragPayload] = useState<DragPayload | null>(null)
  const [dropTargetKey, setDropTargetKey] = useState<string | null>(null)

  // 新建笔记状态
  const [creatingNote, setCreatingNote] = useState(false)
  const [noteCollectionId, setNoteCollectionId] = useState<string>('')
  const [noteFolder, setNoteFolder] = useState('')
  const [noteTitle, setNoteTitle] = useState('')
  const [noteContent, setNoteContent] = useState('')

  // 编辑草稿状态
  const [editTitle, setEditTitle] = useState('')
  const [editDraft, setEditDraft] = useState('')
  const [versionSummary, setVersionSummary] = useState('')
  const [savingEdit, setSavingEdit] = useState(false)
  const [uploadingImage, setUploadingImage] = useState(false)
  const [editNotice, setEditNotice] = useState<string | null>(null)

  // 文档内搜索状态
  const [findOpen, setFindOpen] = useState(false)
  const [findQuery, setFindQuery] = useState('')
  const [findMatchIdx, setFindMatchIdx] = useState(0)
  const [findTotal, setFindTotal] = useState(0)
  const findInputRef = useRef<HTMLInputElement | null>(null)

  const showToast = useCallback((msg: string, ms = 2800) => {
    setEditNotice(msg)
    setTimeout(() => {
      setEditNotice((prev) => (prev === msg ? null : prev))
    }, ms)
  }, [])

  useEffect(() => {
    setSelectedFolder(null)
    setCreatingFolder(null)
    setConfirmDeleteFolderKey(null)
    setRenamingFolder(null)
    setRenamingDoc(null)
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
  const activeDocFileName = activeDoc ? getBaseName(activeDoc.path) : ''

  // 所有知识集及其全部目录（用于跨知识集 + 跨目录移动下拉选择器）
  const moveTargetGroups = useMemo(
    () =>
      collections.map((col) => ({
        collection: col,
        folders: collectAllFolderPathsForCollection(col, documents)
      })),
    [collections, documents]
  )

  // 构建多级树状目录结构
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

  // 收集当前树中全部可折叠节点 key（供一键全部展开/折叠）
  const allCollapsibleKeys = useMemo(() => {
    const keys: string[] = []
    const walk = (node: FolderTreeNode, includeSelf: boolean) => {
      if (includeSelf) keys.push(node.key)
      for (const child of node.folders) walk(child, true)
    }
    for (const tree of collectionTrees) {
      walk(tree, !selectedCollectionId)
    }
    return keys
  }, [collectionTrees, selectedCollectionId])

  const isAllCollapsed =
    allCollapsibleKeys.length > 0 && allCollapsibleKeys.every((k) => collapsedKeys.has(k))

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

  const loadVersions = useCallback(async (docId: string) => {
    setVersionsLoading(true)
    try {
      const list = await window.waterproof.kb.getDocVersions(docId)
      setVersions(list)
    } catch {
      setVersions([])
    } finally {
      setVersionsLoading(false)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    if (!activeDoc) {
      setChunks([])
      setVersions([])
      setEditDraft('')
      setEditTitle('')
      return
    }
    setEditDraft(activeDoc.content)
    setEditTitle(activeDoc.title)
    setVersionSummary('')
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
    loadVersions(activeDoc.id)
    return () => {
      cancelled = true
    }
  }, [activeDoc?.id, activeDoc?.updatedAt, loadVersions])

  const isTeam = workspaceKind === 'team'
  const canDirectWrite = !isTeam || workspaceRole === 'owner' || workspaceRole === 'admin'
  const canProposeCr = isTeam && Boolean(onSubmitContentCr) && workspaceRole !== 'viewer'
  const isViewer = isTeam && workspaceRole === 'viewer'
  const isFocusReading = docListCollapsed && !showToc

  const hasUnsavedChanges = Boolean(
    activeDoc && (editDraft !== activeDoc.content || editTitle.trim() !== activeDoc.title)
  )

  const editDiffLines = useMemo(() => {
    if (readerMode !== 'edit' || editPaneMode !== 'diff' || !activeDoc) return []
    return computeLineDiff(activeDoc.content, editDraft)
  }, [readerMode, editPaneMode, activeDoc, editDraft])

  const editDiffStats = useMemo(() => summarizeDiffStats(editDiffLines), [editDiffLines])

  const toggleExpandKey = (key: string) => {
    setCollapsedKeys((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const toggleExpandCollapseAll = () => {
    if (isAllCollapsed) {
      setCollapsedKeys(new Set())
    } else {
      setCollapsedKeys(new Set(allCollapsibleKeys))
    }
  }

  const scrollToHeading = useCallback(
    (index: number) => {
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
    },
    [headings]
  )

  const jumpFromChunkToReader = (chunk: ChunkRecord) => {
    const lastHeading = chunk.headingPath[chunk.headingPath.length - 1]
    setReaderMode('read')
    setTimeout(() => {
      if (lastHeading) {
        const idx = headings.findIndex(
          (h) => h.text.replace(/[`*_~\[\]]/g, '').trim() === lastHeading.trim()
        )
        if (idx >= 0) {
          scrollToHeading(idx)
          return
        }
      }
      if (scrollContainerRef.current && activeDoc) {
        const totalLines = Math.max(1, activeDoc.content.split(/\r?\n/).length)
        const ratio = Math.min(1, Math.max(0, (chunk.startLine - 1) / totalLines))
        scrollContainerRef.current.scrollTo({
          top: scrollContainerRef.current.scrollHeight * ratio,
          behavior: 'smooth'
        })
      }
    }, 60)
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

  // 文档内查找与 DOM 高亮
  useEffect(() => {
    const paper = paperRef.current
    if (!paper) return
    // 清理上一次插入的高亮 mark
    const oldMarks = paper.querySelectorAll('mark[data-wp-find="true"]')
    oldMarks.forEach((mark) => {
      const parent = mark.parentNode
      if (parent) {
        parent.replaceChild(document.createTextNode(mark.textContent ?? ''), mark)
        parent.normalize()
      }
    })

    const q = findQuery.trim()
    if (!findOpen || !q || (readerMode !== 'read' && readerMode !== 'source')) {
      setFindTotal(0)
      setFindMatchIdx(0)
      return
    }

    const lowerQ = q.toLowerCase()
    const walker = document.createTreeWalker(paper, NodeFilter.SHOW_TEXT)
    const textNodes: Text[] = []
    let curr = walker.nextNode()
    while (curr) {
      const parentEl = curr.parentElement
      if (
        parentEl &&
        !parentEl.closest('script, style, svg, .katex') &&
        curr.nodeValue &&
        curr.nodeValue.toLowerCase().includes(lowerQ)
      ) {
        textNodes.push(curr as Text)
      }
      curr = walker.nextNode()
    }

    const marks: HTMLElement[] = []
    for (const node of textNodes) {
      const text = node.nodeValue ?? ''
      const lower = text.toLowerCase()
      let pos = 0
      let idx = lower.indexOf(lowerQ, pos)
      if (idx < 0) continue
      const frag = document.createDocumentFragment()
      while (idx >= 0) {
        if (idx > pos) {
          frag.appendChild(document.createTextNode(text.slice(pos, idx)))
        }
        const mark = document.createElement('mark')
        mark.setAttribute('data-wp-find', 'true')
        mark.className = 'rounded bg-amber-400/35 px-0.5 text-inherit'
        mark.textContent = text.slice(idx, idx + q.length)
        frag.appendChild(mark)
        marks.push(mark)
        pos = idx + q.length
        idx = lower.indexOf(lowerQ, pos)
      }
      if (pos < text.length) {
        frag.appendChild(document.createTextNode(text.slice(pos)))
      }
      node.parentNode?.replaceChild(frag, node)
    }

    setFindTotal(marks.length)
    const clampedIdx = marks.length > 0 ? Math.min(findMatchIdx, marks.length - 1) : 0
    setFindMatchIdx(clampedIdx)
    if (marks[clampedIdx]) {
      marks[clampedIdx].className =
        'rounded bg-amber-400 px-0.5 font-semibold text-black ring-2 ring-amber-300/60'
      marks[clampedIdx].scrollIntoView({ behavior: 'smooth', block: 'center' })
    }
  }, [findOpen, findQuery, findMatchIdx, readerMode, activeDoc?.id, activeDoc?.updatedAt])

  // 键盘快捷键：Ctrl/Cmd+S 保存，Ctrl/Cmd+F 文档内查找
  const handleSaveExistingDoc = useCallback(async () => {
    if (!activeDoc || !editDraft.trim()) return
    const nextTitle = editTitle.trim() || activeDoc.title
    if (!canDirectWrite) {
      if (!onSubmitContentCr) return
      setSavingEdit(true)
      try {
        await onSubmitContentCr({
          kind: 'content_change',
          title: versionSummary.trim() || `修订文档：${nextTitle}`,
          description: versionSummary.trim() || `提议更新 ${activeDoc.path} 的内容`,
          baseRevision: workspaceRevision,
          operations: [
            {
              type: 'upsert_document',
              docId: activeDoc.id,
              collectionId: activeDoc.collectionId,
              title: nextTitle,
              path: activeDoc.path,
              beforeContent: activeDoc.content,
              afterContent: editDraft
            }
          ]
        })
        setVersionSummary('')
        setReaderMode('read')
        showToast('已提交内容变更请求 (PR)，等待管理员审阅合并 ✓', 3500)
      } finally {
        setSavingEdit(false)
      }
      return
    }
    setSavingEdit(true)
    try {
      await onUpsertDoc({
        id: activeDoc.id,
        collectionId: activeDoc.collectionId,
        title: nextTitle,
        path: activeDoc.path,
        content: editDraft,
        versionSummary: versionSummary.trim() || undefined
      })
      setVersionSummary('')
      setReaderMode('read')
      await loadVersions(activeDoc.id)
      showToast('已保存新版本并完成重新切片与向量对齐 ✓')
    } finally {
      setSavingEdit(false)
    }
  }, [
    activeDoc,
    editDraft,
    editTitle,
    canDirectWrite,
    onSubmitContentCr,
    versionSummary,
    workspaceRevision,
    onUpsertDoc,
    loadVersions,
    showToast
  ])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        if (readerMode === 'edit' && activeDoc && !isViewer) {
          e.preventDefault()
          handleSaveExistingDoc()
        }
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
        if ((readerMode === 'read' || readerMode === 'source') && activeDoc && !creatingNote) {
          e.preventDefault()
          setFindOpen(true)
          setTimeout(() => findInputRef.current?.focus(), 20)
        }
      } else if (e.key === 'Escape' && findOpen) {
        setFindOpen(false)
        setFindQuery('')
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [readerMode, activeDoc, isViewer, creatingNote, findOpen, handleSaveExistingDoc])

  const handleProposeExistingDoc = async () => {
    if (!activeDoc || !editDraft.trim() || !onSubmitContentCr) return
    const nextTitle = editTitle.trim() || activeDoc.title
    setSavingEdit(true)
    try {
      await onSubmitContentCr({
        kind: 'content_change',
        title: versionSummary.trim() || `修订文档：${nextTitle}`,
        description: versionSummary.trim() || `提议更新 ${activeDoc.path} 的内容`,
        baseRevision: workspaceRevision,
        operations: [
          {
            type: 'upsert_document',
            docId: activeDoc.id,
            collectionId: activeDoc.collectionId,
            title: nextTitle,
            path: activeDoc.path,
            beforeContent: activeDoc.content,
            afterContent: editDraft
          }
        ]
      })
      setVersionSummary('')
      setReaderMode('read')
      showToast('已提交内容变更请求 (PR)，等待管理员审阅合并 ✓', 3500)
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
    showToast('已提交删除文档请求 (PR)，等待管理员审核 ✓', 3500)
  }

  // 编辑器插入片段 / 粘贴本地图片
  const insertTextAtCursor = (
    target: 'edit' | 'note',
    before: string,
    after = '',
    placeholder = ''
  ) => {
    const el = target === 'edit' ? editTextareaRef.current : noteTextareaRef.current
    const current = target === 'edit' ? editDraft : noteContent
    const setter = target === 'edit' ? setEditDraft : setNoteContent
    if (!el) {
      setter(current + before + placeholder + after)
      return
    }
    const start = el.selectionStart ?? current.length
    const end = el.selectionEnd ?? current.length
    const selected = current.slice(start, end) || placeholder
    const next = current.slice(0, start) + before + selected + after + current.slice(end)
    setter(next)
    requestAnimationFrame(() => {
      el.focus()
      const selStart = start + before.length
      el.setSelectionRange(selStart, selStart + selected.length)
    })
  }

  const handleUploadAndInsertImage = async (file: File, target: 'edit' | 'note') => {
    if (isViewer) return
    setUploadingImage(true)
    try {
      const dataUrl = await readBlobAsDataUrl(file)
      const saved = await window.waterproof.kb.saveAsset(
        file.name || 'pasted-image.png',
        dataUrl,
        file.type || 'image/png'
      )
      const alt = (file.name || 'image').replace(/\.[^.]+$/, '')
      insertTextAtCursor(target, `![${alt}](${saved.relativePath})\n`)
      showToast(`已保存图片至 ${saved.relativePath} ✓`)
    } catch (err) {
      showToast(err instanceof Error ? err.message : '图片保存失败', 3500)
    } finally {
      setUploadingImage(false)
    }
  }

  const handleEditorPaste = async (
    e: React.ClipboardEvent<HTMLTextAreaElement>,
    target: 'edit' | 'note'
  ) => {
    const items = Array.from(e.clipboardData?.items ?? [])
    const imgItem = items.find((item) => item.type.startsWith('image/'))
    if (!imgItem) return
    const file = imgItem.getAsFile()
    if (!file) return
    e.preventDefault()
    await handleUploadAndInsertImage(file, target)
  }

  // 编辑双栏比例同步滚动
  const handleSplitScroll = (source: 'editor' | 'preview') => {
    if (editPaneMode !== 'split') return
    if (scrollSyncLockRef.current && scrollSyncLockRef.current !== source) return
    const ed = editTextareaRef.current
    const pv = editPreviewRef.current
    if (!ed || !pv) return
    scrollSyncLockRef.current = source
    if (source === 'editor') {
      const maxEd = Math.max(1, ed.scrollHeight - ed.clientHeight)
      const ratio = ed.scrollTop / maxEd
      pv.scrollTop = ratio * Math.max(0, pv.scrollHeight - pv.clientHeight)
    } else {
      const maxPv = Math.max(1, pv.scrollHeight - pv.clientHeight)
      const ratio = pv.scrollTop / maxPv
      ed.scrollTop = ratio * Math.max(0, ed.scrollHeight - ed.clientHeight)
    }
    requestAnimationFrame(() => {
      scrollSyncLockRef.current = null
    })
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
      showToast('已提交新建文档变更请求 (PR) ✓', 3500)
      return
    }

    await onUpsertDoc({
      collectionId: targetColId,
      title: safeName,
      path: fullPath,
      content: noteContent,
      versionSummary: '新建文档'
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

  const handleCommitRenameFolder = async () => {
    if (!renamingFolder || !onRenameFolder) {
      setRenamingFolder(null)
      return
    }
    const cleanNew = renamingFolder.value
      .replace(/\\/g, '/')
      .split('/')
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && s !== '.' && s !== '..')
      .join('/')
    if (!cleanNew || cleanNew === renamingFolder.oldPath) {
      setRenamingFolder(null)
      return
    }
    try {
      await onRenameFolder(renamingFolder.collectionId, renamingFolder.oldPath, cleanNew)
      showToast(`目录已重命名为「${cleanNew}」✓`)
    } catch (err) {
      showToast(err instanceof Error ? err.message : '重命名目录失败', 3500)
    } finally {
      setRenamingFolder(null)
    }
  }

  const handleCommitRenameDoc = async () => {
    if (!renamingDoc || !onRenameDocument) {
      setRenamingDoc(null)
      return
    }
    const cleanTitle = renamingDoc.value.trim()
    if (!cleanTitle) {
      setRenamingDoc(null)
      return
    }
    try {
      await onRenameDocument(renamingDoc.docId, cleanTitle, cleanTitle)
      showToast(`文档已重命名为「${cleanTitle}」✓`)
    } catch (err) {
      showToast(err instanceof Error ? err.message : '重命名文档失败', 3500)
    } finally {
      setRenamingDoc(null)
    }
  }

  const handleDropOnTarget = async (targetCollectionId: string, targetFolderPath: string) => {
    setDropTargetKey(null)
    if (!dragPayload || !canDirectWrite) {
      setDragPayload(null)
      return
    }
    const payload = dragPayload
    setDragPayload(null)

    try {
      if (payload.kind === 'doc' && payload.docId) {
        if (onMoveDocumentTo) {
          await onMoveDocumentTo(payload.docId, targetCollectionId, targetFolderPath)
        } else if (payload.collectionId === targetCollectionId) {
          await onMoveDocument(payload.docId, targetFolderPath)
        }
        showToast(`文档已移动至 ${targetFolderPath || '根目录'} ✓`)
      } else if (
        payload.kind === 'folder' &&
        payload.folderPath &&
        payload.collectionId === targetCollectionId &&
        onRenameFolder
      ) {
        const base = getBaseName(payload.folderPath)
        const nextFolderPath = targetFolderPath ? `${targetFolderPath}/${base}` : base
        if (
          nextFolderPath === payload.folderPath ||
          nextFolderPath.startsWith(`${payload.folderPath}/`)
        ) {
          return
        }
        await onRenameFolder(targetCollectionId, payload.folderPath, nextFolderPath)
        showToast(`文件夹已移动至 ${nextFolderPath} ✓`)
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '移动失败', 3500)
    }
  }

  const handleRestoreVersionAction = async (version: DocumentVersionRecord) => {
    if (!activeDoc) return
    if (canDirectWrite && onRestoreDocVersion) {
      await onRestoreDocVersion(activeDoc.id, version.id)
      await loadVersions(activeDoc.id)
      setReaderMode('read')
      showToast(`已回滚至 v${version.versionNumber} 并重新建立索引 ✓`, 3200)
      return
    }
    if (canProposeCr && onSubmitContentCr) {
      await onSubmitContentCr({
        kind: 'content_change',
        title: `提议回滚文档：${activeDoc.title} → v${version.versionNumber}`,
        description: `成员提议将 ${activeDoc.path} 恢复至历史版本 v${version.versionNumber}（${version.summary || '历史版本'}）`,
        baseRevision: workspaceRevision,
        operations: [
          {
            type: 'upsert_document',
            docId: activeDoc.id,
            collectionId: activeDoc.collectionId,
            title: version.title,
            path: activeDoc.path,
            beforeContent: activeDoc.content,
            afterContent: version.content
          }
        ]
      })
      showToast(`已提交回滚至 v${version.versionNumber} 的变更请求 (PR) ✓`, 3500)
    }
  }

  const renderDocItem = (doc: DocumentRecord, depth: number) => {
    const isActive = activeDoc?.id === doc.id
    const col = collections.find((c) => c.id === doc.collectionId)
    const baseName = getBaseName(doc.path)
    const isRenaming = renamingDoc?.docId === doc.id

    if (isRenaming) {
      return (
        <div
          key={doc.id}
          style={{ paddingLeft: `${10 + depth * 14}px` }}
          className="flex items-center gap-1 py-1 pr-1.5"
        >
          <input
            type="text"
            value={renamingDoc.value}
            onChange={(e) => setRenamingDoc({ ...renamingDoc, value: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleCommitRenameDoc()
              if (e.key === 'Escape') setRenamingDoc(null)
            }}
            autoFocus
            className="min-w-0 flex-1 rounded border border-[var(--wp-accent)]/60 bg-[var(--wp-canvas)] px-1.5 py-0.5 text-[12px] text-[var(--wp-text-strong)] outline-none"
          />
          <button
            type="button"
            onClick={handleCommitRenameDoc}
            className="rounded bg-[var(--wp-accent)] p-1 text-[var(--wp-accent-ink)]"
          >
            <Check className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => setRenamingDoc(null)}
            className="rounded border border-[var(--wp-border)] p-1 text-[var(--wp-text-muted)]"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )
    }

    return (
      <div
        key={doc.id}
        draggable={canDirectWrite}
        onDragStart={(e) => {
          if (!canDirectWrite) return
          e.dataTransfer.effectAllowed = 'move'
          setDragPayload({ kind: 'doc', docId: doc.id, collectionId: doc.collectionId })
        }}
        onDragEnd={() => {
          setDragPayload(null)
          setDropTargetKey(null)
        }}
        style={{ paddingLeft: `${10 + depth * 14}px` }}
        className={`group relative flex w-full items-center justify-between gap-1.5 rounded-md border py-1.5 pr-2 text-left transition ${
          isActive
            ? 'wp-tactile-card border-[var(--wp-accent)]/55 text-[var(--wp-text-strong)] ring-1 ring-[var(--wp-accent)]/20'
            : 'border-transparent text-[var(--wp-text-secondary)] hover:border-[var(--wp-border)] hover:bg-[var(--wp-elevated)]/70 hover:text-[var(--wp-text-strong)]'
        }`}
      >
        <button
          type="button"
          onClick={() => onSelectDoc(doc.id)}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
        >
          <FileText
            className={`h-3.5 w-3.5 shrink-0 ${
              isActive ? 'text-[var(--wp-accent)]' : 'text-[var(--wp-text-muted)]'
            }`}
          />
          <span className="truncate text-[12.5px] font-medium">
            {doc.title || baseName}
          </span>
        </button>

        <div className="flex shrink-0 items-center gap-1 font-mono text-[10px] text-[var(--wp-text-faint)] tabular-nums">
          {canDirectWrite && onRenameDocument && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                setRenamingDoc({ docId: doc.id, value: doc.title || baseName })
              }}
              title="重命名文档"
              className="rounded p-0.5 text-[var(--wp-text-muted)] opacity-0 transition hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)] group-hover:opacity-100"
            >
              <Pencil className="h-2.5 w-2.5" />
            </button>
          )}
          {col && !col.mcpExposed && (
            <span title="隐私知识集，不暴露给 MCP">
              <Lock className="h-2.5 w-2.5 text-[var(--wp-text-muted)]" />
            </span>
          )}
          <span>{(doc.sizeBytes / 1024).toFixed(1)}K</span>
        </div>
      </div>
    )
  }

  const renderFolderNode = (node: FolderTreeNode, depth: number): React.ReactNode => {
    const isSearchActive = Boolean(filterText.trim())
    const isExpanded = isSearchActive || !collapsedKeys.has(node.key)
    const isFolderSelected =
      selectedFolder?.collectionId === node.collectionId &&
      selectedFolder.folderPath === node.folderPath
    const isConfirmingDel = confirmDeleteFolderKey === node.key
    const isDropTarget = dropTargetKey === node.key
    const isRenaming =
      renamingFolder?.collectionId === node.collectionId &&
      renamingFolder.oldPath === node.folderPath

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

    if (isRenaming) {
      return (
        <div
          key={node.key}
          style={{ paddingLeft: `${6 + depth * 14}px` }}
          className="flex items-center gap-1 py-1 pr-1.5"
        >
          <input
            type="text"
            value={renamingFolder.value}
            onChange={(e) => setRenamingFolder({ ...renamingFolder, value: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleCommitRenameFolder()
              if (e.key === 'Escape') setRenamingFolder(null)
            }}
            autoFocus
            className="min-w-0 flex-1 rounded border border-[var(--wp-accent)]/60 bg-[var(--wp-canvas)] px-1.5 py-0.5 font-mono text-[11.5px] text-[var(--wp-text-strong)] outline-none"
          />
          <button
            type="button"
            onClick={handleCommitRenameFolder}
            className="rounded bg-[var(--wp-accent)] p-1 text-[var(--wp-accent-ink)]"
          >
            <Check className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => setRenamingFolder(null)}
            className="rounded border border-[var(--wp-border)] p-1 text-[var(--wp-text-muted)]"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )
    }

    return (
      <div key={node.key} className="space-y-0.5">
        <div
          draggable={canDirectWrite}
          onDragStart={(e) => {
            if (!canDirectWrite) return
            e.stopPropagation()
            e.dataTransfer.effectAllowed = 'move'
            setDragPayload({
              kind: 'folder',
              collectionId: node.collectionId,
              folderPath: node.folderPath
            })
          }}
          onDragEnd={() => {
            setDragPayload(null)
            setDropTargetKey(null)
          }}
          onDragOver={(e) => {
            if (!canDirectWrite || !dragPayload) return
            e.preventDefault()
            setDropTargetKey(node.key)
          }}
          onDragLeave={() => {
            if (dropTargetKey === node.key) setDropTargetKey(null)
          }}
          onDrop={(e) => {
            e.preventDefault()
            e.stopPropagation()
            handleDropOnTarget(node.collectionId, node.folderPath)
          }}
          style={{ paddingLeft: `${6 + depth * 14}px` }}
          className={`group flex items-center justify-between rounded-md px-1.5 py-1 text-[12px] transition ${
            isDropTarget
              ? 'bg-[var(--wp-accent-soft)] text-[var(--wp-accent-text)] ring-1 ring-[var(--wp-accent)]'
              : isFolderSelected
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
            {!isViewer && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  openNewNoteComposer(node.collectionId, node.folderPath)
                }}
                title={
                  canDirectWrite
                    ? `在「${node.folderPath}」中新建笔记`
                    : `在「${node.folderPath}」中提议新建文档 (PR)`
                }
                className="rounded p-0.5 text-[var(--wp-text-muted)] opacity-0 transition hover:bg-[var(--wp-elevated)] hover:text-[var(--wp-accent)] group-hover:opacity-100"
              >
                <FilePlus2 className="h-3 w-3" />
              </button>
            )}
            {canDirectWrite && (
              <>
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
                {onRenameFolder && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      setRenamingFolder({
                        collectionId: node.collectionId,
                        oldPath: node.folderPath,
                        value: node.folderPath
                      })
                    }}
                    title={`重命名或移动文件夹「${node.folderPath}」`}
                    className="rounded p-0.5 text-[var(--wp-text-muted)] opacity-0 transition hover:bg-[var(--wp-elevated)] hover:text-[var(--wp-text-strong)] group-hover:opacity-100"
                  >
                    <Pencil className="h-3 w-3" />
                  </button>
                )}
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
              </>
            )}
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

  const renderMarkdownToolbar = (target: 'edit' | 'note') => (
    <div className="flex flex-wrap items-center gap-0.5 rounded-lg border border-[var(--wp-border)] bg-[var(--wp-sub)] px-1.5 py-1 text-[11px] text-[var(--wp-text-muted)]">
      <button
        type="button"
        title="插入二级标题"
        onClick={() => insertTextAtCursor(target, '\n## ', '\n', '小节标题')}
        className="rounded p-1 transition hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
      >
        <Heading2 className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        title="加粗"
        onClick={() => insertTextAtCursor(target, '**', '**', '加粗文本')}
        className="rounded p-1 transition hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
      >
        <Bold className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        title="行内代码"
        onClick={() => insertTextAtCursor(target, '`', '`', 'code')}
        className="rounded p-1 transition hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
      >
        <Code className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        title="代码块"
        onClick={() => insertTextAtCursor(target, '\n```ts\n', '\n```\n', '// code here')}
        className="rounded p-1 transition hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
      >
        <Code2 className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        title="插入表格"
        onClick={() =>
          insertTextAtCursor(
            target,
            '\n| 列 1 | 列 2 |\n| --- | --- |\n| 内容 A | 内容 B |\n'
          )
        }
        className="rounded p-1 transition hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
      >
        <Table className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        title="插入 LaTeX 公式块"
        onClick={() => insertTextAtCursor(target, '\n$$\n', '\n$$\n', 'E = mc^2')}
        className="rounded p-1 transition hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
      >
        <Sigma className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        title="插入 Mermaid 流程图"
        onClick={() =>
          insertTextAtCursor(
            target,
            '\n```mermaid\nflowchart LR\n  A[请求] --> B[鉴权] --> C[响应]\n```\n'
          )
        }
        className="rounded p-1 transition hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
      >
        <Workflow className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        title="插入 [[双链实体]]"
        onClick={() => insertTextAtCursor(target, '[[', ']]', '核心实体')}
        className="rounded p-1 transition hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
      >
        <Link2 className="h-3.5 w-3.5" />
      </button>
      {!isViewer && (
        <>
          <span className="mx-1 h-3.5 w-[1px] bg-[var(--wp-border)]" />
          <button
            type="button"
            disabled={uploadingImage}
            title="插入本地图片（也支持直接在编辑框 Ctrl+V 粘贴截图）"
            onClick={() => imageInputRef.current?.click()}
            className="flex items-center gap-1 rounded px-1.5 py-0.5 transition hover:bg-[var(--wp-hover)] hover:text-[var(--wp-accent-text)] disabled:opacity-50"
          >
            <ImagePlus className="h-3.5 w-3.5" />
            <span>{uploadingImage ? '上传中...' : '插图'}</span>
          </button>
          <input
            ref={imageInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
            className="hidden"
            onChange={async (e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (file) await handleUploadAndInsertImage(file, target)
            }}
          />
        </>
      )}
    </div>
  )

  const breadcrumbSegments = activeDocFolder ? activeDocFolder.split('/') : []
  const currentMoveValue = activeDoc ? `${activeDoc.collectionId}::${activeDocFolder}` : ''

  return (
    <div className="flex h-full min-h-0 bg-[var(--wp-canvas)]">
      {/* 左侧多级目录树卷宗抽屉（支持拖拽整理、原地重命名、一键折叠） */}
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
            {allCollapsibleKeys.length > 0 && (
              <button
                type="button"
                onClick={toggleExpandCollapseAll}
                title={isAllCollapsed ? '展开全部目录' : '折叠全部目录'}
                className="rounded p-0.5 text-[var(--wp-text-muted)] transition hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
              >
                <ChevronsUpDown className="h-3.5 w-3.5" />
              </button>
            )}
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
              {canDirectWrite && (
                <>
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
                </>
              )}
              {!isViewer && (
                <button
                  type="button"
                  onClick={() =>
                    openNewNoteComposer(targetImportCollectionId, targetImportFolder ?? '')
                  }
                  title={canDirectWrite ? '新建 Markdown 笔记' : '提议新建文档 (PR)'}
                  className="rounded p-1 text-[var(--wp-accent)] transition hover:bg-[var(--wp-accent-soft)]"
                >
                  <FilePlus2 className="h-3.5 w-3.5" />
                </button>
              )}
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
                <div
                  className={`min-h-[120px] space-y-0.5 rounded-lg p-0.5 transition ${
                    dropTargetKey === `col:${selectedCollectionId}`
                      ? 'bg-[var(--wp-accent-soft)]/60 ring-1 ring-[var(--wp-accent)]'
                      : ''
                  }`}
                  onDragOver={(e) => {
                    if (!canDirectWrite || !dragPayload) return
                    e.preventDefault()
                    setDropTargetKey(`col:${selectedCollectionId}`)
                  }}
                  onDrop={(e) => {
                    e.preventDefault()
                    handleDropOnTarget(selectedCollectionId, '')
                  }}
                >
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
                const isColDropTarget = dropTargetKey === colTree.key

                return (
                  <div key={colTree.key} className="space-y-0.5">
                    <button
                      type="button"
                      onClick={() => toggleExpandKey(colTree.key)}
                      onDragOver={(e) => {
                        if (!canDirectWrite || !dragPayload) return
                        e.preventDefault()
                        setDropTargetKey(colTree.key)
                      }}
                      onDragLeave={() => {
                        if (dropTargetKey === colTree.key) setDropTargetKey(null)
                      }}
                      onDrop={(e) => {
                        e.preventDefault()
                        e.stopPropagation()
                        handleDropOnTarget(colTree.collectionId, '')
                      }}
                      className={`flex w-full items-center justify-between rounded-md px-1.5 py-1 text-left text-[11.5px] font-medium transition ${
                        isColDropTarget
                          ? 'bg-[var(--wp-accent-soft)] text-[var(--wp-accent-text)] ring-1 ring-[var(--wp-accent)]'
                          : 'text-[var(--wp-text-muted)] hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]'
                      }`}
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

          {canDirectWrite && (
            <div className="border-t border-[var(--wp-border-soft)] bg-[var(--wp-sub)] px-3 py-1.5 text-[10.5px] text-[var(--wp-text-faint)]">
              提示：可拖拽文档/文件夹整理层级或跨知识集移动
            </div>
          )}
        </div>
      )}

      {/* 右侧阅读器 / 编辑器 / 切片 / 源码 / 版本历史 */}
      <div className="flex min-w-0 flex-1 flex-col">
        {creatingNote ? (
          <form onSubmit={handleSaveNewNote} className="flex h-full flex-col p-6">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="text-[14px] font-medium text-[var(--wp-text-strong)]">
                {canDirectWrite
                  ? '新建本地知识笔记（支持公式 / Mermaid / 粘贴截图）'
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
            <div className="mb-3">{renderMarkdownToolbar('note')}</div>
            <div className="grid min-h-0 flex-1 grid-cols-2 gap-6">
              <textarea
                ref={noteTextareaRef}
                value={noteContent}
                onChange={(e) => setNoteContent(e.target.value)}
                onPaste={(e) => handleEditorPaste(e, 'note')}
                placeholder="# 标题&#10;&#10;支持 LaTeX 公式 $$E=mc^2$$、```mermaid 图表、表格、[[双链实体]]，以及 Ctrl+V 直接粘贴截图..."
                className="resize-none border-r border-[var(--wp-border)] bg-transparent pr-4 font-mono text-[13px] leading-6 text-[var(--wp-text)] placeholder-[var(--wp-text-faint)] outline-none"
              />
              <div className="overflow-y-auto pr-2">
                {noteContent.trim() ? (
                  <MarkdownRenderer content={noteContent} onEntityClick={onJumpToRag} />
                ) : (
                  <div className="text-[12.5px] text-[var(--wp-text-faint)]">
                    右侧实时预览区（公式、Mermaid 图表、代码高亮与本地图片将在此渲染）
                  </div>
                )}
              </div>
            </div>
          </form>
        ) : activeDoc ? (
          <>
            {/* 顶部可点击面包屑 + 模式切换栏 */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--wp-border)] px-5 py-2">
              <div className="flex min-w-0 items-center gap-1.5 text-[12px] text-[var(--wp-text-muted)]">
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

                {/* 可点击面包屑导航 */}
                <button
                  type="button"
                  onClick={() => onSelectCollection?.(activeDoc.collectionId)}
                  className="shrink-0 rounded px-1 py-0.5 transition hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
                  title="筛选当前知识集"
                >
                  {activeCollection?.name ?? '未分类'}
                </button>
                {breadcrumbSegments.map((seg, i) => {
                  const subPath = breadcrumbSegments.slice(0, i + 1).join('/')
                  return (
                    <React.Fragment key={subPath}>
                      <span className="opacity-35">/</span>
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedFolder({
                            collectionId: activeDoc.collectionId,
                            folderPath: subPath
                          })
                        }
                        className="max-w-[110px] truncate rounded px-1 py-0.5 font-mono text-[11.5px] transition hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
                      >
                        {seg}
                      </button>
                    </React.Fragment>
                  )
                })}
                <span className="opacity-35">/</span>
                {canDirectWrite && onRenameDocument ? (
                  <button
                    type="button"
                    onClick={() =>
                      setRenamingDoc({
                        docId: activeDoc.id,
                        value: activeDoc.title || activeDocFileName
                      })
                    }
                    title="点击重命名文档"
                    className="max-w-[180px] truncate rounded px-1 py-0.5 font-mono text-[12px] font-medium text-[var(--wp-text-strong)] transition hover:bg-[var(--wp-hover)]"
                  >
                    {activeDocFileName}
                  </button>
                ) : (
                  <span className="max-w-[180px] truncate font-mono text-[12px] text-[var(--wp-text-secondary)]">
                    {activeDocFileName}
                  </span>
                )}

                {/* 跨知识集 + 跨目录快速移动选择器 */}
                {canDirectWrite && (
                  <label
                    title="移动文档到其他目录或知识集"
                    className="ml-1 flex items-center gap-1 rounded border border-[var(--wp-border)] bg-[var(--wp-sub)] px-1.5 py-0.5 text-[11px] text-[var(--wp-text-muted)]"
                  >
                    <FolderInput className="h-3 w-3 text-[var(--wp-accent)]" />
                    <select
                      aria-label="移动文档目录或知识集"
                      value={currentMoveValue}
                      onChange={async (e) => {
                        const [targetColId, targetFolder] = e.target.value.split('::')
                        if (!targetColId) return
                        if (onMoveDocumentTo) {
                          await onMoveDocumentTo(activeDoc.id, targetColId, targetFolder ?? '')
                        } else {
                          await onMoveDocument(activeDoc.id, targetFolder ?? '')
                        }
                        showToast('文档路径已更新 ✓')
                      }}
                      className="max-w-[155px] cursor-pointer bg-transparent font-mono text-[11px] text-[var(--wp-text-secondary)] outline-none"
                    >
                      {moveTargetGroups.map(({ collection: col, folders }) => (
                        <optgroup key={col.id} label={col.name}>
                          <option value={`${col.id}::`}>
                            {col.id === activeDoc.collectionId ? '根目录 (/)' : `${col.name} / 根目录`}
                          </option>
                          {folders.map((fp) => (
                            <option key={`${col.id}::${fp}`} value={`${col.id}::${fp}`}>
                              {col.id === activeDoc.collectionId ? `${fp}/` : `${col.name} / ${fp}/`}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                  </label>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                {editNotice && (
                  <span className="max-w-[260px] truncate text-[11.5px] text-[var(--wp-emerald-text)]">
                    {editNotice}
                  </span>
                )}

                {/* 五态视图切换：阅读 / 编辑 / 切片 / 源码 / 历史 */}
                <div className="flex rounded-md border border-[var(--wp-border)] bg-[var(--wp-sub)] p-0.5 text-[11px]">
                  {(
                    [
                      { key: 'read', label: '阅读', icon: <BookOpen className="h-3 w-3" /> },
                      {
                        key: 'edit',
                        label: hasUnsavedChanges ? '编辑*' : '编辑',
                        icon: <Pencil className="h-3 w-3" />
                      },
                      {
                        key: 'chunks',
                        label: `切片 (${chunks.length})`,
                        icon: <Layers className="h-3 w-3" />
                      },
                      { key: 'source', label: '源码', icon: <Code2 className="h-3 w-3" /> },
                      {
                        key: 'history',
                        label: `历史 (v${versions[0]?.versionNumber ?? 1})`,
                        icon: <History className="h-3 w-3" />
                      }
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.key}
                      onClick={() => {
                        if (m.key === 'edit' && readerMode !== 'edit') {
                          setEditDraft(activeDoc.content)
                          setEditTitle(activeDoc.title)
                        }
                        if (m.key === 'history') {
                          loadVersions(activeDoc.id)
                        }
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

                {(readerMode === 'read' || readerMode === 'source') && (
                  <button
                    type="button"
                    onClick={() => {
                      setFindOpen((v) => !v)
                      if (!findOpen) setTimeout(() => findInputRef.current?.focus(), 20)
                    }}
                    title="文档内查找 (Ctrl/Cmd+F)"
                    className={`rounded p-1 transition ${
                      findOpen
                        ? 'bg-[var(--wp-active)] text-[var(--wp-accent-text)]'
                        : 'text-[var(--wp-text-muted)] hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]'
                    }`}
                  >
                    <Search className="h-3.5 w-3.5" />
                  </button>
                )}

                {readerMode === 'read' && headings.length > 1 && (
                  <button
                    type="button"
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

                {readerMode === 'read' && (
                  <button
                    type="button"
                    onClick={() => {
                      if (isFocusReading) {
                        setDocListCollapsed(false)
                        setShowToc(true)
                      } else {
                        setDocListCollapsed(true)
                        setShowToc(false)
                      }
                    }}
                    title={isFocusReading ? '退出专注阅读' : '专注阅读模式'}
                    className={`rounded p-1 transition ${
                      isFocusReading
                        ? 'bg-[var(--wp-accent-soft)] text-[var(--wp-accent-text)]'
                        : 'text-[var(--wp-text-muted)] hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]'
                    }`}
                  >
                    {isFocusReading ? (
                      <Minimize2 className="h-3.5 w-3.5" />
                    ) : (
                      <Maximize2 className="h-3.5 w-3.5" />
                    )}
                  </button>
                )}

                <button
                  type="button"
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

            {/* 文档内查找条 */}
            {findOpen && (readerMode === 'read' || readerMode === 'source') && (
              <div className="flex items-center justify-between gap-2 border-b border-[var(--wp-border)] bg-[var(--wp-elevated)] px-5 py-1.5 text-[12px]">
                <div className="flex items-center gap-2">
                  <Search className="h-3.5 w-3.5 text-[var(--wp-accent)]" />
                  <input
                    ref={findInputRef}
                    type="text"
                    value={findQuery}
                    onChange={(e) => {
                      setFindQuery(e.target.value)
                      setFindMatchIdx(0)
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && findTotal > 0) {
                        setFindMatchIdx((i) =>
                          e.shiftKey ? (i - 1 + findTotal) % findTotal : (i + 1) % findTotal
                        )
                      }
                    }}
                    placeholder="在当前文档中查找关键词..."
                    className="w-60 bg-transparent text-[12px] text-[var(--wp-text-strong)] placeholder-[var(--wp-text-faint)] outline-none"
                  />
                  <span className="font-mono text-[11px] text-[var(--wp-text-faint)] tabular-nums">
                    {findTotal > 0 ? `${findMatchIdx + 1} / ${findTotal}` : findQuery ? '0 命中' : ''}
                  </span>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={findTotal === 0}
                    onClick={() => setFindMatchIdx((i) => (i - 1 + findTotal) % findTotal)}
                    className="rounded p-1 text-[var(--wp-text-muted)] hover:bg-[var(--wp-hover)] disabled:opacity-40"
                    title="上一处 (Shift+Enter)"
                  >
                    <ChevronUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={findTotal === 0}
                    onClick={() => setFindMatchIdx((i) => (i + 1) % findTotal)}
                    className="rounded p-1 text-[var(--wp-text-muted)] hover:bg-[var(--wp-hover)] disabled:opacity-40"
                    title="下一处 (Enter)"
                  >
                    <ChevronDown className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFindOpen(false)
                      setFindQuery('')
                    }}
                    className="rounded p-1 text-[var(--wp-text-muted)] hover:bg-[var(--wp-hover)]"
                    title="关闭查找 (Esc)"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* 主体视图路由 */}
            {readerMode === 'history' ? (
              <DocumentVersionPanel
                doc={activeDoc}
                versions={versions}
                loading={versionsLoading}
                canDirectWrite={canDirectWrite}
                canProposeCr={canProposeCr}
                isViewer={isViewer}
                onRefresh={() => loadVersions(activeDoc.id)}
                onTagVersion={async (versionId, tag) => {
                  await window.waterproof.kb.tagDocVersion(activeDoc.id, versionId, tag)
                  await loadVersions(activeDoc.id)
                }}
                onRestoreVersion={handleRestoreVersionAction}
                onJumpToRag={onJumpToRag}
              />
            ) : readerMode === 'edit' ? (
              <div className="wp-tactile-well flex min-h-0 flex-1 flex-col p-4">
                {/* 编辑控制条：标题 + 版本备注 + 三态布局 + 保存/PR */}
                <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={editTitle}
                      disabled={isViewer}
                      onChange={(e) => setEditTitle(e.target.value)}
                      placeholder="文档标题"
                      className="min-w-[180px] max-w-[260px] rounded-md border border-[var(--wp-border)] bg-[var(--wp-input)] px-2.5 py-1 text-[12.5px] font-medium text-[var(--wp-text-strong)] outline-none focus:border-[var(--wp-accent)] disabled:opacity-60"
                    />
                    {!isViewer && (
                      <input
                        type="text"
                        value={versionSummary}
                        onChange={(e) => setVersionSummary(e.target.value)}
                        placeholder={
                          canDirectWrite
                            ? '版本说明（可选，记录至历史时间轴）'
                            : 'PR 变更说明（可选）'
                        }
                        className="min-w-[200px] flex-1 max-w-[320px] rounded-md border border-[var(--wp-border)] bg-[var(--wp-input)] px-2.5 py-1 text-[11.5px] text-[var(--wp-text-strong)] outline-none focus:border-[var(--wp-accent)]"
                      />
                    )}
                    {isViewer && (
                      <span className="font-mono text-[11.5px] text-amber-400">
                        只读成员（Viewer）不可修改文档
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {/* 编辑视图三态切换：纯写 / 双栏 / 保存前 Diff */}
                    <div className="flex rounded-md border border-[var(--wp-border)] bg-[var(--wp-sub)] p-0.5 text-[11px]">
                      {(
                        [
                          { key: 'write', label: '纯写', icon: <AlignLeft className="h-3 w-3" /> },
                          { key: 'split', label: '双栏', icon: <Columns2 className="h-3 w-3" /> },
                          { key: 'diff', label: 'Diff', icon: <GitCompare className="h-3 w-3" /> }
                        ] as const
                      ).map((p) => (
                        <button
                          key={p.key}
                          type="button"
                          onClick={() => setEditPaneMode(p.key)}
                          className={`flex items-center gap-1 rounded px-2 py-0.5 transition ${
                            editPaneMode === p.key
                              ? 'bg-[var(--wp-active)] font-medium text-[var(--wp-text-strong)]'
                              : 'text-[var(--wp-text-muted)] hover:text-[var(--wp-text-strong)]'
                          }`}
                        >
                          {p.icon}
                          <span>{p.label}</span>
                        </button>
                      ))}
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setEditDraft(activeDoc.content)
                        setEditTitle(activeDoc.title)
                        setVersionSummary('')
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
                        <span>提 PR</span>
                      </button>
                    )}
                    {!isViewer && (
                      <button
                        type="button"
                        disabled={savingEdit || !editDraft.trim()}
                        onClick={handleSaveExistingDoc}
                        title="Ctrl/Cmd + S 快速保存"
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
                            ? '保存新版本'
                            : '提交变更 PR'}
                      </button>
                    )}
                  </div>
                </div>

                {/* Markdown 快捷工具栏 + 状态提示 */}
                <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                  {renderMarkdownToolbar('edit')}
                  <span className="font-mono text-[10.5px] text-[var(--wp-text-faint)]">
                    Ctrl/Cmd+S 保存 · Ctrl+V 粘贴图片 ·{' '}
                    {hasUnsavedChanges ? '有未保存改动' : '已与当前版本一致'}
                  </span>
                </div>

                {editPaneMode === 'diff' ? (
                  <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-[var(--wp-border)] bg-[var(--wp-code-bg)]">
                    <div className="flex items-center justify-between border-b border-[var(--wp-border)] bg-[var(--wp-elevated)] px-4 py-2 font-mono text-[11px] text-[var(--wp-text-muted)]">
                      <span>保存前逐行改动预览（对比当前生效版本）</span>
                      <span className="tabular-nums">
                        <span className="mr-2 text-emerald-400">+{editDiffStats.added}</span>
                        <span className="text-rose-400">-{editDiffStats.removed}</span>
                      </span>
                    </div>
                    <div className="flex-1 overflow-auto font-mono text-[12px] leading-5">
                      {editDiffLines.map((line, i) => {
                        const rowCls =
                          line.kind === 'add'
                            ? 'bg-emerald-500/12 text-emerald-300'
                            : line.kind === 'del'
                              ? 'bg-rose-500/12 text-rose-300'
                              : 'text-[var(--wp-text-secondary)]'
                        const sign =
                          line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ' '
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
                  <div
                    className={`grid min-h-0 flex-1 gap-4 ${
                      editPaneMode === 'split' ? 'grid-cols-2' : 'grid-cols-1'
                    }`}
                  >
                    <textarea
                      ref={editTextareaRef}
                      value={editDraft}
                      readOnly={isViewer}
                      onChange={(e) => setEditDraft(e.target.value)}
                      onPaste={(e) => handleEditorPaste(e, 'edit')}
                      onScroll={() => handleSplitScroll('editor')}
                      className="wp-tactile-card resize-none rounded-xl p-4 font-mono text-[13px] leading-6 text-[var(--wp-text)] outline-none focus:border-[var(--wp-accent)]"
                    />
                    {editPaneMode === 'split' && (
                      <div
                        ref={editPreviewRef}
                        onScroll={() => handleSplitScroll('preview')}
                        className="wp-paper-sheet overflow-y-auto rounded-xl px-7 py-6"
                      >
                        <MarkdownRenderer content={editDraft} onEntityClick={onJumpToRag} />
                      </div>
                    )}
                  </div>
                )}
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

                      <div className="flex items-center gap-2 font-mono text-[10.5px] text-[var(--wp-text-faint)] tabular-nums">
                        <button
                          type="button"
                          onClick={() => {
                            loadVersions(activeDoc.id)
                            setReaderMode('history')
                          }}
                          className="rounded border border-[var(--wp-border)] bg-[var(--wp-sub)] px-1.5 py-0.5 text-[10px] text-[var(--wp-text-secondary)] transition hover:border-[var(--wp-accent)]/40 hover:text-[var(--wp-accent-text)]"
                          title="查看本文档历史版本与 Diff"
                        >
                          v{versions[0]?.versionNumber ?? 1}
                          {versions[0]?.tag ? ` · ${versions[0].tag}` : ''}
                        </button>
                        <span>
                          {chunks.length} CHUNKS · {(activeDoc.sizeBytes / 1024).toFixed(1)} KB
                        </span>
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
                              className={`wp-tactile-card group relative grid cursor-pointer grid-cols-[1fr_124px] gap-5 rounded-xl px-4 py-3.5 transition ${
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
                                <div className="space-y-1.5">
                                  <div className="text-[10px] text-[var(--wp-text-faint)]">
                                    L{chunk.startLine}–{chunk.endLine}
                                  </div>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      jumpFromChunkToReader(chunk)
                                    }}
                                    className="inline-flex items-center gap-0.5 rounded border border-[var(--wp-border)] bg-[var(--wp-sub)] px-1.5 py-0.5 font-sans text-[10.5px] text-[var(--wp-text-secondary)] transition hover:border-[var(--wp-accent)]/40 hover:text-[var(--wp-accent-text)]"
                                  >
                                    <span>定位正文</span>
                                    <ArrowUpRight className="h-2.5 w-2.5" />
                                  </button>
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
            选择左侧文档以开始富文本阅读（支持公式、图表、版本历史与切片对照）
          </div>
        )}
      </div>
    </div>
  )
}
