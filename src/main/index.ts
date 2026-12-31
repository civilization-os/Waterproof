import fs from 'node:fs'
import path from 'node:path'
import {
  app,
  BrowserWindow,
  Menu,
  Tray,
  dialog,
  ipcMain,
  nativeImage,
  nativeTheme,
  net,
  session,
  shell
} from 'electron'
import {
  CreateChangeRequestInput,
  CreateTeamWorkspaceInput,
  KnowledgeStore,
  LlamaInferenceHooks,
  McpServerConfig,
  McpToolName,
  ModelMirror,
  ModelRole,
  ModelTierId,
  RagProfile,
  RagSearchOptions,
  ResolvedModelTierId,
  ReviewChangeRequestInput,
  ThemePreference,
  UpdateWorkspaceMetaInput,
  WorkspaceManager,
  WorkspaceRole,
  createActiveStoreProxy,
  runAdvancedRagSearch
} from '../core'
import {
  CollabHostServer,
  CollabSyncClient,
  LanDiscoveryService,
  canApproveJoin,
  canChangeMemberRole,
  canDirectWrite,
  canRemoveMember,
  canReviewChangeRequests,
  canSubmitContentCr,
  canSubmitQualityFeedback
} from '../collab'
import { WaterproofMcpHttpServer } from '../mcp/httpServer'
import { LlamaManager } from './llamaManager'
import { AppUpdaterManager } from './updater'

let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
let isQuitting = false
let hasShownTrayHint = false
let workspaceManager!: WorkspaceManager
let collabHost!: CollabHostServer
let lanDiscovery!: LanDiscoveryService
let syncClient!: CollabSyncClient
let store!: KnowledgeStore
let mcpHttp!: WaterproofMcpHttpServer
let llamaManager!: LlamaManager
let appUpdater!: AppUpdaterManager
let dataDir = ''

async function applyNetworkProxy(cfg: McpServerConfig): Promise<void> {
  const mode = cfg.proxyMode ?? 'system'
  try {
    if (mode === 'custom' && cfg.customProxyUrl?.trim()) {
      await session.defaultSession.setProxy({
        mode: 'fixed_servers',
        proxyRules: cfg.customProxyUrl.trim(),
        proxyBypassRules: 'localhost,127.0.0.1,<local>'
      })
    } else if (mode === 'direct') {
      await session.defaultSession.setProxy({ mode: 'direct' })
    } else {
      await session.defaultSession.setProxy({ mode: 'system' })
    }
  } catch {
    // 忽略代理参数解析异常，防止阻断启动
  }
}

function buildInferenceHooks(): LlamaInferenceHooks {
  return {
    embedTexts: (texts) => llamaManager.embedTexts(texts),
    rerankDocuments: (query, docs) => llamaManager.rerankDocuments(query, docs),
    disambiguateWithLlm: (query, candidates) =>
      llamaManager.disambiguateWithLlm(query, candidates)
  }
}

function resolveIconsDir(): string {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'icons')
  }
  return path.resolve(process.cwd(), 'resources', 'icons')
}

function createWindowIconPath(): string {
  const iconsDir = resolveIconsDir()
  const winIco = path.join(iconsDir, 'app.ico')
  const pngIcon = path.join(iconsDir, 'app.png')
  if (process.platform === 'win32' && fs.existsSync(winIco)) {
    return winIco
  }
  return pngIcon
}

function createTrayIcon() {
  const iconsDir = resolveIconsDir()
  const trayPng = path.join(iconsDir, 'tray.png')
  if (fs.existsSync(trayPng)) {
    const img = nativeImage.createFromPath(trayPng)
    if (!img.isEmpty()) {
      return img.resize({ width: 16, height: 16 })
    }
  }
  const fallbackPng = path.join(iconsDir, 'app.png')
  return nativeImage.createFromPath(fallbackPng).resize({ width: 16, height: 16 })
}

function collectFilesRecursively(dirPath: string, results: Array<{ path: string; baseDir: string }>, baseDir: string) {
  const entries = fs.readdirSync(dirPath, { withFileTypes: true })
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'out') {
      continue
    }
    const full = path.join(dirPath, entry.name)
    if (entry.isDirectory()) {
      collectFilesRecursively(full, results, baseDir)
    } else if (entry.isFile()) {
      results.push({ path: full, baseDir })
    }
    if (results.length >= 400) break
  }
}

function buildSnapshot() {
  const packagedCmd = path.join(process.resourcesPath, 'bin', 'waterproof-mcp.cmd')
  const meta = workspaceManager.getActiveWorkspaceMeta()
  const activeStore = workspaceManager.getActiveStore()
  return {
    workspaceId: meta.id,
    workspaceName: meta.name,
    workspaceKind: meta.kind,
    workspaceRole: meta.myRole,
    revision: activeStore.getRevision(),
    collections: activeStore.getCollections(),
    documents: activeStore.getDocuments(),
    constellation: activeStore.getConstellation(),
    totalChunks: activeStore.getChunks().length,
    trashCount: activeStore.getTrash().length,
    dataDir: activeStore.getStorageDir(),
    stdioCommandExample: app.isPackaged
      ? `"${packagedCmd}"`
      : `pnpm --dir "${process.cwd()}" mcp:stdio`
  }
}

function emitWorkspacesChanged() {
  mainWindow?.webContents.send('workspace:changed', workspaceManager.getWorkspaceListSnapshot())
}

function revealMainWindow(bringToFront = true) {
  if (!mainWindow || mainWindow.isDestroyed()) return
  if (mainWindow.isMinimized()) {
    mainWindow.restore()
  }
  if (!mainWindow.isVisible()) {
    mainWindow.show()
  }
  if (!bringToFront) return

  mainWindow.moveTop()
  if (process.platform === 'win32') {
    // 绕过 Windows 安装器 Finish 页 ExecShellAsUser 退出时的 Foreground Lock，确保窗口稳定置前获焦
    mainWindow.setAlwaysOnTop(true, 'pop-up-menu')
    mainWindow.focus()
    setTimeout(() => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.setAlwaysOnTop(false)
        mainWindow.focus()
      }
    }, 90)
  } else {
    app.focus({ steal: true })
    mainWindow.focus()
  }
}

