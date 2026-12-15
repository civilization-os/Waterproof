import { ChildProcessWithoutNullStreams, spawn } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import readline from 'node:readline'
import { app, net } from 'electron'
import {
  KnowledgeStore,
  LlamaEngineStatus,
  LocalModelStatus,
  MODEL_CATALOG,
  MODEL_TIERS,
  ModelMirror,
  ModelRole,
  ModelSpec,
  ModelTierId,
  ResolvedModelTierId,
  SystemHardwareProfile,
  detectSystemHardware,
  getModelSpecById,
  getTierPreset,
  resolveModelDownloadUrl
} from '../core'

const require = createRequire(import.meta.url)

interface PendingRpc {
  resolve: (val: unknown) => void
  reject: (err: Error) => void
  timer: NodeJS.Timeout
}

interface DownloadTask {
  controller: AbortController
  progressPercent: number
  downloadedBytes: number
  totalBytes: number
  speedMBps: number
  error?: string
}

/**
 * 管理本地硬件探测、GGUF 模型下载（支持 hf-mirror 国内镜像）、
 * 硬件自适应档位切换，以及隔离的 node-llama-cpp 推理子进程。
 */
export class LlamaManager {
  private readonly modelsDir: string
  private hardware: SystemHardwareProfile | null = null
  private worker: ChildProcessWithoutNullStreams | null = null
  private pending = new Map<string, PendingRpc>()
  private downloads = new Map<string, DownloadTask>()
  private engineStatus: LlamaEngineStatus = {
    ready: false,
    backend: 'fallback',
    gpuDevices: [],
    activeTier: 'fallback',
    loadedModels: { embedding: null, rerank: null, llm: null },
    vramTotalMB: 0,
    vramUsedMB: 0
  }

  constructor(
    private readonly store: KnowledgeStore,
    dataDir: string,
    private readonly callbacks?: {
      onDownloadProgress?: (payload: {
        modelId: string
        progressPercent: number
        downloadedBytes: number
        totalBytes: number
        speedMBps: number
        done?: boolean
        error?: string
      }) => void
      onEngineChanged?: (status: LlamaEngineStatus) => void
      onEmbeddingModelReady?: (modelId: string) => void
    }
  ) {
    this.modelsDir = path.join(dataDir, 'models')
    fs.mkdirSync(this.modelsDir, { recursive: true })
  }

  public getModelsDir(): string {
    return this.modelsDir
  }

  public async init(): Promise<void> {
    try {
      await this.ensureWorker()
      const snapshot = (await this.callWorker('init', {}, 15000)) as {
        backend: LlamaEngineStatus['backend']
        gpuDevices: string[]
        loadedModels: LlamaEngineStatus['loadedModels']
        vramTotalMB: number
        vramUsedMB: number
      }
      const hintBackend =
        snapshot.backend === 'fallback' ? undefined : snapshot.backend
      this.hardware = await detectSystemHardware(hintBackend)
      this.engineStatus = {
        ready: true,
        backend: snapshot.backend,
        gpuDevices: snapshot.gpuDevices,
        activeTier: this.resolveActiveTier(),
        loadedModels: snapshot.loadedModels,
        vramTotalMB: snapshot.vramTotalMB,
        vramUsedMB: snapshot.vramUsedMB
      }
    } catch (err) {
      this.hardware = await detectSystemHardware()
      this.engineStatus = {
        ready: false,
        backend: 'fallback',
        gpuDevices: [],
        activeTier: this.resolveActiveTier(),
        loadedModels: { embedding: null, rerank: null, llm: null },
        vramTotalMB: 0,
        vramUsedMB: 0,
        lastError: err instanceof Error ? err.message : String(err)
      }
    }
    this.callbacks?.onEngineChanged?.(this.engineStatus)
  }

  public async getHardware(): Promise<SystemHardwareProfile> {
    if (!this.hardware) {
      this.hardware = await detectSystemHardware()
    }
    return this.hardware
  }

  public resolveActiveTier(): ResolvedModelTierId {
    const pref = this.store.getMcpConfig().modelTier ?? 'auto'
    if (pref === 'auto') {
      return this.hardware?.recommendedTier ?? 'fallback'
    }
    return pref
  }

  public getModelPathOnDisk(spec: ModelSpec): string {
    return path.join(this.modelsDir, spec.filename)
  }

