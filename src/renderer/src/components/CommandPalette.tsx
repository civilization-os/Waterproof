import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  Search,
  FileText,
  Sparkles,
  Orbit,
  Server,
  Sun,
  Moon,
  Cpu,
  Compass,
  Plus,
  Users,
  Home
} from 'lucide-react'
import type { ConstellationNode, DocumentRecord, WorkspaceSummary } from '@core/types'
import type { ActiveTab } from '../types'

interface CommandPaletteProps {
  open: boolean
  documents: DocumentRecord[]
  nodes: ConstellationNode[]
  workspaces: WorkspaceSummary[]
  activeWorkspaceId: string
  resolvedTheme: 'dark' | 'light'
  onToggleTheme: () => void
  onClose: () => void
  onSelectDoc: (docId: string) => void
  onSelectNode: (nodeId: string) => void
  onSelectWorkspace: (workspaceId: string) => void
  onOpenCreateWorkspace: () => void
  onRunRag: (query: string) => void
  onSwitchTab: (tab: ActiveTab) => void
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  documents,
  nodes,
  workspaces,
  activeWorkspaceId,
  resolvedTheme,
  onToggleTheme,
  onClose,
  onSelectDoc,
  onSelectNode,
  onSelectWorkspace,
  onOpenCreateWorkspace,
  onRunRag,
  onSwitchTab
}) => {
  const [input, setInput] = useState('')
  const [selectedIndex, setSelectedIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([])

  useEffect(() => {
    if (open) {
      setInput('')
      setSelectedIndex(0)
      setTimeout(() => inputRef.current?.focus(), 20)
    }
  }, [open])

  const matchedWorkspaces = useMemo(() => {
    const q = input.trim().toLowerCase()
    if (!q) return workspaces.slice(0, 4)
    return workspaces
      .filter(
        (w) =>
          w.name.toLowerCase().includes(q) ||
          w.description.toLowerCase().includes(q)
      )
      .slice(0, 5)
  }, [workspaces, input])

  const matchedDocs = useMemo(() => {
    const q = input.trim().toLowerCase()
    if (!q) return documents.slice(0, 4)
    return documents
      .filter(
        (d) =>
          d.title.toLowerCase().includes(q) ||
          d.path.toLowerCase().includes(q)
      )
      .slice(0, 5)
  }, [documents, input])

  const matchedEntities = useMemo(() => {
    const q = input.trim().toLowerCase()
    const ents = nodes.filter((n) => n.kind === 'entity')
    if (!q) return ents.slice(0, 4)
    return ents
      .filter(
        (n) =>
          n.label.toLowerCase().includes(q) ||
          n.aliases.some((a) => a.toLowerCase().includes(q))
      )
      .slice(0, 5)
  }, [nodes, input])

  const quickActions = useMemo(
    () => [
      {
        id: 'act-new-team',
        label: '新建项目组',
        icon: <Plus className="h-3.5 w-3.5 text-[var(--wp-accent)]" />,
        run: () => onOpenCreateWorkspace()
      },
      {
        id: 'act-discover',
        label: '发现项目组',
        icon: <Compass className="h-3.5 w-3.5 text-[var(--wp-emerald)]" />,
        run: () => onSwitchTab('discover')
      },
      {
        id: 'act-constellation',
        label: '知识星图',
        icon: <Orbit className="h-3.5 w-3.5 text-[var(--wp-emerald)]" />,
        run: () => onSwitchTab('constellation')
      },
      {
        id: 'act-rag',
        label: 'RAG 检索',
        icon: <Sparkles className="h-3.5 w-3.5 text-[var(--wp-accent)]" />,
        run: () => onSwitchTab('rag')
      },
      {
        id: 'act-models',
        label: '本地模型',
        icon: <Cpu className="h-3.5 w-3.5 text-amber-400" />,
        run: () => onSwitchTab('models')
      },
      {
        id: 'act-mcp',
        label: 'MCP 服务',
        icon: <Server className="h-3.5 w-3.5 text-sky-500" />,
        run: () => onSwitchTab('mcp')
      },
      {
        id: 'act-theme',
        label: resolvedTheme === 'dark' ? '浅色主题' : '深色主题',
        icon:
          resolvedTheme === 'dark' ? (
            <Sun className="h-3.5 w-3.5 text-amber-400" />
          ) : (
            <Moon className="h-3.5 w-3.5 text-indigo-500" />
          ),
        run: () => onToggleTheme()
      }
    ],
    [onOpenCreateWorkspace, onSwitchTab, onToggleTheme, resolvedTheme]
  )

  const flatRunners = useMemo(() => {
    const runners: Array<() => void> = []
    if (input.trim()) {
      const q = input.trim()
      runners.push(() => onRunRag(q))
    }
    for (const act of quickActions) {
      runners.push(act.run)
    }
    for (const ws of matchedWorkspaces) {
      runners.push(() => onSelectWorkspace(ws.id))
    }
    for (const doc of matchedDocs) {
      runners.push(() => onSelectDoc(doc.id))
    }
    for (const node of matchedEntities) {
      runners.push(() => onSelectNode(node.id))
    }
    return runners
  }, [
    input,
    quickActions,
    matchedWorkspaces,
    matchedDocs,
    matchedEntities,
    onRunRag,
    onSelectWorkspace,
    onSelectDoc,
    onSelectNode
  ])

  useEffect(() => {
    setSelectedIndex(0)
  }, [input])

  useEffect(() => {
    if (selectedIndex >= flatRunners.length) {
      setSelectedIndex(Math.max(0, flatRunners.length - 1))
    }
  }, [flatRunners.length, selectedIndex])

  useEffect(() => {
    const el = itemRefs.current[selectedIndex]
    if (el) {
      el.scrollIntoView({ block: 'nearest' })
    }
  }, [selectedIndex])

  if (!open) return null

  const hasQuery = Boolean(input.trim())
  const quickOffset = hasQuery ? 1 : 0
  const wsOffset = quickOffset + quickActions.length
  const docOffset = wsOffset + matchedWorkspaces.length
  const entityOffset = docOffset + matchedDocs.length

  const runAtIndex = (idx: number) => {
    const fn = flatRunners[idx]
    if (!fn) return
    fn()
    onClose()
  }

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/45 pt-[12vh] backdrop-blur-[2px]"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="全局命令与检索面板"
        className="wp-tactile-card w-full max-w-[576px] overflow-hidden rounded-2xl border-[var(--wp-border-strong)] shadow-2xl"
      >
        <div className="flex items-center gap-3 border-b border-[var(--wp-border)] bg-[var(--wp-sub)] px-4 py-3">
          <Search className="h-4 w-4 text-[var(--wp-accent)]" />
          <input
            ref={inputRef}
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault()
                onClose()
              } else if (e.key === 'ArrowDown') {
                e.preventDefault()
                if (flatRunners.length > 0) {
                  setSelectedIndex((prev) => (prev + 1) % flatRunners.length)
                }
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                if (flatRunners.length > 0) {
                  setSelectedIndex(
                    (prev) => (prev - 1 + flatRunners.length) % flatRunners.length
                  )
                }
              } else if (e.key === 'Enter') {
                e.preventDefault()
                runAtIndex(selectedIndex)
              }
            }}
            placeholder="搜索文档、定位星图实体，或方向键挑选 / 回车发起 RAG..."
            className="w-full bg-transparent text-[13.5px] text-[var(--wp-text-strong)] placeholder-[var(--wp-text-faint)] outline-none"
          />
          <kbd className="rounded border border-[var(--wp-border-strong)] bg-[var(--wp-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--wp-text-muted)] shadow-2xs">
            ESC
          </kbd>
        </div>

        <div className="max-h-[380px] overflow-y-auto p-2 text-[12.5px]">
          {hasQuery && (
            <button
              ref={(el) => {
                itemRefs.current[0] = el
              }}
              onMouseEnter={() => setSelectedIndex(0)}
              onClick={() => runAtIndex(0)}
              className={`mb-1 flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left transition ${
                selectedIndex === 0
                  ? 'bg-[var(--wp-accent-soft)] text-[var(--wp-accent-text)] ring-1 ring-[var(--wp-accent)]/50'
                  : 'bg-[var(--wp-accent-soft)]/55 text-[var(--wp-accent-text)] hover:opacity-90'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>使用高级 RAG 检索: “{input.trim()}”</span>
            </button>
          )}

          <div className="px-2 py-1 text-[10.5px] font-medium text-[var(--wp-text-muted)]">
            快捷视图与操作
          </div>
          <div className="mb-2 flex flex-wrap gap-1.5">
            {quickActions.map((act, i) => {
              const idx = quickOffset + i
              const active = selectedIndex === idx
              return (
                <button
                  key={act.id}
                  ref={(el) => {
                    itemRefs.current[idx] = el
                  }}
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onClick={() => runAtIndex(idx)}
                  className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 transition ${
                    active
                      ? 'border-[var(--wp-accent)]/60 bg-[var(--wp-active)] font-medium text-[var(--wp-text-strong)]'
                      : 'border-transparent text-[var(--wp-text-secondary)] hover:border-[var(--wp-border)] hover:bg-[var(--wp-sub)]'
                  }`}
                >
                  {act.icon}
                  {act.label}
                </button>
              )
            })}
          </div>

          {matchedWorkspaces.length > 0 && (
            <>
              <div className="px-2 py-1 text-[10.5px] font-medium text-[var(--wp-text-muted)]">
                切换工作区 / 项目组
              </div>
              {matchedWorkspaces.map((ws, i) => {
                const idx = wsOffset + i
                const active = selectedIndex === idx
                const isCurrent = ws.id === activeWorkspaceId
                return (
                  <button
                    key={ws.id}
                    ref={(el) => {
                      itemRefs.current[idx] = el
                    }}
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={() => runAtIndex(idx)}
                    className={`flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left transition ${
                      active
                        ? 'bg-[var(--wp-active)] text-[var(--wp-text-strong)] ring-1 ring-[var(--wp-accent)]/40'
                        : 'text-[var(--wp-text)] hover:bg-[var(--wp-hover)]'
                    }`}
                  >
                    <span className="flex items-center gap-2 truncate">
                      <span
                        className="flex h-4 w-4 shrink-0 items-center justify-center rounded text-white"
                        style={{ backgroundColor: ws.color }}
                      >
                        {ws.kind === 'personal' ? (
                          <Home className="h-2.5 w-2.5" />
                        ) : (
                          <Users className="h-2.5 w-2.5" />
                        )}
                      </span>
                      <span className="truncate">{ws.name}</span>
                      {isCurrent && (
                        <span className="rounded bg-[var(--wp-accent-soft)] px-1.5 py-0.2 font-mono text-[10px] text-[var(--wp-accent-text)]">
                          当前
                        </span>
                      )}
                    </span>
                    <span className="font-mono text-[11px] text-[var(--wp-text-faint)] tabular-nums">
                      {ws.docCount} 篇 · r{ws.revision}
                    </span>
                  </button>
                )
              })}
            </>
          )}

          {matchedDocs.length > 0 && (
            <>
              <div className="px-2 py-1 text-[10.5px] font-medium text-[var(--wp-text-muted)]">
                本地文档
              </div>
              {matchedDocs.map((doc, i) => {
                const idx = docOffset + i
                const active = selectedIndex === idx
                return (
                  <button
                    key={doc.id}
                    ref={(el) => {
                      itemRefs.current[idx] = el
                    }}
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={() => runAtIndex(idx)}
                    className={`flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left transition ${
                      active
                        ? 'bg-[var(--wp-active)] text-[var(--wp-text-strong)] ring-1 ring-[var(--wp-accent)]/40'
                        : 'text-[var(--wp-text)] hover:bg-[var(--wp-hover)]'
                    }`}
                  >
                    <span className="flex items-center gap-2 truncate">
                      <FileText
                        className={`h-3.5 w-3.5 ${
                          active ? 'text-[var(--wp-accent)]' : 'text-[var(--wp-text-muted)]'
                        }`}
                      />
                      {doc.title}
                    </span>
                    <span className="font-mono text-[11px] text-[var(--wp-text-faint)]">
                      {doc.path}
                    </span>
                  </button>
                )
              })}
            </>
          )}

          {matchedEntities.length > 0 && (
            <>
              <div className="mt-1 px-2 py-1 text-[10.5px] font-medium text-[var(--wp-text-muted)]">
                星图实体节点
              </div>
              {matchedEntities.map((node, i) => {
                const idx = entityOffset + i
                const active = selectedIndex === idx
                return (
                  <button
                    key={node.id}
                    ref={(el) => {
                      itemRefs.current[idx] = el
                    }}
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={() => runAtIndex(idx)}
                    className={`flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left transition ${
                      active
                        ? 'bg-[var(--wp-active)] text-[var(--wp-text-strong)] ring-1 ring-[var(--wp-accent)]/40'
                        : 'text-[var(--wp-text)] hover:bg-[var(--wp-hover)]'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <Orbit className="h-3.5 w-3.5 text-[var(--wp-accent)]" />
                      {node.label}
                    </span>
                    <span className="text-[11px] text-[var(--wp-text-faint)]">
                      {node.docIds.length} 篇文档
                    </span>
                  </button>
                )
              })}
            </>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-[var(--wp-border)] bg-[var(--wp-sub)] px-4 py-1.5 font-mono text-[10.5px] text-[var(--wp-text-faint)]">
          <span>↑↓ 选择定位 · ↵ 执行 / 跳转</span>
          <span>ESC 关闭</span>
        </div>
      </div>
    </div>
  )
}
