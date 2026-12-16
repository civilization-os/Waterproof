import React, { useEffect, useState } from 'react'
import {
  BookOpen,
  Orbit,
  Sparkles,
  Server,
  Settings,
  Droplet,
  Folder,
  Lock,
  Plus,
  Search,
  Sun,
  Moon,
  Cpu,
  Trash2,
  PanelLeftClose,
  PanelLeftOpen
} from 'lucide-react'
import type {
  AppUpdateState,
  KnowledgeSnapshot,
  LlamaEngineStatus,
  McpStateSnapshot,
  ThemePreference
} from '@core/types'
import type { ActiveTab } from './types'
import { DocumentsView } from './components/DocumentsView'
import { ConstellationView } from './components/ConstellationView'
import { RagView } from './components/RagView'
import { ModelsView } from './components/ModelsView'
import { McpView } from './components/McpView'
import { SettingsView } from './components/SettingsView'
import { CommandPalette } from './components/CommandPalette'

function resolveTheme(pref: ThemePreference): 'dark' | 'light' {
  if (pref === 'light' || pref === 'dark') return pref
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'
}

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('documents')
  const [snapshot, setSnapshot] = useState<KnowledgeSnapshot | null>(null)
  const [mcpState, setMcpState] = useState<McpStateSnapshot | null>(null)
  const [selectedCollectionId, setSelectedCollectionId] = useState<string | null>(null)
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null)
  const [constellationNodeId, setConstellationNodeId] = useState<string | null>(null)
  const [ragInitialQuery, setRagInitialQuery] = useState<string | undefined>(undefined)
  const [ragFocusNode, setRagFocusNode] = useState<{ id: string; label: string } | null>(null)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [creatingCollection, setCreatingCollection] = useState(false)
  const [newColName, setNewColName] = useState('')
  const [confirmDeleteColId, setConfirmDeleteColId] = useState<string | null>(null)
  const [themePref, setThemePref] = useState<ThemePreference>('dark')
  const [resolvedTheme, setResolvedTheme] = useState<'dark' | 'light'>('dark')
  const [engineStatus, setEngineStatus] = useState<LlamaEngineStatus | null>(null)
  const [updateState, setUpdateState] = useState<AppUpdateState | null>(null)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)

  const applyTheme = async (pref: ThemePreference, persistToMain = true) => {
    const resolved = resolveTheme(pref)
    setThemePref(pref)
    setResolvedTheme(resolved)
    document.documentElement.setAttribute('data-theme', resolved)
    if (persistToMain) {
      await window.waterproof.app.setTheme(resolved, pref)
    }
  }

  const refreshAll = async () => {
    const [kbSnap, mcpSnap, modelsSnap, updState] = await Promise.all([
      window.waterproof.kb.getSnapshot(),
      window.waterproof.mcp.getState(),
      window.waterproof.models.getState(),
      window.waterproof.app.getUpdateState()
    ])
    setSnapshot(kbSnap)
    setMcpState(mcpSnap)
    setEngineStatus(modelsSnap.engine)
    setUpdateState(updState)
    const savedTheme = mcpSnap.config.theme ?? 'dark'
    await applyTheme(savedTheme, false)
    if (!selectedDocId && kbSnap.documents.length > 0) {
      setSelectedDocId(kbSnap.documents[0].id)
    }
  }

  useEffect(() => {
    refreshAll()
    const unsubLog = window.waterproof.mcp.onLogAdded((log) => {
      setMcpState((prev) =>
        prev ? { ...prev, logs: [log, ...prev.logs].slice(0, 120) } : prev
      )
    })
    const unsubStatus = window.waterproof.mcp.onStatusChanged((status) => {
      setMcpState((prev) => (prev ? { ...prev, status } : prev))
    })
    const unsubEngine = window.waterproof.models.onEngineChanged((eng) => {
      setEngineStatus(eng)
    })
    const unsubKb = window.waterproof.kb.onChanged(() => {
      window.waterproof.kb.getSnapshot().then(setSnapshot)
    })
    const unsubUpdate = window.waterproof.app.onUpdateChanged((nextUpdate) => {
      setUpdateState(nextUpdate)
    })

    const mq = window.matchMedia('(prefers-color-scheme: light)')
    const onSystemThemeChange = () => {
      setThemePref((cur) => {
        if (cur === 'system') {
          const r = resolveTheme('system')
          setResolvedTheme(r)
          document.documentElement.setAttribute('data-theme', r)
          window.waterproof.app.setTheme(r, 'system')
        }
        return cur
      })
    }
    mq.addEventListener('change', onSystemThemeChange)

    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPaletteOpen((v) => !v)
        return
      }
      if ((e.ctrlKey || e.metaKey) && e.key === '\\') {
        e.preventDefault()
        setSidebarCollapsed((v) => !v)
        return
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey) {
        if (e.key === '1') setActiveTab('documents')
        else if (e.key === '2') setActiveTab('constellation')
        else if (e.key === '3') setActiveTab('rag')
        else if (e.key === '4') setActiveTab('mcp')
        else if (e.key === '5') setActiveTab('models')
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      unsubLog()
      unsubStatus()
      unsubEngine()
      unsubKb()
      unsubUpdate()
      mq.removeEventListener('change', onSystemThemeChange)
      window.removeEventListener('keydown', onKeyDown)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const isMac = window.waterproof.app.platform === 'darwin'

  useEffect(() => {
    if (!confirmDeleteColId) return
    const timer = setTimeout(() => setConfirmDeleteColId(null), 4500)
    return () => clearTimeout(timer)
  }, [confirmDeleteColId])

  const handleCreateCollection = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newColName.trim()) return
    const created = await window.waterproof.kb.createCollection(newColName.trim())
    setNewColName('')
    setCreatingCollection(false)
    setSelectedCollectionId(created.id)
    await refreshAll()
  }

  const handleDeleteCollection = async (colId: string) => {
    await window.waterproof.kb.deleteCollection(colId)
    setConfirmDeleteColId(null)
    if (selectedCollectionId === colId) {
      setSelectedCollectionId(null)
    }
    const nextSnap = await window.waterproof.kb.getSnapshot()
    setSnapshot(nextSnap)
    if (selectedDocId && !nextSnap.documents.some((d) => d.id === selectedDocId)) {
      setSelectedDocId(nextSnap.documents[0]?.id ?? null)
    }
  }

  if (!snapshot || !mcpState) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-[var(--wp-sidebar)] text-[13px] text-[var(--wp-text-muted)]">
        正在加载本地知识库与星图索引...
      </div>
    )
  }

  const primaryNavItems: Array<{
    key: ActiveTab
    label: string
    icon: React.ReactNode
    hint?: string
  }> = [
    { key: 'documents', label: '文档库', icon: <BookOpen className="h-3.5 w-3.5" />, hint: 'Alt 1' },
    { key: 'constellation', label: '知识星图', icon: <Orbit className="h-3.5 w-3.5" />, hint: 'Alt 2' },
    { key: 'rag', label: 'RAG 检索', icon: <Sparkles className="h-3.5 w-3.5" />, hint: 'Alt 3' }
  ]

  const capabilityNavItems: Array<{
    key: ActiveTab
    label: string
    icon: React.ReactNode
    badge: React.ReactNode
  }> = [
    {
      key: 'mcp',
      label: 'MCP 服务',
      icon: <Server className="h-3.5 w-3.5" />,
      badge: (
        <span className="flex items-center gap-1 font-mono text-[10px] text-[var(--wp-text-faint)] tabular-nums">
          <span
            className="h-1.5 w-1.5 rounded-full"
            style={{
              backgroundColor: mcpState.status.running
                ? 'var(--wp-emerald)'
                : 'var(--wp-text-faint)'
            }}
          />
          :{mcpState.status.port}
        </span>
      )
    },
    {
      key: 'models',
      label: '本地模型',
      icon: <Cpu className="h-3.5 w-3.5" />,
      badge: engineStatus ? (
        <span className="rounded bg-[var(--wp-hover)] px-1.5 py-0.2 font-mono text-[10px] uppercase text-[var(--wp-accent-text)]">
          {engineStatus.activeTier}
        </span>
      ) : null
    }
  ]

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[var(--wp-sidebar)] text-[var(--wp-text)] transition-colors duration-150">
      {/* 42px 一体式标题栏 */}
      <header className="app-drag flex h-[42px] shrink-0 items-center justify-between border-b border-[var(--wp-border)] bg-[var(--wp-sidebar)] px-4">
        <div className={`flex items-center gap-2 ${isMac ? 'pl-16' : ''}`}>
          <button
            type="button"
            onClick={() => setSidebarCollapsed((v) => !v)}
            title={
              sidebarCollapsed
                ? `展开侧栏 (${isMac ? '⌘\\' : 'Ctrl+\\'})`
                : `收起侧栏 (${isMac ? '⌘\\' : 'Ctrl+\\'})`
            }
            className="app-no-drag flex h-[24px] w-[24px] items-center justify-center rounded-md text-[var(--wp-text-muted)] transition hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen className="h-3.5 w-3.5 text-[var(--wp-accent)]" />
            ) : (
              <PanelLeftClose className="h-3.5 w-3.5" />
            )}
          </button>
          <Droplet className="h-3.5 w-3.5 text-[var(--wp-accent)]" />
          <span className="text-[12.5px] font-medium tracking-tight text-[var(--wp-text-strong)]">
            Waterproof
          </span>
        </div>

        {/* 居中 Raycast/Linear 风格命令搜索条 */}
        <button
          onClick={() => setPaletteOpen(true)}
          className="app-no-drag flex w-[380px] max-w-[42vw] items-center justify-between rounded-md border border-[var(--wp-border)] bg-[var(--wp-input)] px-3 py-1 text-[12px] text-[var(--wp-text-muted)] transition hover:border-[var(--wp-border-strong)] hover:text-[var(--wp-text)]"
        >
          <span className="flex items-center gap-2">
            <Search className="h-3.5 w-3.5" />
            <span>搜索知识库、星图节点或发起 RAG...</span>
          </span>
          <span className="font-mono text-[10.5px] text-[var(--wp-text-faint)]">
            {isMac ? '⌘K' : 'Ctrl K'}
          </span>
        </button>

        {/* 右侧引擎档位 + 主题切换 + 静默 MCP 状态胶囊 */}
        <div className={`app-no-drag flex items-center gap-2 ${isMac ? '' : 'pr-[138px]'}`}>
          {engineStatus && (
            <button
              onClick={() => setActiveTab('models')}
              title="点击管理内置 llama.cpp 模型组合"
              className="hidden items-center gap-1.5 rounded-md border border-[var(--wp-border)] bg-[var(--wp-input)] px-2 py-1 font-mono text-[10.5px] uppercase text-[var(--wp-text-muted)] transition hover:border-[var(--wp-border-strong)] hover:text-[var(--wp-text-strong)] lg:flex"
            >
              <span>{engineStatus.backend}</span>
              <span className="opacity-40">·</span>
              <span className="text-[var(--wp-accent-text)]">{engineStatus.activeTier}</span>
            </button>
          )}
          <button
            onClick={() => applyTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
            title={resolvedTheme === 'dark' ? '切换至浅色主题' : '切换至深色主题'}
            className="flex h-[26px] w-[26px] items-center justify-center rounded-md border border-[var(--wp-border)] bg-[var(--wp-input)] text-[var(--wp-text-muted)] transition hover:border-[var(--wp-border-strong)] hover:text-[var(--wp-text-strong)]"
          >
            {resolvedTheme === 'dark' ? (
              <Sun className="h-3.5 w-3.5" />
            ) : (
              <Moon className="h-3.5 w-3.5" />
            )}
          </button>

          <button
            onClick={() => setActiveTab('mcp')}
            className="flex items-center gap-1.5 rounded-md border border-[var(--wp-border)] bg-[var(--wp-input)] px-2.5 py-1 font-mono text-[11px] text-[var(--wp-text-secondary)] transition hover:border-[var(--wp-border-strong)] hover:text-[var(--wp-text-strong)] tabular-nums"
          >
            <span
              className="h-1.5 w-1.5 rounded-full"
              style={{
                backgroundColor: mcpState.status.running
                  ? 'var(--wp-emerald)'
                  : 'var(--wp-text-faint)'
              }}
            />
            MCP :{mcpState.status.port}
          </button>
        </div>
      </header>

      {/* 主体工作区：204px 沉降极简侧栏（可折叠） + 主画布 */}
      <div className="flex min-h-0 flex-1">
        {!sidebarCollapsed && (
        <aside className="flex w-[204px] shrink-0 flex-col bg-[var(--wp-sidebar)] px-2.5 pb-2.5 pt-3">
          {/* 1. 核心工作区（高频主功能） */}
          <div className="mb-1 px-2.5 text-[10.5px] font-medium tracking-wide text-[var(--wp-text-faint)]">
            工作台
          </div>
          <nav className="space-y-0.5">
            {primaryNavItems.map((item) => {
              const active = activeTab === item.key
              return (
                <button
                  key={item.key}
                  onClick={() => setActiveTab(item.key)}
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
                    <span
                      className={
                        active ? 'text-[var(--wp-accent)]' : 'text-[var(--wp-text-muted)]'
                      }
                    >
                      {item.icon}
                    </span>
                    <span>{item.label}</span>
                  </span>
                  {item.hint && (
                    <span className="font-mono text-[10px] text-[var(--wp-text-faint)] opacity-0 transition group-hover:opacity-100">
                      {item.hint}
                    </span>
                  )}
                </button>
              )
            })}
          </nav>

          {/* 2. 能力与引擎 */}
          <div className="my-2.5 border-t border-[var(--wp-border)]" />
          <div className="mb-1 px-2.5 text-[10.5px] font-medium tracking-wide text-[var(--wp-text-faint)]">
            能力与引擎
          </div>
          <nav className="space-y-0.5">
            {capabilityNavItems.map((item) => {
              const active = activeTab === item.key
              return (
                <button
                  key={item.key}
                  onClick={() => setActiveTab(item.key)}
                  className={`relative flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-[12.5px] transition ${
                    active
                      ? 'bg-[var(--wp-active)] font-medium text-[var(--wp-text-strong)]'
                      : 'text-[var(--wp-text-muted)] hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]'
                  }`}
                >
                  {active && (
                    <span className="absolute left-0.5 top-1.5 bottom-1.5 w-[2.5px] rounded-full bg-[var(--wp-accent)]" />
                  )}
                  <span className="flex items-center gap-2.5">
                    <span
                      className={
                        active ? 'text-[var(--wp-accent)]' : 'text-[var(--wp-text-muted)]'
                      }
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

          <div className="my-2.5 border-t border-[var(--wp-border)]" />

          {/* 知识集清单 */}
          <div className="mb-1.5 flex items-center justify-between px-2.5 text-[11px] font-medium text-[var(--wp-text-muted)]">
            <span>知识集</span>
            <button
              onClick={() => setCreatingCollection((v) => !v)}
              title="新建知识集"
              className="rounded p-0.5 hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
            >
              <Plus className="h-3 w-3" />
            </button>
          </div>

          {creatingCollection && (
            <form onSubmit={handleCreateCollection} className="mb-2 px-1.5">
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
              onClick={() => {
                setSelectedCollectionId(null)
                setActiveTab('documents')
              }}
              className={`relative flex w-full items-center justify-between overflow-hidden rounded-md border px-2.5 py-1.5 text-[12px] transition ${
                selectedCollectionId === null && activeTab === 'documents'
                  ? 'border-[var(--wp-border-strong)] bg-[var(--wp-elevated)] font-medium text-[var(--wp-text-strong)] shadow-2xs'
                  : 'border-transparent text-[var(--wp-text-muted)] hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text)]'
              }`}
            >
              <span className="flex items-center gap-2 truncate">
                <span className="h-3.5 w-[3px] shrink-0 rounded-full bg-[var(--wp-accent)]" />
                <span className="truncate">全部卷宗</span>
              </span>
              <span className="rounded bg-[var(--wp-hover)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--wp-text-faint)] tabular-nums">
                {snapshot.documents.length}
              </span>
            </button>

            {snapshot.collections.map((col) => {
              const count = snapshot.documents.filter(
                (d) => d.collectionId === col.id
              ).length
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
                        onClick={() => handleDeleteCollection(col.id)}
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
                      setSelectedCollectionId(col.id)
                      setActiveTab('documents')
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

          {/* 4. 底部固定系统栏：置底设置入口 + 切片/节点统计 */}
          <div className="mt-1 flex items-center justify-between border-t border-[var(--wp-border)] pt-2">
            <button
              onClick={() => setActiveTab('settings')}
              className={`flex items-center gap-1.5 rounded-md px-2 py-1 text-[12px] transition ${
                activeTab === 'settings'
                  ? 'bg-[var(--wp-active)] font-medium text-[var(--wp-text-strong)]'
                  : 'text-[var(--wp-text-muted)] hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]'
              }`}
            >
              <Settings
                className={`h-3.5 w-3.5 ${
                  activeTab === 'settings' ? 'text-[var(--wp-accent)]' : ''
                }`}
              />
              <span>设置</span>
              {(updateState?.status === 'available' ||
                updateState?.status === 'downloaded') && (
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
        </aside>
        )}

        {/* 主功能画布：浅色主题下呈现 Arc/Craft 标志性微圆角纸感浮层 */}
        <main
          className={`min-w-0 flex-1 overflow-hidden border-l border-[var(--wp-border)] ${
            resolvedTheme === 'light'
              ? 'mr-1.5 mb-1.5 rounded-xl border border-[var(--wp-border)] shadow-sm'
              : ''
          }`}
        >
          {activeTab === 'documents' && (
            <DocumentsView
              collections={snapshot.collections}
              documents={snapshot.documents}
              selectedCollectionId={selectedCollectionId}
              selectedDocId={selectedDocId}
              onSelectDoc={setSelectedDocId}
              onImportFiles={async (colId, targetFolder) => {
                await window.waterproof.kb.importFilesDialog(colId, targetFolder)
                await refreshAll()
              }}
              onImportFolder={async (colId, targetFolder) => {
                await window.waterproof.kb.importFolderDialog(colId, targetFolder)
                await refreshAll()
              }}
              onCreateFolder={async (colId, folderPath) => {
                await window.waterproof.kb.createFolder(colId, folderPath)
                await refreshAll()
              }}
              onDeleteFolder={async (colId, folderPath) => {
                await window.waterproof.kb.deleteFolder(colId, folderPath)
                await refreshAll()
              }}
              onMoveDocument={async (docId, targetFolderPath) => {
                await window.waterproof.kb.moveDocument(docId, targetFolderPath)
                await refreshAll()
              }}
              onUpsertDoc={async (input) => {
                const res = await window.waterproof.kb.upsertDocument(input)
                setSelectedDocId(res.document.id)
                await refreshAll()
              }}
              onDeleteDoc={async (docId) => {
                await window.waterproof.kb.deleteDocument(docId)
                await refreshAll()
              }}
              onJumpToRag={(q) => {
                setRagFocusNode(null)
                setRagInitialQuery(q)
                setActiveTab('rag')
              }}
            />
          )}

          {activeTab === 'constellation' && (
            <ConstellationView
              graph={snapshot.constellation}
              collections={snapshot.collections}
              theme={resolvedTheme}
              initialSelectedNodeId={constellationNodeId}
              onLaunchRagWithNode={(nodeId, label) => {
                setRagFocusNode({ id: nodeId, label })
                setRagInitialQuery(label)
                setActiveTab('rag')
              }}
              onOpenDocument={(docId) => {
                setSelectedDocId(docId)
                setSelectedCollectionId(null)
                setActiveTab('documents')
              }}
            />
          )}

          {activeTab === 'rag' && (
            <RagView
              collections={snapshot.collections}
              initialQuery={ragInitialQuery}
              initialFocusNode={ragFocusNode}
              onClearFocusNode={() => setRagFocusNode(null)}
              onSendAsMcpSelfTest={async (q) => {
                await window.waterproof.mcp.runSelfTest(q)
              }}
              onOpenDocument={(docId) => {
                setSelectedDocId(docId)
                setSelectedCollectionId(null)
                setActiveTab('documents')
              }}
            />
          )}

          {activeTab === 'models' && <ModelsView />}

          {activeTab === 'mcp' && (
            <McpView
              config={mcpState.config}
              status={mcpState.status}
              logs={mcpState.logs}
              collections={snapshot.collections}
              stdioCommandExample={snapshot.stdioCommandExample}
              onToggleServer={async (enabled) => {
                const status = await window.waterproof.mcp.toggleServer(enabled)
                setMcpState((prev) => (prev ? { ...prev, status } : prev))
              }}
              onToggleTool={async (name, enabled) => {
                const config = await window.waterproof.mcp.toggleTool(name, enabled)
                setMcpState((prev) => (prev ? { ...prev, config } : prev))
              }}
              onToggleCollectionMcp={async (colId, exposed) => {
                const collections = await window.waterproof.kb.toggleCollectionMcp(
                  colId,
                  exposed
                )
                setSnapshot((prev) => (prev ? { ...prev, collections } : prev))
              }}
              onClearLogs={async () => {
                await window.waterproof.mcp.clearLogs()
                setMcpState((prev) => (prev ? { ...prev, logs: [] } : prev))
              }}
              onRunSelfTest={async () => {
                await window.waterproof.mcp.runSelfTest('token 刷新怎么处理？')
              }}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsView
              config={mcpState.config}
              themePreference={themePref}
              onChangeTheme={(pref) => applyTheme(pref)}
              dataDir={snapshot.dataDir}
              totalDocs={snapshot.documents.length}
              totalChunks={snapshot.totalChunks}
              trashCount={snapshot.trashCount}
              updateState={updateState}
              onRefreshSnapshot={refreshAll}
              onCheckUpdates={async () => {
                const next = await window.waterproof.app.checkForUpdates()
                setUpdateState(next)
              }}
              onDownloadUpdate={async () => {
                const next = await window.waterproof.app.downloadUpdate()
                setUpdateState(next)
              }}
              onQuitAndInstall={() => window.waterproof.app.quitAndInstallUpdate()}
              onOpenExternal={(url) => window.waterproof.app.openExternal(url)}
              onSaveConfig={async (partial) => {
                const config = await window.waterproof.mcp.updateConfig(partial)
                const nextMcp = await window.waterproof.mcp.getState()
                setMcpState({ ...nextMcp, config })
              }}
              onResetDemoData={async () => {
                const snap = await window.waterproof.kb.resetDemoData()
                setSnapshot(snap)
                setSelectedDocId(snap.documents[0]?.id ?? null)
              }}
              onClearAllData={async () => {
                const snap = await window.waterproof.kb.clearAllData()
                setSnapshot(snap)
                setSelectedDocId(null)
              }}
            />
          )}
        </main>
      </div>

      <CommandPalette
        open={paletteOpen}
        documents={snapshot.documents}
        nodes={snapshot.constellation.nodes}
        resolvedTheme={resolvedTheme}
        onToggleTheme={() => applyTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
        onClose={() => setPaletteOpen(false)}
        onSelectDoc={(docId) => {
          setSelectedDocId(docId)
          setSelectedCollectionId(null)
          setActiveTab('documents')
        }}
        onSelectNode={(nodeId) => {
          setConstellationNodeId(nodeId)
          setActiveTab('constellation')
        }}
        onRunRag={(q) => {
          setRagFocusNode(null)
          setRagInitialQuery(q)
          setActiveTab('rag')
        }}
        onSwitchTab={setActiveTab}
      />
    </div>
  )
}
