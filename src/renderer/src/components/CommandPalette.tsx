import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Search, FileText, Sparkles, Orbit, Server, Sun, Moon } from 'lucide-react'
import type { ConstellationNode, DocumentRecord } from '@core/types'
import type { ActiveTab } from '../types'

interface CommandPaletteProps {
  open: boolean
  documents: DocumentRecord[]
  nodes: ConstellationNode[]
  resolvedTheme: 'dark' | 'light'
  onToggleTheme: () => void
  onClose: () => void
  onSelectDoc: (docId: string) => void
  onSelectNode: (nodeId: string) => void
  onRunRag: (query: string) => void
  onSwitchTab: (tab: ActiveTab) => void
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  documents,
  nodes,
  resolvedTheme,
  onToggleTheme,
  onClose,
  onSelectDoc,
  onSelectNode,
  onRunRag,
  onSwitchTab
}) => {
  const [input, setInput] = useState('')
  const inputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (open) {
      setInput('')
      setTimeout(() => inputRef.current?.focus(), 20)
    }
  }, [open])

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

  if (!open) return null

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/45 pt-[12vh] backdrop-blur-[2px]"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[560px] overflow-hidden rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-elevated)] shadow-2xl"
      >
        <div className="flex items-center gap-3 border-b border-[var(--wp-border)] px-4 py-3">
          <Search className="h-4 w-4 text-[var(--wp-accent)]" />
          <input
            ref={inputRef}
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose()
              if (e.key === 'Enter' && input.trim()) {
                onRunRag(input.trim())
                onClose()
              }
            }}
            placeholder="搜索文档、定位星图实体，或回车直接发起 RAG 检索..."
            className="w-full bg-transparent text-[13.5px] text-[var(--wp-text-strong)] placeholder-[var(--wp-text-faint)] outline-none"
          />
          <span className="rounded border border-[var(--wp-border)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--wp-text-muted)]">
            ESC
          </span>
        </div>

        <div className="max-h-[380px] overflow-y-auto p-2 text-[12.5px]">
          {input.trim() && (
            <button
              onClick={() => {
                onRunRag(input.trim())
                onClose()
              }}
              className="mb-1 flex w-full items-center gap-2.5 rounded-lg bg-[var(--wp-accent-soft)] px-3 py-2 text-left text-[var(--wp-accent-text)] transition hover:opacity-90"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>使用高级 RAG 检索: “{input.trim()}”</span>
            </button>
          )}

          <div className="px-2 py-1 text-[10.5px] font-medium text-[var(--wp-text-muted)]">
            快捷视图与操作
          </div>
          <div className="mb-2 grid grid-cols-4 gap-1">
            <button
              onClick={() => {
                onSwitchTab('constellation')
                onClose()
              }}
              className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[var(--wp-text-secondary)] hover:bg-[var(--wp-hover)]"
            >
              <Orbit className="h-3.5 w-3.5 text-[var(--wp-emerald)]" />
              知识星图
            </button>
            <button
              onClick={() => {
                onSwitchTab('rag')
                onClose()
              }}
              className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[var(--wp-text-secondary)] hover:bg-[var(--wp-hover)]"
            >
              <Sparkles className="h-3.5 w-3.5 text-[var(--wp-accent)]" />
              RAG 检索
            </button>
            <button
              onClick={() => {
                onSwitchTab('models')
                onClose()
              }}
              className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[var(--wp-text-secondary)] hover:bg-[var(--wp-hover)]"
            >
              <Sparkles className="h-3.5 w-3.5 text-amber-400" />
              本地模型
            </button>
            <button
              onClick={() => {
                onSwitchTab('mcp')
                onClose()
              }}
              className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[var(--wp-text-secondary)] hover:bg-[var(--wp-hover)]"
            >
              <Server className="h-3.5 w-3.5 text-sky-500" />
              MCP 服务
            </button>
            <button
              onClick={() => {
                onToggleTheme()
                onClose()
              }}
              className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[var(--wp-text-secondary)] hover:bg-[var(--wp-hover)]"
            >
              {resolvedTheme === 'dark' ? (
                <Sun className="h-3.5 w-3.5 text-amber-400" />
              ) : (
                <Moon className="h-3.5 w-3.5 text-indigo-500" />
              )}
              {resolvedTheme === 'dark' ? '浅色主题' : '深色主题'}
            </button>
          </div>

          {matchedDocs.length > 0 && (
            <>
              <div className="px-2 py-1 text-[10.5px] font-medium text-[var(--wp-text-muted)]">
                本地文档
              </div>
              {matchedDocs.map((doc) => (
                <button
                  key={doc.id}
                  onClick={() => {
                    onSelectDoc(doc.id)
                    onClose()
                  }}
                  className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-[var(--wp-text)] hover:bg-[var(--wp-hover)]"
                >
                  <span className="flex items-center gap-2 truncate">
                    <FileText className="h-3.5 w-3.5 text-[var(--wp-text-muted)]" />
                    {doc.title}
                  </span>
                  <span className="font-mono text-[11px] text-[var(--wp-text-faint)]">
                    {doc.path}
                  </span>
                </button>
              ))}
            </>
          )}

          {matchedEntities.length > 0 && (
            <>
              <div className="mt-1 px-2 py-1 text-[10.5px] font-medium text-[var(--wp-text-muted)]">
                星图实体节点
              </div>
              {matchedEntities.map((node) => (
                <button
                  key={node.id}
                  onClick={() => {
                    onSelectNode(node.id)
                    onClose()
                  }}
                  className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-[var(--wp-text)] hover:bg-[var(--wp-hover)]"
                >
                  <span className="flex items-center gap-2">
                    <Orbit className="h-3.5 w-3.5 text-[var(--wp-accent)]" />
                    {node.label}
                  </span>
                  <span className="text-[11px] text-[var(--wp-text-faint)]">
                    {node.docIds.length} 篇文档
                  </span>
                </button>
              ))}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
