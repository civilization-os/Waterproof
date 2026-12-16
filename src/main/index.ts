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
  ThemePreference,
  runAdvancedRagSearch
} from '../core'
import { WaterproofMcpHttpServer } from '../mcp/httpServer'
import { LlamaManager } from './llamaManager'
import { AppUpdaterManager } from './updater'

let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
let isQuitting = false
let hasShownTrayHint = false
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
  return {
    collections: store.getCollections(),
    documents: store.getDocuments(),
    constellation: store.getConstellation(),
    totalChunks: store.getChunks().length,
    trashCount: store.getTrash().length,
    dataDir,
    stdioCommandExample: app.isPackaged
      ? `"${packagedCmd}"`
      : `pnpm --dir "${process.cwd()}" mcp:stdio`
  }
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
  ipcMain.handle('kb:getSnapshot', () => buildSnapshot())

  ipcMain.handle('kb:getDocChunks', (_e, docId: string) => store.getChunks(docId))

  ipcMain.handle(
    'kb:createCollection',
    (_e, name: string, description?: string, mcpExposed?: boolean) =>
      store.createCollection(name, description, mcpExposed)
  )

  ipcMain.handle('kb:deleteCollection', (_e, collectionId: string) =>
    store.deleteCollection(collectionId)
  )

  ipcMain.handle('kb:createFolder', (_e, collectionId: string, folderPath: string) =>
    store.createFolder(collectionId, folderPath)
  )

  ipcMain.handle('kb:deleteFolder', (_e, collectionId: string, folderPath: string) =>
    store.deleteFolder(collectionId, folderPath)
  )

  ipcMain.handle('kb:moveDocument', (_e, docId: string, targetFolderPath: string) =>
    store.moveDocument(docId, targetFolderPath)
  )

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
      }
    ) => {
      const res = await store.batchUpsertDocumentsAsync(
        [input],
        (texts) => llamaManager.embedTexts(texts)
      )
      const doc = res.documents[0]
      return {
        document: doc,
        chunks: store.getChunks(doc.id)
      }
    }
  )

  ipcMain.handle('kb:deleteDocument', (_e, docId: string) => store.deleteDocument(docId))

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
      return res
    }
  )

  ipcMain.handle('kb:resetDemoData', () => {
    store.seedDemoData()
    return buildSnapshot()
  })

  ipcMain.handle('kb:clearAllData', () => {
    store.clearAllKnowledgeData()
    return buildSnapshot()
  })

  ipcMain.handle('kb:getTrash', () => store.getTrash())

  ipcMain.handle('kb:restoreTrashItem', (_e, trashId: string) => {
    const res = store.restoreTrashItem(trashId)
    if (res.restored) {
      mainWindow?.webContents.send('kb:changed')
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
  store = new KnowledgeStore(dataDir, { seedIfEmpty: true })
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

  registerIpcHandlers()
  createWindow()
  setupTray()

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
  await mcpHttp?.stop().catch(() => {})
  await llamaManager?.dispose().catch(() => {})
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && isQuitting) {
    app.quit()
  }
})