function createWindow() {
  const savedPref = store.getMcpConfig().theme ?? 'dark'
  nativeTheme.themeSource = savedPref
  const isLight =
    savedPref === 'light' || (savedPref === 'system' && !nativeTheme.shouldUseDarkColors)

  mainWindow = new BrowserWindow({
    width: 1380,
    height: 880,
    minWidth: 1080,
    minHeight: 700,
    icon: createWindowIconPath(),
    backgroundColor: isLight ? '#F2F1EE' : '#0B0C0E',
    show: true,
    title: 'Waterproof — 本地知识库与 MCP 服务台',
    titleBarStyle: 'hidden',
    ...(process.platform === 'win32'
      ? {
          titleBarOverlay: {
            color: isLight ? '#F2F1EE' : '#0B0C0E',
            symbolColor: isLight ? '#52525B' : '#8B909E',
            height: 42
          }
        }
      : {
          trafficLightPosition: { x: 14, y: 13 }
        }),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })

  mainWindow.once('ready-to-show', () => {
    revealMainWindow(true)
  })

  mainWindow.webContents.once('did-finish-load', () => {
    revealMainWindow(true)
  })

  mainWindow.on('close', (e) => {
    const closeBehavior = store.getMcpConfig().closeBehavior ?? 'tray'
    if (!isQuitting && tray && closeBehavior === 'tray') {
      e.preventDefault()
      mainWindow?.hide()
      if (process.platform === 'win32' && !hasShownTrayHint) {
        hasShownTrayHint = true
        try {
          tray.displayBalloon({
            title: 'Waterproof 已最小化到托盘',
            content: '本地 MCP 服务仍在后台运行；可在「设置 → 关闭主窗口行为」修改为直接退出。',
            iconType: 'info'
          })
        } catch {
          // 忽略系统通知受限环境
        }
      }
      return
    }
    isQuitting = true
  })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url)
    return { action: 'deny' }
  })

  if (process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'))
  }
}

function setupTray() {
  tray = new Tray(createTrayIcon())
  tray.setToolTip('Waterproof — 本地知识库 & MCP Server')
  const refreshTrayMenu = () => {
    const status = mcpHttp.getStatus()
    const menu = Menu.buildFromTemplate([
      {
        label: '打开 Waterproof 工作台',
        click: () => {
          revealMainWindow(true)
        }
      },
      { type: 'separator' },
      {
        label: status.running ? `MCP 运行中 (:${status.port})` : 'MCP 已暂停',
        enabled: false
      },
      {
        label: status.running ? '停止 MCP 服务' : '启动 MCP 服务',
        click: async () => {
          if (status.running) {
            await mcpHttp.stop()
            store.updateMcpConfig({ enabled: false })
          } else {
            await mcpHttp.start()
            store.updateMcpConfig({ enabled: true })
          }
          refreshTrayMenu()
        }
      },
      { type: 'separator' },
      {
        label: '完全退出',
        click: () => {
          isQuitting = true
          app.quit()
        }
      }
    ])
    tray?.setContextMenu(menu)
  }

  tray.on('double-click', () => {
    revealMainWindow(true)
  })
  refreshTrayMenu()
}