  /**
   * 解析当前生效档位下某角色（embedding / rerank / llm）实际可用的本地 GGUF 路径。
   * 仅当文件存在（或用户显式导入了自定义 GGUF）时返回路径，否则返回 null 并由上层平滑兜底。
   */
  public resolveActiveModelPath(role: ModelRole): { modelId: string; filePath: string } | null {
    const cfg = this.store.getMcpConfig()
    const customPath = cfg.customModelPaths?.[role]
    if (customPath && fs.existsSync(customPath)) {
      return { modelId: `custom:${path.basename(customPath)}`, filePath: customPath }
    }

    const tierId = this.resolveActiveTier()
    const preset = getTierPreset(tierId)
    const modelId =
      role === 'embedding'
        ? preset.embeddingModelId
        : role === 'rerank'
          ? preset.rerankModelId
          : preset.llmModelId

    if (!modelId) return null
    const spec = getModelSpecById(modelId)
    if (!spec) return null

    const filePath = this.getModelPathOnDisk(spec)
    if (fs.existsSync(filePath)) {
      return { modelId: spec.id, filePath }
    }
    return null
  }

  public async getFullState() {
    const hardware = await this.getHardware()
    const cfg = this.store.getMcpConfig()
    const selectedTier: ModelTierId = cfg.modelTier ?? 'auto'
    const mirror: ModelMirror = cfg.modelMirror ?? 'hf-mirror'
    const activeTier = this.resolveActiveTier()

    const models: LocalModelStatus[] = MODEL_CATALOG.map((spec) => {
      const filePath = this.getModelPathOnDisk(spec)
      const exists = fs.existsSync(filePath)
      const stat = exists ? fs.statSync(filePath) : null
      const dl = this.downloads.get(spec.id)

      return {
        spec,
        installed: exists,
        filePath,
        actualSizeBytes: stat?.size ?? 0,
        downloading: Boolean(dl && !dl.error),
        progressPercent: dl?.progressPercent ?? (exists ? 100 : 0),
        downloadedBytes: dl?.downloadedBytes ?? (stat?.size ?? 0),
        totalBytes: dl?.totalBytes ?? spec.approxSizeMB * 1024 * 1024,
        speedMBps: dl?.speedMBps ?? 0,
        loadedInEngine:
          Object.values(this.engineStatus.loadedModels).includes(filePath),
        error: dl?.error
      }
    })

    return {
      hardware,
      tiers: MODEL_TIERS,
      models,
      engine: {
        ...this.engineStatus,
        activeTier
      },
      modelsDir: this.modelsDir,
      selectedTier,
      mirror,
      enableLocalLlmDisambiguation: cfg.enableLocalLlmDisambiguation ?? true
    }
  }

  public async setTier(tier: ModelTierId): Promise<void> {
    this.store.updateMcpConfig({ modelTier: tier })
    this.engineStatus.activeTier = this.resolveActiveTier()
    this.callbacks?.onEngineChanged?.(this.engineStatus)
  }

