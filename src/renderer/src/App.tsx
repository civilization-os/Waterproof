import React, { useEffect, useMemo, useState } from 'react'
import {
  Droplet,
  Search,
  Sun,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  ChevronRight
} from 'lucide-react'
import type {
  AppUpdateState,
  CollabHostStatus,
  CreateTeamWorkspaceInput,
  KnowledgeSnapshot,
  LlamaEngineStatus,
  McpStateSnapshot,
  ThemePreference,
  UpdateWorkspaceMetaInput,
  WorkspaceListSnapshot
} from '@core/types'
import type { ActiveTab } from './types'
import { WorkspaceRail } from './components/WorkspaceRail'
import { ContextSidebar } from './components/ContextSidebar'
import { CreateWorkspaceModal } from './components/CreateWorkspaceModal'
import { IdentityModal } from './components/IdentityModal'
import { DocumentsView } from './components/DocumentsView'
import { ConstellationView } from './components/ConstellationView'
import { RagView } from './components/RagView'
import { ChangeRequestsView } from './components/ChangeRequestsView'
import { MembersView } from './components/MembersView'
import { DiscoverView } from './components/DiscoverView'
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
  const [workspaceList, setWorkspaceList] = useState<WorkspaceListSnapshot | null>(null)
  const [hostStatus, setHostStatus] = useState<CollabHostStatus | null>(null)
  const [snapshot, setSnapshot] = useState<KnowledgeSnapshot | null>(null)
  const [mcpState, setMcpState] = useState<McpStateSnapshot | null>(null)
  const [selectedCollectionId, setSelectedCollectionId] = useState<string | null>(null)
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null)
  const [constellationNodeId, setConstellationNodeId] = useState<string | null>(null)
  const [ragInitialQuery, setRagInitialQuery] = useState<string | undefined>(undefined)
  const [ragFocusNode, setRagFocusNode] = useState<{ id: string; label: string } | null>(null)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [createModalOpen, setCreateModalOpen] = useState(false)
  const [identityModalOpen, setIdentityModalOpen] = useState(false)
  const [themePref, setThemePref] = useState<ThemePreference>('dark')
  const [resolvedTheme, setResolvedTheme] = useState<'dark' | 'light'>('dark')
  const [engineStatus, setEngineStatus] = useState<LlamaEngineStatus | null>(null)
  const [updateState, setUpdateState] = useState<AppUpdateState | null>(null)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)

  const activeWorkspace = useMemo(() => {
    if (!workspaceList) return null
    return (
      workspaceList.workspaces.find((w) => w.id === workspaceList.activeWorkspaceId) ??
      workspaceList.workspaces[0] ??
      null
    )
  }, [workspaceList])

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
    const [wsSnap, kbSnap, mcpSnap, modelsSnap, updState, hStatus] = await Promise.all([
      window.waterproof.workspace.list(),
      window.waterproof.kb.getSnapshot(),
      window.waterproof.mcp.getState(),
      window.waterproof.models.getState(),
      window.waterproof.app.getUpdateState(),
      window.waterproof.collab.getHostStatus()
    ])
    setWorkspaceList(wsSnap)
    setSnapshot(kbSnap)
    setMcpState(mcpSnap)
    setEngineStatus(modelsSnap.engine)
    setUpdateState(updState)
    setHostStatus(hStatus)
    const savedTheme = mcpSnap.config.theme ?? 'dark'
    await applyTheme(savedTheme, false)
    setSelectedDocId((prev) => {
      if (prev && kbSnap.documents.some((d) => d.id === prev)) return prev
      return kbSnap.documents[0]?.id ?? null
    })
  }

  const handleSwitchWorkspace = async (workspaceId: string) => {
    const res = await window.waterproof.workspace.switch(workspaceId)
    setWorkspaceList(res.workspaces)
    setSnapshot(res.snapshot)
    setSelectedCollectionId(null)
    setSelectedDocId(res.snapshot.documents[0]?.id ?? null)
    setConstellationNodeId(null)
    setRagFocusNode(null)
    // 如果从团队专属页面切回个人空间，或从发现大厅切换空间，回到文档库
    if (
      activeTab === 'discover' ||
      (res.snapshot.workspaceKind === 'personal' &&
        (activeTab === 'changes' || activeTab === 'members'))
    ) {
      setActiveTab('documents')
    }
  }

  const handleCreateTeamWorkspace = async (input: CreateTeamWorkspaceInput) => {
    const res = await window.waterproof.workspace.create(input)
    setWorkspaceList(res.workspaces)
    setSnapshot(res.snapshot)
    setSelectedCollectionId(null)
    setSelectedDocId(res.snapshot.documents[0]?.id ?? null)
    setActiveTab('documents')
  }

  const handleUpdateActiveWorkspace = async (patch: UpdateWorkspaceMetaInput) => {
    if (!activeWorkspace) return
    const nextList = await window.waterproof.workspace.update(activeWorkspace.id, patch)
    setWorkspaceList(nextList)
  }

  const handleDeleteActiveWorkspace = async () => {
    if (!activeWorkspace || activeWorkspace.kind !== 'team') return
    const res = await window.waterproof.workspace.delete(activeWorkspace.id)
    setWorkspaceList(res.workspaces)
    setSnapshot(res.snapshot)
    setSelectedCollectionId(null)
    setSelectedDocId(res.snapshot.documents[0]?.id ?? null)
    setActiveTab('documents')
  }

  const handleLeaveActiveWorkspace = async () => {
    if (!activeWorkspace || activeWorkspace.kind !== 'team') return
    const res = await window.waterproof.collab.leaveWorkspace(activeWorkspace.id)
    setWorkspaceList(res.workspaces)
    setSnapshot(res.snapshot)
    setSelectedCollectionId(null)
    setSelectedDocId(res.snapshot.documents[0]?.id ?? null)
    setActiveTab('documents')
  }

  const handleSyncActiveWorkspace = async () => {
    if (!activeWorkspace) return { synced: false, revision: 0, error: '无活跃工作区' }
    const res = await window.waterproof.collab.syncWorkspace(activeWorkspace.id)
    if (res.synced) {
      await refreshAll()
    }
    return res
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
    const unsubWs = window.waterproof.workspace.onChanged((nextWs) => {
      setWorkspaceList(nextWs)
    })
    const unsubHost = window.waterproof.collab.onHostStatusChanged((status) => {
      setHostStatus(status)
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
      unsubWs()
      unsubHost()
      unsubUpdate()
      mq.removeEventListener('change', onSystemThemeChange)
      window.removeEventListener('keydown', onKeyDown)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const isMac = window.waterproof.app.platform === 'darwin'

  if (!snapshot || !mcpState || !workspaceList || !activeWorkspace) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-[var(--wp-sidebar)] text-[13px] text-[var(--wp-text-muted)]">
        正在加载多工作区知识库与星图索引...
      </div>
    )
  }

  const handleCreateCollection = async (name: string) => {
    const created = await window.waterproof.kb.createCollection(name)
    setSelectedCollectionId(created.id)
    await refreshAll()
  }

  const handleDeleteCollection = async (colId: string) => {
    await window.waterproof.kb.deleteCollection(colId)
    if (selectedCollectionId === colId) {
      setSelectedCollectionId(null)
    }
    const [nextSnap, nextWs] = await Promise.all([
      window.waterproof.kb.getSnapshot(),
      window.waterproof.workspace.list()
    ])
    setSnapshot(nextSnap)
    setWorkspaceList(nextWs)
    if (selectedDocId && !nextSnap.documents.some((d) => d.id === selectedDocId)) {
      setSelectedDocId(nextSnap.documents[0]?.id ?? null)
    }
  }

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[var(--wp-sidebar)] text-[var(--wp-text)] transition-colors duration-150">
      {/* 42px 一体式标题栏 */}
      <header className="app-drag flex h-[42px] shrink-0 items-center justify-between border-b border-[var(--wp-border)] bg-[var(--wp-sidebar)] px-3.5">
        <div className={`flex min-w-0 items-center gap-2 ${isMac ? 'pl-16' : ''}`}>
          <button
            type="button"
            onClick={() => setSidebarCollapsed((v) => !v)}
            title={
              sidebarCollapsed
                ? `展开上下文侧栏 (${isMac ? '⌘\\' : 'Ctrl+\\'})`
                : `收起上下文侧栏 (${isMac ? '⌘\\' : 'Ctrl+\\'})`
            }
            className="app-no-drag flex h-[24px] w-[24px] items-center justify-center rounded-md text-[var(--wp-text-muted)] transition hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen className="h-3.5 w-3.5 text-[var(--wp-accent)]" />
            ) : (
              <PanelLeftClose className="h-3.5 w-3.5" />
            )}
          </button>
          <Droplet className="h-3.5 w-3.5 shrink-0 text-[var(--wp-accent)]" />
          <span className="text-[12.5px] font-medium tracking-tight text-[var(--wp-text-strong)]">
            Waterproof
          </span>
          <ChevronRight className="h-3 w-3 shrink-0 text-[var(--wp-text-faint)]" />
          <span className="flex min-w-0 items-center gap-1.5 text-[12px] text-[var(--wp-text-secondary)]">
            <span
              className="h-2 w-2 shrink-0 rounded-full"
              style={{
                backgroundColor:
                  activeTab === 'discover' ? 'var(--wp-emerald)' : activeWorkspace.color
              }}
            />
            <span className="max-w-[160px] truncate font-medium text-[var(--wp-text-strong)]">
              {activeTab === 'discover' ? '发现项目组' : activeWorkspace.name}
            </span>
          </span>
        </div>

        {/* 居中 Raycast/Linear 风格命令搜索条 */}
        <button
          type="button"
          onClick={() => setPaletteOpen(true)}
          className="app-no-drag flex w-[380px] max-w-[40vw] items-center justify-between rounded-md border border-[var(--wp-border)] bg-[var(--wp-input)] px-3 py-1 text-[12px] text-[var(--wp-text-muted)] transition hover:border-[var(--wp-border-strong)] hover:text-[var(--wp-text)]"
        >
          <span className="flex items-center gap-2 truncate">
            <Search className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">切换项目组、搜文档、星图或发起 RAG...</span>
          </span>
          <span className="ml-2 shrink-0 font-mono text-[10.5px] text-[var(--wp-text-faint)]">
            {isMac ? '⌘K' : 'Ctrl K'}
          </span>
        </button>

        {/* 右侧引擎档位 + 主题切换 + 静默 MCP 状态胶囊 */}
        <div className={`app-no-drag flex items-center gap-2 ${isMac ? '' : 'pr-[138px]'}`}>
          {engineStatus && (
            <button
              type="button"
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
            type="button"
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
            type="button"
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

      {/* 主体工作区：56px 空间轨 + 224px 上下文侧栏（可折叠） + 主画布 */}
      <div className="flex min-h-0 flex-1">
        <WorkspaceRail
          workspaces={workspaceList.workspaces}
          activeWorkspaceId={workspaceList.activeWorkspaceId}
          isDiscoverActive={activeTab === 'discover'}
          identity={workspaceList.identity}
          onSelectWorkspace={handleSwitchWorkspace}
          onOpenCreateModal={() => setCreateModalOpen(true)}
          onOpenDiscover={() => setActiveTab('discover')}
          onOpenIdentityModal={() => setIdentityModalOpen(true)}
        />

        {!sidebarCollapsed && activeTab !== 'discover' && (
          <ContextSidebar
            activeWorkspace={activeWorkspace}
            activeTab={activeTab}
            snapshot={snapshot}
            mcpState={mcpState}
            engineStatus={engineStatus}
            updateState={updateState}
            selectedCollectionId={selectedCollectionId}
            onSelectTab={setActiveTab}
            onSelectCollection={setSelectedCollectionId}
            onCreateCollection={handleCreateCollection}
            onDeleteCollection={handleDeleteCollection}
          />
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
              workspaceKind={activeWorkspace.kind}
              workspaceRole={activeWorkspace.myRole}
              workspaceRevision={snapshot.revision}
              onSelectDoc={setSelectedDocId}
              onSelectCollection={setSelectedCollectionId}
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
              onRenameFolder={async (colId, oldFolderPath, newFolderPath) => {
                await window.waterproof.kb.renameFolder(colId, oldFolderPath, newFolderPath)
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
              onMoveDocumentTo={async (docId, targetCollectionId, targetFolderPath) => {
                await window.waterproof.kb.moveDocumentTo(
                  docId,
                  targetCollectionId,
                  targetFolderPath
                )
                await refreshAll()
              }}
              onRenameDocument={async (docId, newTitle, newFileName) => {
                await window.waterproof.kb.renameDocument(docId, newTitle, newFileName)
                await refreshAll()
              }}
              onRestoreDocVersion={async (docId, versionId) => {
                await window.waterproof.kb.restoreDocVersion(docId, versionId)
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
              onSubmitContentCr={
                activeWorkspace.kind === 'team'
                  ? async (input) => {
                      const res = await window.waterproof.cr.create(activeWorkspace.id, input)
                      setWorkspaceList(res.workspaces)
                    }
                  : undefined
              }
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
              workspaceKind={activeWorkspace.kind}
              initialQuery={ragInitialQuery}
              initialFocusNode={ragFocusNode}
              onClearFocusNode={() => setRagFocusNode(null)}
              onSendAsMcpSelfTest={async (q) => {
                await window.waterproof.mcp.runSelfTest(q)
              }}
              onSubmitQualityFeedback={
                activeWorkspace.kind === 'team'
                  ? async (input) => {
                      const res = await window.waterproof.cr.create(activeWorkspace.id, input)
                      setWorkspaceList(res.workspaces)
                    }
                  : undefined
              }
              onJumpToChanges={() => setActiveTab('changes')}
              onOpenDocument={(docId) => {
                setSelectedDocId(docId)
                setSelectedCollectionId(null)
                setActiveTab('documents')
              }}
            />
          )}

          {activeTab === 'changes' && (
            <ChangeRequestsView
              workspace={activeWorkspace}
              onReproduceRagQuery={(q) => {
                setRagFocusNode(null)
                setRagInitialQuery(q)
                setActiveTab('rag')
              }}
              onJumpToDocuments={() => setActiveTab('documents')}
              onReviewed={(nextWs, nextSnap) => {
                setWorkspaceList(nextWs)
                setSnapshot(nextSnap)
              }}
            />
          )}

          {activeTab === 'members' && (
            <MembersView
              workspace={activeWorkspace}
              myMemberId={workspaceList.identity.id}
              hostStatus={hostStatus}
              onUpdateWorkspace={handleUpdateActiveWorkspace}
              onDeleteWorkspace={handleDeleteActiveWorkspace}
              onLeaveWorkspace={handleLeaveActiveWorkspace}
              onSyncWorkspace={handleSyncActiveWorkspace}
              onWorkspacesUpdated={async () => {
                const nextWs = await window.waterproof.workspace.list()
                setWorkspaceList(nextWs)
              }}
            />
          )}

          {activeTab === 'discover' && (
            <DiscoverView
              workspaces={workspaceList.workspaces}
              hostStatus={hostStatus}
              onSelectWorkspace={handleSwitchWorkspace}
              onJoinedWorkspace={(nextWs, nextSnap) => {
                setWorkspaceList(nextWs)
                if (nextSnap) {
                  setSnapshot(nextSnap)
                  setSelectedCollectionId(null)
                  setSelectedDocId(nextSnap.documents[0]?.id ?? null)
                  setActiveTab('documents')
                }
              }}
              onOpenCreateModal={() => setCreateModalOpen(true)}
            />
          )}

          {activeTab === 'models' && <ModelsView />}

          {activeTab === 'mcp' && (
            <McpView
              config={mcpState.config}
              status={mcpState.status}
              logs={mcpState.logs}
              collections={snapshot.collections}
              workspaces={workspaceList.workspaces}
              activeWorkspaceId={workspaceList.activeWorkspaceId}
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
              onToggleWorkspaceMcp={async (workspaceId, exposed) => {
                const current = new Set(mcpState.config.mcpExcludedWorkspaceIds ?? [])
                if (exposed) {
                  current.delete(workspaceId)
                } else {
                  current.add(workspaceId)
                }
                const config = await window.waterproof.mcp.updateConfig({
                  mcpExcludedWorkspaceIds: Array.from(current)
                })
                setMcpState((prev) => (prev ? { ...prev, config } : prev))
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
        workspaces={workspaceList.workspaces}
        activeWorkspaceId={workspaceList.activeWorkspaceId}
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
        onSelectWorkspace={handleSwitchWorkspace}
        onOpenCreateWorkspace={() => setCreateModalOpen(true)}
        onRunRag={(q) => {
          setRagFocusNode(null)
          setRagInitialQuery(q)
          setActiveTab('rag')
        }}
        onSwitchTab={setActiveTab}
      />

      <CreateWorkspaceModal
        open={createModalOpen}
        onClose={() => setCreateModalOpen(false)}
        onCreate={handleCreateTeamWorkspace}
      />

      <IdentityModal
        open={identityModalOpen}
        identity={workspaceList.identity}
        onClose={() => setIdentityModalOpen(false)}
        onSave={async (patch) => {
          await window.waterproof.identity.update(patch)
          const nextWs = await window.waterproof.workspace.list()
          setWorkspaceList(nextWs)
        }}
      />
    </div>
  )
}