function registerIpcHandlers() {
  ipcMain.handle('workspace:list', () => workspaceManager.getWorkspaceListSnapshot())

  ipcMain.handle('workspace:switch', (_e, workspaceId: string) => {
    workspaceManager.setActiveWorkspace(workspaceId)
    const workspaces = workspaceManager.getWorkspaceListSnapshot()
    const snapshot = buildSnapshot()
    emitWorkspacesChanged()
    return { workspaces, snapshot }
  })

  ipcMain.handle('workspace:create', (_e, input: CreateTeamWorkspaceInput) => {
    const created = workspaceManager.createTeamWorkspace(input)
    if (collabHost?.getStatus().running) {
      workspaceManager.syncSelfHostedEndpoints(collabHost.getHostUrl())
      lanDiscovery?.broadcastBeacons()
    }
    const workspaces = workspaceManager.getWorkspaceListSnapshot()
    const snapshot = buildSnapshot()
    emitWorkspacesChanged()
    return { created, workspaces, snapshot }
  })

  ipcMain.handle(
    'workspace:update',
    (_e, workspaceId: string, patch: UpdateWorkspaceMetaInput) => {
      workspaceManager.updateWorkspaceMeta(workspaceId, patch)
      lanDiscovery?.broadcastBeacons()
      const workspaces = workspaceManager.getWorkspaceListSnapshot()
      emitWorkspacesChanged()
      return workspaces
    }
  )

  ipcMain.handle('workspace:delete', (_e, workspaceId: string) => {
    syncClient?.disconnectSse(workspaceId)
    const deleted = workspaceManager.deleteTeamWorkspace(workspaceId)
    lanDiscovery?.broadcastBeacons()
    const workspaces = workspaceManager.getWorkspaceListSnapshot()
    const snapshot = buildSnapshot()
    emitWorkspacesChanged()
    return { deleted, workspaces, snapshot }
  })

  ipcMain.handle('workspace:getMembers', (_e, workspaceId?: string) =>
    workspaceManager.listMembers(workspaceId)
  )

  ipcMain.handle('workspace:getOpLog', (_e, workspaceId?: string, limit?: number) =>
    workspaceManager.getOpLog(workspaceId, limit)
  )

  ipcMain.handle('identity:get', () => workspaceManager.getIdentity())

  ipcMain.handle(
    'identity:update',
    (_e, patch: { displayName?: string; avatarColor?: string }) => {
      const updated = workspaceManager.updateIdentity(patch)
      lanDiscovery?.broadcastBeacons()
      emitWorkspacesChanged()
      return updated
    }
  )

  // ==================== 局域网发现 / 协同加入 / 成员 RBAC ====================
  ipcMain.handle('collab:getHostStatus', () => collabHost.getStatus())

  ipcMain.handle('collab:listDiscovered', () => lanDiscovery.listDiscovered())

  ipcMain.handle('collab:refreshDiscovery', () => lanDiscovery.refreshNow())

  ipcMain.handle('collab:probeEndpoint', (_e, input: string) => syncClient.probeEndpoint(input))

  ipcMain.handle(
    'collab:joinProject',
    async (
      _e,
      input: { hostUrl: string; workspaceId: string; inviteCode?: string; message?: string }
    ) => {
      const result = await syncClient.joinProject(input)
      const workspaces = workspaceManager.getWorkspaceListSnapshot()
      emitWorkspacesChanged()
      if (result.status === 'joined') {
        const snapshot = buildSnapshot()
        mainWindow?.webContents.send('kb:changed')
        return { result, workspaces, snapshot }
      }
      return { result, workspaces }
    }
  )

  ipcMain.handle('collab:syncWorkspace', (_e, workspaceId: string) =>
    syncClient.syncWorkspace(workspaceId)
  )

  ipcMain.handle('collab:leaveWorkspace', (_e, workspaceId: string) => {
    syncClient.disconnectSse(workspaceId)
    const left = workspaceManager.deleteTeamWorkspace(workspaceId)
    const workspaces = workspaceManager.getWorkspaceListSnapshot()
    const snapshot = buildSnapshot()
    emitWorkspacesChanged()
    return { left, workspaces, snapshot }
  })

  ipcMain.handle(
    'collab:approveMember',
    async (_e, workspaceId: string, memberId: string, role?: WorkspaceRole) => {
      const meta = workspaceManager.getWorkspaceMeta(workspaceId)
      if (!meta) throw new Error('Workspace not found')
      if (!canApproveJoin(meta.myRole)) {
        throw new Error('仅 Owner 或 Admin 可审批入组申请')
      }
      if (meta.isSelfHosted) {
        const id = workspaceManager.getIdentity()
        workspaceManager.approveHostMember(workspaceId, memberId, role ?? 'member', {
          id: id.id,
          name: id.displayName
        })
        collabHost.broadcastMembers(workspaceId)
      } else {
        await syncClient.remoteMemberAction(workspaceId, memberId, 'approve', { role })
      }
      const workspaces = workspaceManager.getWorkspaceListSnapshot()
      emitWorkspacesChanged()
      return { members: workspaceManager.listMembers(workspaceId), workspaces }
    }
  )

  ipcMain.handle('collab:rejectMember', async (_e, workspaceId: string, memberId: string) => {
    const meta = workspaceManager.getWorkspaceMeta(workspaceId)
    if (!meta) throw new Error('Workspace not found')
    if (!canApproveJoin(meta.myRole)) {
      throw new Error('仅 Owner 或 Admin 可拒绝入组申请')
    }
    if (meta.isSelfHosted) {
      const id = workspaceManager.getIdentity()
      workspaceManager.rejectHostMember(workspaceId, memberId, {
        id: id.id,
        name: id.displayName
      })
      collabHost.broadcastMembers(workspaceId)
    } else {
      await syncClient.remoteMemberAction(workspaceId, memberId, 'reject')
    }
    const workspaces = workspaceManager.getWorkspaceListSnapshot()
    emitWorkspacesChanged()
    return { members: workspaceManager.listMembers(workspaceId), workspaces }
  })

  ipcMain.handle(
    'collab:setMemberRole',
    async (_e, workspaceId: string, memberId: string, role: WorkspaceRole) => {
      const meta = workspaceManager.getWorkspaceMeta(workspaceId)
      if (!meta) throw new Error('Workspace not found')
      const target = meta.members.find((m) => m.memberId === memberId)
      if (!target) throw new Error('Member not found')
      if (!canChangeMemberRole(meta.myRole, target.role, role)) {
        throw new Error('当前角色无权调整该成员角色')
      }
      if (meta.isSelfHosted) {
        const id = workspaceManager.getIdentity()
        workspaceManager.setHostMemberRole(workspaceId, memberId, role, {
          id: id.id,
          name: id.displayName
        })
        collabHost.broadcastMembers(workspaceId)
      } else {
        await syncClient.remoteMemberAction(workspaceId, memberId, 'role', { role })
      }
      const workspaces = workspaceManager.getWorkspaceListSnapshot()
      emitWorkspacesChanged()
      return { members: workspaceManager.listMembers(workspaceId), workspaces }
    }
  )

  ipcMain.handle('collab:removeMember', async (_e, workspaceId: string, memberId: string) => {
    const meta = workspaceManager.getWorkspaceMeta(workspaceId)
    if (!meta) throw new Error('Workspace not found')
    const target = meta.members.find((m) => m.memberId === memberId)
    if (!target) throw new Error('Member not found')
    if (!canRemoveMember(meta.myRole, target.role)) {
      throw new Error('当前角色无权移除该成员')
    }
    if (meta.isSelfHosted) {
      const id = workspaceManager.getIdentity()
      workspaceManager.removeHostMember(workspaceId, memberId, {
        id: id.id,
        name: id.displayName
      })
      collabHost.broadcastMembers(workspaceId)
    } else {
      await syncClient.remoteMemberAction(workspaceId, memberId, 'remove')
    }
    const workspaces = workspaceManager.getWorkspaceListSnapshot()
    emitWorkspacesChanged()
    return { members: workspaceManager.listMembers(workspaceId), workspaces }
  })

  // ==================== 变更请求 (Content PR) 与 RAG 质量反馈 ====================
  ipcMain.handle('cr:list', (_e, workspaceId?: string) =>
    workspaceManager.listChangeRequests(workspaceId)
  )

  ipcMain.handle(
    'cr:create',
    async (_e, workspaceId: string, input: CreateChangeRequestInput) => {
      const meta = workspaceManager.getWorkspaceMeta(workspaceId)
      if (!meta || meta.kind !== 'team') {
        throw new Error('仅团队项目组支持变更请求与质量反馈')
      }
      const allowed =
        input.kind === 'quality_feedback'
          ? canSubmitQualityFeedback(meta.myRole)
          : canSubmitContentCr(meta.myRole)
      if (!allowed) {
        throw new Error('当前角色无权提交此类变更请求')
      }

      let cr
      if (meta.isSelfHosted) {
        const id = workspaceManager.getIdentity()
        cr = workspaceManager.createHostChangeRequest(workspaceId, input, {
          id: id.id,
          name: id.displayName,
          role: meta.myRole
        })
        collabHost.broadcastChangeRequests(workspaceId)
      } else {
        const res = await syncClient.remoteCreateChangeRequest(workspaceId, input)
        cr = res.cr
      }

      const list = workspaceManager.listChangeRequests(workspaceId)
      mainWindow?.webContents.send('cr:changed', { workspaceId, list })
      const workspaces = workspaceManager.getWorkspaceListSnapshot()
      emitWorkspacesChanged()
      return { cr, workspaces }
    }
  )

  ipcMain.handle('cr:comment', async (_e, workspaceId: string, crId: string, body: string) => {
    const meta = workspaceManager.getWorkspaceMeta(workspaceId)
    if (!meta || meta.kind !== 'team') throw new Error('Workspace not found')
    let cr
    if (meta.isSelfHosted) {
      const id = workspaceManager.getIdentity()
      cr = workspaceManager.addHostChangeRequestComment(workspaceId, crId, body, {
        id: id.id,
        name: id.displayName,
        role: meta.myRole
      })
      collabHost.broadcastChangeRequests(workspaceId)
    } else {
      const res = await syncClient.remoteCommentChangeRequest(workspaceId, crId, body)
      cr = res.cr
    }
    const list = workspaceManager.listChangeRequests(workspaceId)
    mainWindow?.webContents.send('cr:changed', { workspaceId, list })
    return { cr, list }
  })

  ipcMain.handle(
    'cr:review',
    async (_e, workspaceId: string, crId: string, input: ReviewChangeRequestInput) => {
      const meta = workspaceManager.getWorkspaceMeta(workspaceId)
      if (!meta || meta.kind !== 'team') throw new Error('Workspace not found')
      if (!canReviewChangeRequests(meta.myRole)) {
        throw new Error('仅 Owner 或 Admin 可审核与合并变更请求')
      }

      let cr
      if (meta.isSelfHosted) {
        const id = workspaceManager.getIdentity()
        cr = await workspaceManager.reviewHostChangeRequest(
          workspaceId,
          crId,
          input,
          { id: id.id, name: id.displayName, role: meta.myRole },
          (texts) => llamaManager.embedTexts(texts)
        )
        collabHost.broadcastChangeRequests(workspaceId)
      } else {
        const res = await syncClient.remoteReviewChangeRequest(workspaceId, crId, input)
        cr = res.cr
      }

      const list = workspaceManager.listChangeRequests(workspaceId)
      mainWindow?.webContents.send('cr:changed', { workspaceId, list })
      if (input.action === 'merge') {
        mainWindow?.webContents.send('kb:changed')
      }
      const workspaces = workspaceManager.getWorkspaceListSnapshot()
      emitWorkspacesChanged()
      return { cr, list, workspaces, snapshot: buildSnapshot() }
    }
  )

  ipcMain.handle('kb:getSnapshot', () => buildSnapshot())

  ipcMain.handle('kb:getDocChunks', (_e, docId: string) => store.getChunks(docId))

  ipcMain.handle('kb:getDocVersions', async (_e, docId: string) => {
    const meta = workspaceManager.getActiveWorkspaceMeta()
    if (meta.kind === 'team' && !meta.isSelfHosted) {
      try {
        return await syncClient.remoteGetDocumentVersions(meta.id, docId)
      } catch {
        // 主机离线时降级返回本机镜像的基线版本
        return store.getDocumentVersions(docId)
      }
    }
    return store.getDocumentVersions(docId)
  })

  ipcMain.handle(
    'kb:tagDocVersion',
    async (_e, docId: string, versionId: string, tag: string) => {
      const meta = workspaceManager.getActiveWorkspaceMeta()
      if (meta.kind === 'team' && !meta.isSelfHosted) {
        if (!canDirectWrite(meta.myRole)) throw new Error('仅 Owner 或 Admin 可修改版本标签')
        return syncClient.remoteTagDocumentVersion(meta.id, docId, versionId, tag)
      }
      return store.tagDocumentVersion(docId, versionId, tag)
    }
  )

  ipcMain.handle('kb:restoreDocVersion', async (_e, docId: string, versionId: string) => {
    const meta = workspaceManager.getActiveWorkspaceMeta()
    if (meta.kind === 'team' && !meta.isSelfHosted) {
      if (!canDirectWrite(meta.myRole)) {
        throw new Error('普通成员不可直接回滚主库版本，请通过变更请求 (PR) 提交回滚提案')
      }
      const res = await syncClient.remoteRestoreDocumentVersion(meta.id, docId, versionId)
      emitWorkspacesChanged()
      return res
    }
    const res = await store.restoreDocumentVersion(docId, versionId, (texts) =>
      llamaManager.embedTexts(texts)
    )
    if (res) emitWorkspacesChanged()
    return res
  })

  ipcMain.handle(
    'kb:createCollection',
    async (_e, name: string, description?: string, mcpExposed?: boolean) => {
      const meta = workspaceManager.getActiveWorkspaceMeta()
      if (meta.kind === 'team' && !meta.isSelfHosted) {
        if (!canDirectWrite(meta.myRole)) {
          throw new Error('普通成员不可直接创建项目组知识集')
        }
        const col = await syncClient.remoteCreateCollection(meta.id, name, description, mcpExposed)
        emitWorkspacesChanged()
        return col
      }
      const res = store.createCollection(name, description, mcpExposed)
      emitWorkspacesChanged()
      return res
    }
  )

  ipcMain.handle('kb:deleteCollection', async (_e, collectionId: string) => {
    const meta = workspaceManager.getActiveWorkspaceMeta()
    if (meta.kind === 'team' && !meta.isSelfHosted) {
      if (!canDirectWrite(meta.myRole)) {
        throw new Error('普通成员不可直接删除项目组知识集')
      }
      const res = await syncClient.remoteDeleteCollection(meta.id, collectionId)
      emitWorkspacesChanged()
      return res
    }
    const res = store.deleteCollection(collectionId)
    emitWorkspacesChanged()
    return res
  })

  ipcMain.handle('kb:createFolder', async (_e, collectionId: string, folderPath: string) => {
    const meta = workspaceManager.getActiveWorkspaceMeta()
    if (meta.kind === 'team' && !meta.isSelfHosted) {
      if (!canDirectWrite(meta.myRole)) throw new Error('普通成员不可直接创建目录')
      return syncClient.remoteCreateFolder(meta.id, collectionId, folderPath)
    }
    return store.createFolder(collectionId, folderPath)
  })

  ipcMain.handle(
    'kb:renameFolder',
    async (_e, collectionId: string, oldFolderPath: string, newFolderPath: string) => {
      const meta = workspaceManager.getActiveWorkspaceMeta()
      if (meta.kind === 'team' && !meta.isSelfHosted) {
        if (!canDirectWrite(meta.myRole)) throw new Error('普通成员不可直接重命名或移动目录')
        const res = await syncClient.remoteRenameFolder(
          meta.id,
          collectionId,
          oldFolderPath,
          newFolderPath
        )
        emitWorkspacesChanged()
        return res
      }
      const res = store.renameFolder(collectionId, oldFolderPath, newFolderPath)
      emitWorkspacesChanged()
      return res
    }
  )

  ipcMain.handle('kb:deleteFolder', async (_e, collectionId: string, folderPath: string) => {
    const meta = workspaceManager.getActiveWorkspaceMeta()
    if (meta.kind === 'team' && !meta.isSelfHosted) {
      if (!canDirectWrite(meta.myRole)) throw new Error('普通成员不可直接删除目录')
      const res = await syncClient.remoteDeleteFolder(meta.id, collectionId, folderPath)
      emitWorkspacesChanged()
      return res
    }
    const res = store.deleteFolder(collectionId, folderPath)
    emitWorkspacesChanged()
    return res
  })

  ipcMain.handle('kb:moveDocument', async (_e, docId: string, targetFolderPath: string) => {
    const meta = workspaceManager.getActiveWorkspaceMeta()
    if (meta.kind === 'team' && !meta.isSelfHosted) {
      if (!canDirectWrite(meta.myRole)) throw new Error('普通成员不可直接移动文档')
      return syncClient.remoteMoveDocument(meta.id, docId, targetFolderPath)
    }
    return store.moveDocument(docId, targetFolderPath)
  })

  ipcMain.handle(
    'kb:moveDocumentTo',
    async (_e, docId: string, targetCollectionId: string, targetFolderPath: string) => {
      const meta = workspaceManager.getActiveWorkspaceMeta()
      if (meta.kind === 'team' && !meta.isSelfHosted) {
        if (!canDirectWrite(meta.myRole)) throw new Error('普通成员不可直接跨集移动文档')
        const res = await syncClient.remoteMoveDocument(
          meta.id,
          docId,
          targetFolderPath,
          targetCollectionId
        )
        emitWorkspacesChanged()
        return res
      }
      const res = store.moveDocumentTo(docId, targetCollectionId, targetFolderPath)
      emitWorkspacesChanged()
      return res
    }
  )

  ipcMain.handle(
    'kb:renameDocument',
    async (_e, docId: string, newTitle: string, newFileName?: string) => {
      const meta = workspaceManager.getActiveWorkspaceMeta()
      if (meta.kind === 'team' && !meta.isSelfHosted) {
        if (!canDirectWrite(meta.myRole)) throw new Error('普通成员不可直接重命名主库文档')
        const res = await syncClient.remoteRenameDocument(meta.id, docId, newTitle, newFileName)
        emitWorkspacesChanged()
        return res
      }
      const res = store.renameDocument(docId, newTitle, newFileName)
      emitWorkspacesChanged()
      return res
    }
  )

  ipcMain.handle(
    'kb:saveAsset',
    async (_e, fileName: string, dataBase64OrDataUrl: string, mimeTypeHint?: string) => {
      const meta = workspaceManager.getActiveWorkspaceMeta()
      if (meta.kind === 'team' && !meta.isSelfHosted) {
        if (!canSubmitContentCr(meta.myRole)) {
          throw new Error('只读成员不可上传图片资源')
        }
        return syncClient.remoteUploadAsset(meta.id, fileName, dataBase64OrDataUrl, mimeTypeHint)
      }
      return store.saveAsset(fileName, dataBase64OrDataUrl, mimeTypeHint)
    }
  )

  ipcMain.handle('kb:readAsset', async (_e, relativePath: string) => {
    const local = store.readAsset(relativePath)
    if (local) return local
    const meta = workspaceManager.getActiveWorkspaceMeta()
    if (meta.kind === 'team' && !meta.isSelfHosted) {
      return syncClient.remoteFetchAsset(meta.id, relativePath)
    }
    return null
  })

  ipcMain.handle('kb:toggleCollectionMcp', (_e, collectionId: string, exposed: boolean) =>
    store.setCollectionMcpExposed(collectionId, exposed)
  )

  ipcMain.handle(
    'kb:upsertDocument',
    async (
      _e,
      input: {
        id?: string
        collectionId: string
        title: string
        path: string
        content: string
        versionSummary?: string
      }
    ) => {
      const meta = workspaceManager.getActiveWorkspaceMeta()
      if (meta.kind === 'team' && !meta.isSelfHosted) {
        if (!canDirectWrite(meta.myRole)) {
          throw new Error('普通成员不可直接覆盖主库文档，请通过变更请求提交修订')
        }
        const res = await syncClient.remoteUpsertDocument(meta.id, input)
        emitWorkspacesChanged()
        return res
      }
      const res = await store.batchUpsertDocumentsAsync(
        [input],
        (texts) => llamaManager.embedTexts(texts)
      )
      const doc = res.documents[0]
      emitWorkspacesChanged()
      return {
        document: doc,
        chunks: store.getChunks(doc.id)
      }
    }
  )

  ipcMain.handle('kb:deleteDocument', async (_e, docId: string) => {
    const meta = workspaceManager.getActiveWorkspaceMeta()
    if (meta.kind === 'team' && !meta.isSelfHosted) {
      if (!canDirectWrite(meta.myRole)) {
        throw new Error('普通成员不可直接删除主库文档，请通过变更请求提交删除提案')
      }
      const ok = await syncClient.remoteDeleteDocument(meta.id, docId)
      if (ok) emitWorkspacesChanged()
      return ok
    }
    const ok = store.deleteDocument(docId)
    if (ok) emitWorkspacesChanged()
    return ok
  })

  ipcMain.handle(
    'kb:importFilesDialog',
    async (_e, collectionId: string, targetFolder?: string) => {
      if (!mainWindow) return { importedCount: 0, chunkCount: 0 }
      const result = await dialog.showOpenDialog(mainWindow, {
        title: '选择本地文档导入知识库',
        properties: ['openFile', 'multiSelections'],
        filters: [
          { name: '知识文档与代码', extensions: ['md', 'mdx', 'txt', 'json', 'ts', 'tsx', 'js', 'py', 'go'] }
        ]
      })
      if (result.canceled || result.filePaths.length === 0) {
        return { importedCount: 0, chunkCount: 0 }
      }
      const res = store.importLocalFiles(
        collectionId,
        result.filePaths.map((p) => ({ path: p })),
        targetFolder
      )
      if (res.importedCount > 0 && llamaManager.resolveActiveModelPath('embedding')) {
        await store.reindexAllVectors((texts) => llamaManager.embedTexts(texts))
      }
      if (res.importedCount > 0) emitWorkspacesChanged()
      return res
    }
  )

  ipcMain.handle(
    'kb:importFolderDialog',
    async (_e, collectionId: string, targetFolder?: string) => {
      if (!mainWindow) return { importedCount: 0, chunkCount: 0 }
      const result = await dialog.showOpenDialog(mainWindow, {
        title: '选择本地文件夹批量索引',
        properties: ['openDirectory']
      })
      if (result.canceled || result.filePaths.length === 0) {
        return { importedCount: 0, chunkCount: 0 }
      }
      const baseDir = result.filePaths[0]
      const collected: Array<{ path: string; baseDir: string }> = []
      collectFilesRecursively(baseDir, collected, baseDir)
      const rootFolderName = path.basename(baseDir)
      const combinedPrefix = targetFolder ? `${targetFolder}/${rootFolderName}` : rootFolderName
      const res = store.importLocalFiles(collectionId, collected, combinedPrefix)
      if (res.importedCount > 0 && llamaManager.resolveActiveModelPath('embedding')) {
        await store.reindexAllVectors((texts) => llamaManager.embedTexts(texts))
      }
      if (res.importedCount > 0) emitWorkspacesChanged()
      return res
    }
  )

  ipcMain.handle('kb:resetDemoData', () => {
    store.seedDemoData()
    emitWorkspacesChanged()
    return buildSnapshot()
  })

  ipcMain.handle('kb:clearAllData', () => {
    store.clearAllKnowledgeData()
    emitWorkspacesChanged()
    return buildSnapshot()
  })

  ipcMain.handle('kb:getTrash', () => store.getTrash())

  ipcMain.handle('kb:restoreTrashItem', (_e, trashId: string) => {
    const res = store.restoreTrashItem(trashId)
    if (res.restored) {
      mainWindow?.webContents.send('kb:changed')
      emitWorkspacesChanged()
    }
    return res
  })

  ipcMain.handle('kb:purgeTrashItem', (_e, trashId: string) => {
    const ok = store.purgeTrashItem(trashId)
    if (ok) {
      mainWindow?.webContents.send('kb:changed')
    }
    return ok
  })

  ipcMain.handle('kb:emptyTrash', () => {
    const count = store.emptyTrash()
    if (count > 0) {
      mainWindow?.webContents.send('kb:changed')
    }
    return count
  })

  ipcMain.handle('rag:search', async (_e, options: RagSearchOptions) => {
    const cfg = store.getMcpConfig()
    return runAdvancedRagSearch(
      {
        chunks: store.getChunks(),
        collections: store.getCollections(),
        graph: store.getConstellation(),
        externalRerankUrl: cfg.externalRerankUrl,
        externalRerankModel: cfg.externalRerankModel,
        inference: buildInferenceHooks(),
        ragProfile: store.getRagProfile()
      },
      options
    )
  })

  ipcMain.handle('rag:getProfile', () => store.getRagProfile())

  ipcMain.handle('rag:updateProfile', (_e, partial: Partial<RagProfile>) =>
    store.updateRagProfile(partial)
  )

  ipcMain.handle('mcp:getState', () => ({
    config: store.getMcpConfig(),
    status: mcpHttp.getStatus(),
    logs: store.getMcpLogs()
  }))

  ipcMain.handle('mcp:toggleServer', async (_e, enabled: boolean) => {
    store.updateMcpConfig({ enabled })
    if (enabled) {
      return mcpHttp.start()
    }
    return mcpHttp.stop()
  })

  ipcMain.handle('mcp:toggleTool', (_e, toolName: McpToolName, enabled: boolean) =>
    store.toggleMcpTool(toolName, enabled)
  )

  ipcMain.handle('mcp:updateConfig', async (_e, partial: Partial<McpServerConfig>) => {
    const prevPort = store.getMcpConfig().port
    const next = store.updateMcpConfig(partial)
    if (partial.proxyMode !== undefined || partial.customProxyUrl !== undefined) {
      await applyNetworkProxy(next)
    }
    if (partial.port && partial.port !== prevPort && mcpHttp.getStatus().running) {
      await mcpHttp.stop()
      await mcpHttp.start()
    }
    return next
  })

  ipcMain.handle('mcp:clearLogs', () => {
    store.clearMcpLogs()
  })

  ipcMain.handle('app:setTheme', (_e, resolvedTheme: 'dark' | 'light', preference: ThemePreference) => {
    store.updateMcpConfig({ theme: preference })
    nativeTheme.themeSource = preference
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setBackgroundColor(resolvedTheme === 'light' ? '#F2F1EE' : '#0B0C0E')
      if (process.platform === 'win32') {
        mainWindow.setTitleBarOverlay({
          color: resolvedTheme === 'light' ? '#F2F1EE' : '#0B0C0E',
          symbolColor: resolvedTheme === 'light' ? '#52525B' : '#8B909E',
          height: 42
        })
      }
    }
  })

  ipcMain.handle('app:getUpdateState', () => appUpdater.getState())
  ipcMain.handle('app:checkForUpdates', () => appUpdater.checkForUpdates(false))
  ipcMain.handle('app:downloadUpdate', () => appUpdater.downloadUpdate())
  ipcMain.handle('app:quitAndInstallUpdate', () => appUpdater.quitAndInstall())
  ipcMain.handle('app:openExternal', (_e, url: string) => {
    if (/^https?:\/\//i.test(url)) {
      return shell.openExternal(url)
    }
    return undefined
  })

  ipcMain.handle('app:testNetworkProxy', async () => {
    const cfg = store.getMcpConfig()
    await applyNetworkProxy(cfg)
    const mirror = cfg.modelMirror ?? 'hf-mirror'
    const probeUrl =
      mirror === 'huggingface' ? 'https://huggingface.co' : 'https://hf-mirror.com'
    const resolvedProxy = await session.defaultSession.resolveProxy(probeUrl)
    const t0 = performance.now()
    try {
      const res = await net.fetch(probeUrl, {
        method: 'HEAD',
        signal: AbortSignal.timeout(6000)
      })
      const latencyMs = Math.max(1, Math.round(performance.now() - t0))
      return {
        ok: res.ok || res.status < 500,
        resolvedProxy: resolvedProxy || 'DIRECT',
        latencyMs,
        message: `连通正常 (${probeUrl} · HTTP ${res.status} · ${latencyMs}ms)`
      }
    } catch (err) {
      const latencyMs = Math.max(1, Math.round(performance.now() - t0))
      return {
        ok: false,
        resolvedProxy: resolvedProxy || 'DIRECT',
        latencyMs,
        message: err instanceof Error ? err.message : String(err)
      }
    }
  })

  ipcMain.handle('models:getState', () => llamaManager.getFullState())

  ipcMain.handle('models:setTier', (_e, tier: ModelTierId) => llamaManager.setTier(tier))

  ipcMain.handle('models:setMirror', (_e, mirror: ModelMirror) => {
    store.updateMcpConfig({ modelMirror: mirror })
  })

  ipcMain.handle('models:setLlmDisambiguation', (_e, enabled: boolean) => {
    store.updateMcpConfig({ enableLocalLlmDisambiguation: enabled })
  })

  ipcMain.handle('models:downloadModel', (_e, modelId: string) =>
    llamaManager.downloadModel(modelId)
  )

  ipcMain.handle('models:downloadTierBundle', (_e, tier: ResolvedModelTierId) =>
    llamaManager.downloadTierBundle(tier)
  )

  ipcMain.handle('models:cancelDownload', (_e, modelId: string) =>
    llamaManager.cancelDownload(modelId)
  )

  ipcMain.handle('models:deleteModel', (_e, modelId: string) =>
    llamaManager.deleteModel(modelId)
  )

  ipcMain.handle('models:importCustomGguf', async (_e, role: ModelRole) => {
    if (!mainWindow) return null
    const result = await dialog.showOpenDialog(mainWindow, {
      title: `选择本地 GGUF 模型文件 (${role})`,
      properties: ['openFile'],
      filters: [{ name: 'GGUF 模型文件', extensions: ['gguf'] }]
    })
    if (result.canceled || result.filePaths.length === 0) return null
    const selectedPath = result.filePaths[0]
    const prev = store.getMcpConfig().customModelPaths ?? {}
    store.updateMcpConfig({
      customModelPaths: { ...prev, [role]: selectedPath }
    })
    if (role === 'embedding' || role === 'rerank') {
      void llamaManager.warmupResidentModels()
    }
    return selectedPath
  })

  ipcMain.handle('models:reindexAllDocuments', () =>
    store.reindexAllVectors((texts) => llamaManager.embedTexts(texts))
  )

  ipcMain.handle('mcp:runSelfTest', async (_e, query: string) => {
    const t0 = performance.now()
    const cfg = store.getMcpConfig()
    const res = await runAdvancedRagSearch(
      {
        chunks: store.getChunks(),
        collections: store.getCollections(),
        graph: store.getConstellation(),
        externalRerankUrl: cfg.externalRerankUrl,
        externalRerankModel: cfg.externalRerankModel,
        inference: buildInferenceHooks(),
        ragProfile: store.getRagProfile()
      },
      { query, topK: 5, mcpExposedOnly: true }
    )
    const latency = Math.max(1, Math.round(performance.now() - t0))
    const log = {
      id: `log-${Date.now().toString(36)}`,
      timestamp: new Date().toISOString(),
      clientName: 'Waterproof Self-Test',
      transport: 'http' as const,
      method: 'tools/call',
      toolName: 'search_knowledge' as const,
      paramsSummary: JSON.stringify({ query, top_k: 5 }),
      requestPayload: {
        jsonrpc: '2.0',
        method: 'tools/call',
        params: { name: 'search_knowledge', arguments: { query, top_k: 5 } }
      },
      responsePayload: {
        disambiguatedEntity:
          res.disambiguation.candidates.find(
            (c) => c.entityId === res.disambiguation.selectedEntityId
          )?.label ?? null,
        stats: res.stats,
        matches: res.results.map((r) => ({
          docPath: r.chunk.docPath,
          rerankScore: r.rerankScore,
          rankDelta: r.rankDelta
        }))
      },
      latencyMs: latency,
      status: 'ok' as const,
      resultSummary: `${res.results.length} chunks · ${res.stats.rerankModel}`
    }
    store.appendMcpLog(log)
    mainWindow?.webContents.send('mcp:log-added', log)
    return res
  })
}