  public async downloadModel(modelId: string): Promise<void> {
    const spec = getModelSpecById(modelId)
    if (!spec) throw new Error(`未知模型 ID: ${modelId}`)
    if (this.downloads.has(modelId)) return

    const mirror: ModelMirror = this.store.getMcpConfig().modelMirror ?? 'hf-mirror'
    const url = resolveModelDownloadUrl(spec, mirror)
    const targetPath = this.getModelPathOnDisk(spec)
    const partPath = `${targetPath}.part`

    const controller = new AbortController()
    const task: DownloadTask = {
      controller,
      progressPercent: 0,
      downloadedBytes: 0,
      totalBytes: spec.approxSizeMB * 1024 * 1024,
      speedMBps: 0
    }
    this.downloads.set(modelId, task)

    // 异步后台流式下载，避免阻塞 IPC invoke 返回
    ;(async () => {
      try {
        const res = await net.fetch(url, {
          signal: controller.signal,
          redirect: 'follow',
          headers: { 'User-Agent': 'Waterproof-Desktop/1.0' }
        })
        if (!res.ok || !res.body) {
          throw new Error(`HTTP ${res.status} (${res.statusText})`)
        }

        const headerLen = Number(res.headers.get('content-length') || '0')
        if (headerLen > 0) task.totalBytes = headerLen

        const writer = fs.createWriteStream(partPath)
        const reader = res.body.getReader()
        let lastEmit = 0
        let lastBytes = 0
        let lastTime = Date.now()

        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          if (value) {
            writer.write(Buffer.from(value))
            task.downloadedBytes += value.byteLength
            const now = Date.now()
            if (now - lastEmit >= 250) {
              const dt = Math.max(0.1, (now - lastTime) / 1000)
              task.speedMBps = Number(
                ((task.downloadedBytes - lastBytes) / (1024 * 1024) / dt).toFixed(2)
              )
              task.progressPercent = Math.min(
                99,
                Math.round((task.downloadedBytes / Math.max(1, task.totalBytes)) * 100)
              )
              lastEmit = now
              lastBytes = task.downloadedBytes
              lastTime = now
              this.callbacks?.onDownloadProgress?.({
                modelId,
                progressPercent: task.progressPercent,
                downloadedBytes: task.downloadedBytes,
                totalBytes: task.totalBytes,
                speedMBps: task.speedMBps
              })
            }
          }
        }

        await new Promise<void>((resolve, reject) => {
          writer.on('finish', () => resolve())
          writer.on('error', reject)
          writer.end()
        })

        fs.renameSync(partPath, targetPath)
        this.downloads.delete(modelId)
        this.callbacks?.onDownloadProgress?.({
          modelId,
          progressPercent: 100,
          downloadedBytes: task.downloadedBytes,
          totalBytes: task.downloadedBytes,
          speedMBps: 0,
          done: true
        })
        if (spec.role === 'embedding') {
          this.callbacks?.onEmbeddingModelReady?.(modelId)
        }
      } catch (err) {
        try {
          if (fs.existsSync(partPath)) fs.unlinkSync(partPath)
        } catch {
          // ignore
        }
        const message =
          err instanceof Error && err.name === 'AbortError'
            ? '已取消下载'
            : err instanceof Error
              ? err.message
              : String(err)
        this.downloads.delete(modelId)
        this.callbacks?.onDownloadProgress?.({
          modelId,
          progressPercent: 0,
          downloadedBytes: 0,
          totalBytes: task.totalBytes,
          speedMBps: 0,
          error: message
        })
      }
    })()
  }

  public async downloadTierBundle(tier: ResolvedModelTierId): Promise<void> {
    const preset = getTierPreset(tier)
    const ids = [preset.embeddingModelId, preset.rerankModelId, preset.llmModelId].filter(
      (id): id is string => Boolean(id)
    )
    for (const id of ids) {
      const spec = getModelSpecById(id)
      if (spec && !fs.existsSync(this.getModelPathOnDisk(spec))) {
        await this.downloadModel(id)
      }
    }
  }

  public cancelDownload(modelId: string): void {
    const task = this.downloads.get(modelId)
    if (task) {
      task.controller.abort()
      this.downloads.delete(modelId)
    }
  }

  public async deleteModel(modelId: string): Promise<void> {
    const spec = getModelSpecById(modelId)
    if (!spec) return
    const targetPath = this.getModelPathOnDisk(spec)
    if (Object.values(this.engineStatus.loadedModels).includes(targetPath)) {
      await this.callWorker('unload', { role: spec.role }, 5000).catch(() => {})
    }
    if (fs.existsSync(targetPath)) {
      fs.unlinkSync(targetPath)
    }
    await this.refreshStatus()
  }

  public async refreshStatus(): Promise<LlamaEngineStatus> {
    try {
      const snapshot = (await this.callWorker('status', {}, 5000)) as {
        backend: LlamaEngineStatus['backend']
        gpuDevices: string[]
        loadedModels: LlamaEngineStatus['loadedModels']
        vramTotalMB: number
        vramUsedMB: number
      }
      this.engineStatus = {
        ready: true,
        backend: snapshot.backend,
        gpuDevices: snapshot.gpuDevices,
        activeTier: this.resolveActiveTier(),
        loadedModels: snapshot.loadedModels,
        vramTotalMB: snapshot.vramTotalMB,
        vramUsedMB: snapshot.vramUsedMB
      }
    } catch {
      // keep existing status
    }
    this.callbacks?.onEngineChanged?.(this.engineStatus)
    return this.engineStatus
  }

  public async embedTexts(texts: string[]): Promise<{
    vectors: number[][]
    modelId: string
  } | null> {
    const resolved = this.resolveActiveModelPath('embedding')
    if (!resolved || texts.length === 0) return null
    try {
      await this.ensureWorker()
      const res = (await this.callWorker(
        'embed',
        { modelPath: resolved.filePath, texts },
        60_000
      )) as { vectors: number[][] }
      await this.refreshStatus()
      return { vectors: res.vectors, modelId: resolved.modelId }
    } catch {
      return null
    }
  }

  public async rerankDocuments(
    query: string,
    documents: string[]
  ): Promise<{ scores: number[]; modelId: string } | null> {
    const resolved = this.resolveActiveModelPath('rerank')
    if (!resolved || documents.length === 0) return null
    try {
      await this.ensureWorker()
      const res = (await this.callWorker(
        'rerank',
        { modelPath: resolved.filePath, query, documents },
        60_000
      )) as { scores: number[] }
      await this.refreshStatus()
      return { scores: res.scores, modelId: resolved.modelId }
    } catch {
      return null
    }
  }

  public async disambiguateWithLlm(
    query: string,
    candidates: string[]
  ): Promise<{ selectedLabel: string; rewrittenQueries: string[]; modelId: string } | null> {
    const cfg = this.store.getMcpConfig()
    if (cfg.enableLocalLlmDisambiguation === false) return null
    const resolved = this.resolveActiveModelPath('llm')
    if (!resolved) return null
    try {
      await this.ensureWorker()
      const res = (await this.callWorker(
        'disambiguate',
        { modelPath: resolved.filePath, query, candidates },
        45_000
      )) as { selectedLabel?: string; rewrittenQueries?: string[] }
      await this.refreshStatus()
      return {
        selectedLabel: res.selectedLabel ?? '',
        rewrittenQueries: Array.isArray(res.rewrittenQueries) ? res.rewrittenQueries : [],
        modelId: resolved.modelId
      }
    } catch {
      return null
    }
  }

  public async dispose(): Promise<void> {
    if (this.worker) {
      await this.callWorker('unload', { role: 'all' }, 3000).catch(() => {})
      this.worker.kill()
      this.worker = null
    }
  }

  private resolveLlamaWorkerScript(): string {
    if (app.isPackaged) {
      return path.join(process.resourcesPath, 'bin', 'llama-worker.mjs')
    }
    return path.resolve(process.cwd(), 'resources', 'bin', 'llama-worker.mjs')
  }

  private resolveLlamaPackageEntry(): string {
    return require.resolve('node-llama-cpp')
  }

  private async ensureWorker(): Promise<void> {
    if (this.worker && !this.worker.killed) return

    const scriptPath = this.resolveLlamaWorkerScript()
    if (!fs.existsSync(scriptPath)) {
      throw new Error(`找不到 llama-worker.mjs: ${scriptPath}`)
    }

    const child = spawn(process.execPath, [scriptPath], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: '1',
        WATERPROOF_LLAMA_PKG: this.resolveLlamaPackageEntry()
      }
    })

    const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity })
    rl.on('line', (line) => {
      const trimmed = line.trim()
      if (!trimmed.startsWith('{')) return
      try {
        const msg = JSON.parse(trimmed) as {
          id: string
          ok: boolean
          result?: unknown
          error?: string
        }
        const entry = this.pending.get(msg.id)
        if (!entry) return
        clearTimeout(entry.timer)
        this.pending.delete(msg.id)
        if (msg.ok) {
          entry.resolve(msg.result)
        } else {
          entry.reject(new Error(msg.error || 'llama-worker error'))
        }
      } catch {
        // ignore non-json noise
      }
    })

    child.on('exit', () => {
      this.worker = null
      for (const [id, entry] of this.pending.entries()) {
        clearTimeout(entry.timer)
        entry.reject(new Error('llama-worker exited unexpectedly'))
        this.pending.delete(id)
      }
    })

    this.worker = child
  }

  private callWorker(
    method: string,
    params: Record<string, unknown>,
    timeoutMs: number
  ): Promise<unknown> {
    if (!this.worker || !this.worker.stdin.writable) {
      return Promise.reject(new Error('llama-worker is not running'))
    }
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`llama-worker timeout (${method})`))
      }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer })
      this.worker!.stdin.write(JSON.stringify({ id, method, params }) + '\n')
    })
  }
}