const gotSingleInstanceLock = app.requestSingleInstanceLock()

if (!gotSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    revealMainWindow(true)
  })
}

app.setAppUserModelId('com.waterproof.kb')
if (app.isPackaged) {
  app.setAsDefaultProtocolClient('waterproof')
}

app.whenReady().then(async () => {
  if (!gotSingleInstanceLock) return
  dataDir = process.env.WATERPROOF_DATA_DIR || path.join(app.getPath('appData'), 'waterproof-kb')
  workspaceManager = new WorkspaceManager(dataDir, { seedIfEmpty: true })
  store = createActiveStoreProxy(() => workspaceManager.getActiveStore())
  await applyNetworkProxy(store.getMcpConfig())

  llamaManager = new LlamaManager(store, dataDir, {
    onDownloadProgress: (payload) => {
      mainWindow?.webContents.send('models:download-progress', payload)
    },
    onEngineChanged: (status) => {
      mainWindow?.webContents.send('models:engine-changed', status)
    },
    onEmbeddingModelReady: async () => {
      if (llamaManager.resolveActiveModelPath('embedding')) {
        await store.reindexAllVectors((texts) => llamaManager.embedTexts(texts))
        mainWindow?.webContents.send('kb:changed')
      }
    }
  })

  appUpdater = new AppUpdaterManager({
    onChange: (updateState) => {
      mainWindow?.webContents.send('app:update-changed', updateState)
    },
    onBeforeInstall: () => {
      isQuitting = true
    }
  })
  appUpdater.init()

  mcpHttp = new WaterproofMcpHttpServer(store, {
    workspaceProvider: () =>
      workspaceManager.getWorkspaceListSnapshot().workspaces.map((ws) => ({
        id: ws.id,
        name: ws.name,
        kind: ws.kind,
        role: ws.myRole,
        isSelfHosted: ws.isSelfHosted,
        store: workspaceManager.getStore(ws.id)
      })),
    activeWorkspaceProvider: () => {
      const active = workspaceManager.getActiveWorkspaceMeta()
      return {
        id: active.id,
        name: active.name,
        kind: active.kind,
        role: active.myRole,
        isSelfHosted: active.isSelfHosted,
        store: workspaceManager.getStore(active.id)
      }
    },
    onLog: (log) => {
      mainWindow?.webContents.send('mcp:log-added', log)
      if (
        log.status === 'ok' &&
        log.toolName &&
        [
          'upsert_memory_note',
          'batch_import_documents',
          'manage_collection',
          'delete_document',
          'optimize_rag_profile',
          'reindex_knowledge_base'
        ].includes(log.toolName)
      ) {
        mainWindow?.webContents.send('kb:changed')
      }
    },
    onStatusChange: (status) => {
      mainWindow?.webContents.send('mcp:status-changed', status)
    },
    inference: buildInferenceHooks()
  })

  collabHost = new CollabHostServer(workspaceManager, {
    port: Number(process.env.WATERPROOF_COLLAB_PORT || (store.getMcpConfig().port || 3344) + 1),
    embedBatch: (texts) => llamaManager.embedTexts(texts),
    onWorkspaceMutated: (workspaceId) => {
      emitWorkspacesChanged()
      if (workspaceManager.getActiveWorkspaceId() === workspaceId) {
        mainWindow?.webContents.send('kb:changed')
      }
    },
    onChangeRequestsMutated: (workspaceId) => {
      mainWindow?.webContents.send('cr:changed', {
        workspaceId,
        list: workspaceManager.listChangeRequests(workspaceId)
      })
    },
    onStatusChanged: (status) => {
      mainWindow?.webContents.send('collab:host-status-changed', status)
    }
  })

  syncClient = new CollabSyncClient(workspaceManager, {
    embedBatch: (texts) => llamaManager.embedTexts(texts),
    onWorkspaceDataChanged: (workspaceId) => {
      if (workspaceManager.getActiveWorkspaceId() === workspaceId) {
        mainWindow?.webContents.send('kb:changed')
      }
      emitWorkspacesChanged()
    },
    onWorkspaceMetaChanged: () => {
      emitWorkspacesChanged()
    },
    onChangeRequestsChanged: (workspaceId, list) => {
      mainWindow?.webContents.send('cr:changed', { workspaceId, list })
    }
  })

  lanDiscovery = new LanDiscoveryService({
    port: Number(process.env.WATERPROOF_DISCOVERY_PORT || 41234),
    getSelfMemberId: () => workspaceManager.getIdentity().id,
    getHostedBeacons: () =>
      collabHost.getStatus().running
        ? workspaceManager.listDiscoverableBeacons(collabHost.getHostUrl())
        : [],
    isAlreadyJoined: (workspaceId) => Boolean(workspaceManager.getWorkspaceMeta(workspaceId)),
    onDiscoveredChanged: (beacons) => {
      mainWindow?.webContents.send('collab:discovered-changed', beacons)
    }
  })

  registerIpcHandlers()
  createWindow()
  setupTray()

  // 后台启动协同主机、局域网 UDP 发现及已加入远端空间的 SSE 实时同步
  collabHost
    .start()
    .then(async () => {
      const ok = await lanDiscovery.start()
      collabHost.setLanDiscoveryActive(ok)
      syncClient.startAllRemoteConnections()
      emitWorkspacesChanged()
    })
    .catch(() => {
      // 端口冲突时不阻塞主窗口启动，仍保持已加入远端空间同步
      syncClient.startAllRemoteConnections()
    })

  // 后台异步初始化 llama.cpp 与本机 GPU/硬件画像，不阻塞窗口首屏
  llamaManager.init().catch(() => {})

  // 启动后延迟 5 秒静默检查一次 GitHub Release 更新
  if (app.isPackaged) {
    setTimeout(() => {
      appUpdater.checkForUpdates(true).catch(() => {})
    }, 5000)
  }

  if (store.getMcpConfig().enabled) {
    try {
      await mcpHttp.start()
    } catch {
      // 若端口被占用则在状态中记录，不阻塞主窗口打开
    }
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    } else {
      revealMainWindow(true)
    }
  })
})

app.on('before-quit', async () => {
  isQuitting = true
  lanDiscovery?.stop()
  syncClient?.dispose()
  await collabHost?.stop().catch(() => {})
  await mcpHttp?.stop().catch(() => {})
  await llamaManager?.dispose().catch(() => {})
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && isQuitting) {
    app.quit()
  }
})
