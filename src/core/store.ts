import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {
  ChunkRecord,
  Collection,
  ConstellationGraph,
  DocumentFormat,
  DocumentRecord,
  DocumentVersionRecord,
  DocumentVersionSource,
  McpCallLog,
  McpServerConfig,
  McpToolName,
  OpLogAction,
  OpLogEntry,
  RagProfile,
  SavedAssetInfo,
  TrashItem
} from './types'
import { chunkDocument, extractEntitiesAndTags } from './chunker'
import { buildConstellationGraph } from './constellation'
import { computeLineDiff, summarizeDiffStats } from './diff'
import {
  DEFAULT_COLLECTIONS,
  DEFAULT_MCP_CONFIG,
  DEFAULT_RAG_PROFILE,
  SEED_DOCUMENTS
} from './seed'

const MAX_DOC_VERSIONS = 50

export interface PersistedState {
  version: number
  revision?: number
  collections: Collection[]
  documents: DocumentRecord[]
  chunks: ChunkRecord[]
  mcpConfig: McpServerConfig
  mcpLogs: McpCallLog[]
  ragProfile?: RagProfile
  trash?: TrashItem[]
}

interface ShardedManifest {
  version: number
  revision: number
  collections: Collection[]
  ragProfile: RagProfile
  trash: TrashItem[]
  mcpConfig?: McpServerConfig
  mcpLogs?: McpCallLog[]
}

export interface GlobalConfigHooks {
  getMcpConfig: () => McpServerConfig
  saveMcpConfig: (cfg: McpServerConfig) => void
  getMcpLogs: () => McpCallLog[]
  saveMcpLogs: (logs: McpCallLog[]) => void
}

export interface KnowledgeStoreOptions {
  seedIfEmpty?: boolean
  defaultCollections?: Collection[]
  migrateFromLegacyFile?: string
  actorProvider?: () => { id: string; name: string }
  globalConfigHooks?: GlobalConfigHooks
  onRevisionChanged?: (revision: number, entry: OpLogEntry) => void
}

export interface UpsertDocumentInput {
  id?: string
  collectionId: string
  title: string
  path: string
  format?: DocumentFormat
  content: string
  versionSummary?: string
  versionSource?: DocumentVersionSource
  versionTag?: string
  authorOverride?: { id: string; name: string }
}

export function detectFormatFromPath(filePath: string): DocumentFormat {
  const ext = path.extname(filePath).toLowerCase()
  if (ext === '.md' || ext === '.mdx') return 'markdown'
  if (ext === '.json') return 'json'
  if (['.ts', '.tsx', '.js', '.jsx', '.py', '.go', '.rs', '.java', '.css'].includes(ext)) {
    return 'code'
  }
  return 'text'
}

function safeShardFilename(docId: string): string {
  const sanitized = docId.replace(/[^a-zA-Z0-9._-]/g, '_')
  return `${sanitized || 'doc'}.json`
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const tmpPath = `${filePath}.${process.pid}.${Math.random().toString(36).slice(2, 7)}.tmp`
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf-8')
  fs.renameSync(tmpPath, filePath)
}

function sha256Text(content: string): string {
  return crypto.createHash('sha256').update(content, 'utf-8').digest('hex').slice(0, 16)
}

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml'
}

const EXT_BY_MIME: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/svg+xml': '.svg'
}

export function mergeMcpConfigWithDefaults(loaded?: McpServerConfig): McpServerConfig {
  if (!loaded) return structuredClone(DEFAULT_MCP_CONFIG)
  const existingTools = new Map((loaded.tools ?? []).map((t) => [t.name, t]))
  const mergedTools = DEFAULT_MCP_CONFIG.tools.map((def) => {
    const prev = existingTools.get(def.name)
    return prev ? { ...def, enabled: prev.enabled } : { ...def }
  })
  return {
    ...structuredClone(DEFAULT_MCP_CONFIG),
    ...loaded,
    tools: mergedTools
  }
}

/**
 * 本地零原生依赖的分片目录 + OpLog 原子化持久化存储：
 * - `manifest.json`: 知识集、RAG 档案、废纸篓、当前 revision
 * - `docs/<docId>.json`: 单篇文档独立分片
 * - `chunks/<docId>.json`: 单篇文档的切片与向量分片
 * - `versions/<docId>.json`: 单篇文档的历史版本快照（按哈希去重、支持标签与一键回滚）
 * - `assets/<file>`: 工作区本地图片/媒体资源
 * - `oplog.jsonl`: 追加写入的结构化操作日志，支撑后续局域网增量同步与审计
 *
 * 自动兼容并无损迁移旧版单文件 `waterproof-index.json`。
 */
export class KnowledgeStore {
  private readonly storageDir: string
  private readonly manifestPath: string
  private readonly docsDir: string
  private readonly chunksDir: string
  private readonly versionsDir: string
  private readonly assetsDir: string
  private readonly opLogPath: string
  private readonly legacyStoreFilePath: string
  private readonly defaultCollections: Collection[]
  private readonly globalConfigHooks?: GlobalConfigHooks
  private readonly actorProvider?: () => { id: string; name: string }
  private readonly onRevisionChanged?: (revision: number, entry: OpLogEntry) => void

  private state: PersistedState
  private revision = 0
  private graph: ConstellationGraph

  constructor(dataDir: string, options: KnowledgeStoreOptions = {}) {
    this.storageDir = dataDir
    this.manifestPath = path.join(dataDir, 'manifest.json')
    this.docsDir = path.join(dataDir, 'docs')
    this.chunksDir = path.join(dataDir, 'chunks')
    this.versionsDir = path.join(dataDir, 'versions')
    this.assetsDir = path.join(dataDir, 'assets')
    this.opLogPath = path.join(dataDir, 'oplog.jsonl')
    this.legacyStoreFilePath =
      options.migrateFromLegacyFile ?? path.join(dataDir, 'waterproof-index.json')
    this.defaultCollections = options.defaultCollections
      ? structuredClone(options.defaultCollections)
      : structuredClone(DEFAULT_COLLECTIONS)
    this.globalConfigHooks = options.globalConfigHooks
    this.actorProvider = options.actorProvider
    this.onRevisionChanged = options.onRevisionChanged

    fs.mkdirSync(this.storageDir, { recursive: true })
    fs.mkdirSync(this.docsDir, { recursive: true })
    fs.mkdirSync(this.chunksDir, { recursive: true })
    fs.mkdirSync(this.versionsDir, { recursive: true })
    fs.mkdirSync(this.assetsDir, { recursive: true })

    const seedIfEmpty = options.seedIfEmpty ?? true

    if (fs.existsSync(this.manifestPath)) {
      this.state = this.loadShardedState()
    } else if (fs.existsSync(this.legacyStoreFilePath)) {
      this.state = this.migrateFromLegacySingleFile(this.legacyStoreFilePath)
    } else {
      this.state = this.createEmptyState()
      this.revision = 1
      if (seedIfEmpty) {
        this.seedDemoData()
      } else {
        this.saveAllShards()
      }
    }

    this.graph = buildConstellationGraph(this.state.documents, this.state.chunks)
  }

  private createEmptyState(): PersistedState {
    return {
      version: 2,
      revision: 1,
      collections: structuredClone(this.defaultCollections),
      documents: [],
      chunks: [],
      mcpConfig: this.globalConfigHooks
        ? this.globalConfigHooks.getMcpConfig()
        : structuredClone(DEFAULT_MCP_CONFIG),
      mcpLogs: this.globalConfigHooks ? this.globalConfigHooks.getMcpLogs() : [],
      ragProfile: structuredClone(DEFAULT_RAG_PROFILE),
      trash: []
    }
  }

  private loadShardedState(): PersistedState {
    try {
      const raw = fs.readFileSync(this.manifestPath, 'utf-8')
      const manifest = JSON.parse(raw) as Partial<ShardedManifest>
      this.revision = typeof manifest.revision === 'number' && manifest.revision >= 0
        ? manifest.revision
        : 1

      const documents: DocumentRecord[] = []
      if (fs.existsSync(this.docsDir)) {
        for (const file of fs.readdirSync(this.docsDir)) {
          if (!file.endsWith('.json')) continue
          try {
            const docRaw = fs.readFileSync(path.join(this.docsDir, file), 'utf-8')
            const doc = JSON.parse(docRaw) as DocumentRecord
            if (doc && doc.id) documents.push(doc)
          } catch {
            // 跳过损坏分片
          }
        }
      }

      const chunks: ChunkRecord[] = []
      if (fs.existsSync(this.chunksDir)) {
        for (const file of fs.readdirSync(this.chunksDir)) {
          if (!file.endsWith('.json')) continue
          try {
            const chunkRaw = fs.readFileSync(path.join(this.chunksDir, file), 'utf-8')
            const list = JSON.parse(chunkRaw) as ChunkRecord[]
            if (Array.isArray(list)) chunks.push(...list)
          } catch {
            // 跳过损坏切片分片
          }
        }
      }

      return {
        version: manifest.version ?? 2,
        revision: this.revision,
        collections: manifest.collections ?? structuredClone(this.defaultCollections),
        documents,
        chunks,
        mcpConfig: this.globalConfigHooks
          ? this.globalConfigHooks.getMcpConfig()
          : mergeMcpConfigWithDefaults(manifest.mcpConfig),
        mcpLogs: this.globalConfigHooks
          ? this.globalConfigHooks.getMcpLogs()
          : (manifest.mcpLogs ?? []),
        ragProfile: { ...DEFAULT_RAG_PROFILE, ...(manifest.ragProfile ?? {}) },
        trash: manifest.trash ?? []
      }
    } catch {
      this.revision = 1
      return this.createEmptyState()
    }
  }

  private migrateFromLegacySingleFile(legacyPath: string): PersistedState {
    try {
      const raw = fs.readFileSync(legacyPath, 'utf-8')
      const parsed = JSON.parse(raw) as PersistedState
      const mergedMcp = mergeMcpConfigWithDefaults(parsed.mcpConfig)
      const legacyLogs = parsed.mcpLogs ?? []
      if (this.globalConfigHooks) {
        this.globalConfigHooks.saveMcpConfig(mergedMcp)
        this.globalConfigHooks.saveMcpLogs(legacyLogs)
      }
      this.revision = parsed.revision ?? 1
      const state: PersistedState = {
        version: 2,
        revision: this.revision,
        collections: parsed.collections ?? structuredClone(this.defaultCollections),
        documents: parsed.documents ?? [],
        chunks: parsed.chunks ?? [],
        mcpConfig: mergedMcp,
        mcpLogs: legacyLogs,
        ragProfile: { ...DEFAULT_RAG_PROFILE, ...(parsed.ragProfile ?? {}) },
        trash: parsed.trash ?? []
      }
      this.state = state
      this.saveAllShards()
      this.appendOpLogEntry(
        'workspace.create',
        `从旧版单文件索引无损迁移 (${state.documents.length} 篇文档, ${state.chunks.length} 个切片)`,
        undefined,
        false
      )
      return state
    } catch {
      this.revision = 1
      const fallback = this.createEmptyState()
      this.state = fallback
      this.saveAllShards()
      return fallback
    }
  }

  private appendOpLogEntry(
    action: OpLogAction,
    summary: string,
    entityId?: string,
    bumpRevision = true
  ): OpLogEntry {
    if (bumpRevision) {
      this.revision += 1
      this.state.revision = this.revision
    }
    const actor = this.actorProvider?.() ?? { id: 'local', name: '本地用户' }
    const entry: OpLogEntry = {
      revision: this.revision,
      id: `op-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      actorId: actor.id,
      actorName: actor.name,
      action,
      entityId,
      summary
    }
    try {
      fs.appendFileSync(this.opLogPath, `${JSON.stringify(entry)}\n`, 'utf-8')
    } catch {
      // 忽略日志追加受限场景
    }
    if (bumpRevision) {
      this.onRevisionChanged?.(this.revision, entry)
    }
    return entry
  }

  private saveManifest(): void {
    const manifest: ShardedManifest = {
      version: 2,
      revision: this.revision,
      collections: this.state.collections,
      ragProfile: this.state.ragProfile ?? structuredClone(DEFAULT_RAG_PROFILE),
      trash: this.state.trash ?? []
    }
    if (!this.globalConfigHooks) {
      manifest.mcpConfig = this.state.mcpConfig
      manifest.mcpLogs = this.state.mcpLogs
    }
    writeJsonAtomic(this.manifestPath, manifest)
  }

  private saveDocumentShard(docId: string): void {
    const doc = this.state.documents.find((d) => d.id === docId)
    const fileName = safeShardFilename(docId)
    const docPath = path.join(this.docsDir, fileName)
    const chunkPath = path.join(this.chunksDir, fileName)

    if (!doc) {
      if (fs.existsSync(docPath)) fs.unlinkSync(docPath)
      if (fs.existsSync(chunkPath)) fs.unlinkSync(chunkPath)
      return
    }

    writeJsonAtomic(docPath, doc)
    const docChunks = this.state.chunks.filter((c) => c.docId === docId)
    writeJsonAtomic(chunkPath, docChunks)
  }

  private removeDocumentShard(docId: string): void {
    const fileName = safeShardFilename(docId)
    const docPath = path.join(this.docsDir, fileName)
    const chunkPath = path.join(this.chunksDir, fileName)
    if (fs.existsSync(docPath)) fs.unlinkSync(docPath)
    if (fs.existsSync(chunkPath)) fs.unlinkSync(chunkPath)
  }

  private saveAllShards(): void {
    fs.mkdirSync(this.docsDir, { recursive: true })
    fs.mkdirSync(this.chunksDir, { recursive: true })

    const activeFiles = new Set<string>()
    const chunksByDoc = new Map<string, ChunkRecord[]>()
    for (const chunk of this.state.chunks) {
      const arr = chunksByDoc.get(chunk.docId)
      if (arr) arr.push(chunk)
      else chunksByDoc.set(chunk.docId, [chunk])
    }

    for (const doc of this.state.documents) {
      const fileName = safeShardFilename(doc.id)
      activeFiles.add(fileName)
      writeJsonAtomic(path.join(this.docsDir, fileName), doc)
      writeJsonAtomic(path.join(this.chunksDir, fileName), chunksByDoc.get(doc.id) ?? [])
    }

    // 清理不再存在的旧分片
    for (const dir of [this.docsDir, this.chunksDir]) {
      for (const file of fs.readdirSync(dir)) {
        if (file.endsWith('.json') && !activeFiles.has(file)) {
          fs.unlinkSync(path.join(dir, file))
        }
      }
    }

    this.saveManifest()
  }

  public getStorageDir(): string {
    return this.storageDir
  }

  public getStoreFilePath(): string {
    return this.manifestPath
  }

  public getRevision(): number {
    return this.revision
  }

  public getOpLog(limit = 60, sinceRevision?: number): OpLogEntry[] {
    if (!fs.existsSync(this.opLogPath)) return []
    try {
      const lines = fs
        .readFileSync(this.opLogPath, 'utf-8')
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
      const entries: OpLogEntry[] = []
      for (const line of lines) {
        try {
          const item = JSON.parse(line) as OpLogEntry
          if (sinceRevision !== undefined && item.revision <= sinceRevision) continue
          entries.push(item)
        } catch {
          // 跳过格式异常行
        }
      }
      entries.reverse()
      return limit > 0 ? entries.slice(0, limit) : entries
    } catch {
      return []
    }
  }

  /**
   * 外部模块（如成员管理/变更请求）写入一条带自定义操作者的 OpLog 修订记录。
   */
  public recordOpLog(
    action: OpLogAction,
    summary: string,
    entityId?: string,
    actorOverride?: { id: string; name: string }
  ): OpLogEntry {
    this.revision += 1
    this.state.revision = this.revision
    const actor = actorOverride ?? this.actorProvider?.() ?? { id: 'local', name: '本地用户' }
    const entry: OpLogEntry = {
      revision: this.revision,
      id: `op-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      actorId: actor.id,
      actorName: actor.name,
      action,
      entityId,
      summary
    }
    try {
      fs.appendFileSync(this.opLogPath, `${JSON.stringify(entry)}\n`, 'utf-8')
    } catch {
      // 忽略日志追加受限场景
    }
    this.saveManifest()
    this.onRevisionChanged?.(this.revision, entry)
    return entry
  }

  /**
   * 将远端 Host 下发的快照增量合并到本地镜像分片库：
   * 仅对内容/路径/标题发生变化的文档重新切片并写分片，未变更文档复用本机已有切片与向量。
   */
  public async applyRemoteSnapshot(
    payload: {
      revision: number
      collections: Collection[]
      documents: DocumentRecord[]
      ragProfile?: RagProfile
      oplog?: OpLogEntry[]
    },
    embedBatch?: (texts: string[]) => Promise<{ vectors: number[][]; modelId: string } | null>
  ): Promise<{ changedDocs: number; removedDocs: number; revision: number }> {
    const profile = payload.ragProfile
      ? { ...DEFAULT_RAG_PROFILE, ...payload.ragProfile }
      : this.getRagProfile()
    this.state.ragProfile = profile
    this.state.collections = structuredClone(payload.collections)

    const existingDocMap = new Map(this.state.documents.map((d) => [d.id, d]))
    const incomingIds = new Set(payload.documents.map((d) => d.id))

    let removedDocs = 0
    for (const oldDoc of this.state.documents) {
      if (!incomingIds.has(oldDoc.id)) {
        this.removeDocumentShard(oldDoc.id)
        removedDocs += 1
      }
    }

    const nextDocuments: DocumentRecord[] = []
    const unchangedDocIds = new Set<string>()
    const changedDocsList: DocumentRecord[] = []
    const newChunksToEmbed: ChunkRecord[] = []

    for (const remoteDoc of payload.documents) {
      const prev = existingDocMap.get(remoteDoc.id)
      const isSame =
        prev &&
        prev.content === remoteDoc.content &&
        prev.title === remoteDoc.title &&
        prev.path === remoteDoc.path &&
        prev.collectionId === remoteDoc.collectionId &&
        this.state.chunks.some((c) => c.docId === remoteDoc.id)

      if (isSame) {
        nextDocuments.push(prev)
        unchangedDocIds.add(remoteDoc.id)
      } else {
        const { entities, tags } = extractEntitiesAndTags(remoteDoc.content)
        const docCopy: DocumentRecord = {
          ...structuredClone(remoteDoc),
          entities,
          tags,
          indexedAt: new Date().toISOString()
        }
        nextDocuments.push(docCopy)
        changedDocsList.push(docCopy)
        const chunks = chunkDocument(docCopy, {
          targetTokens: profile.targetTokens,
          overlapLines: profile.overlapLines
        })
        newChunksToEmbed.push(...chunks)
      }
    }

    if (embedBatch && newChunksToEmbed.length > 0) {
      const texts = newChunksToEmbed.map(
        (c) => `${c.docTitle} ${c.headingPath.join(' ')}\n${c.content}`
      )
      const embRes = await embedBatch(texts).catch(() => null)
      if (embRes && embRes.vectors.length === newChunksToEmbed.length) {
        newChunksToEmbed.forEach((c, idx) => {
          c.vector = embRes.vectors[idx]
        })
      }
    }

    const preservedChunks = this.state.chunks.filter((c) => unchangedDocIds.has(c.docId))
    this.state.documents = nextDocuments
    this.state.chunks = [...preservedChunks, ...newChunksToEmbed]
    this.revision = Math.max(this.revision, payload.revision)
    this.state.revision = this.revision

    if (payload.oplog && payload.oplog.length > 0) {
      const chronological = [...payload.oplog].sort((a, b) => a.revision - b.revision)
      const lines = chronological.map((e) => JSON.stringify(e)).join('\n') + '\n'
      fs.writeFileSync(this.opLogPath, lines, 'utf-8')
    }

    for (const doc of changedDocsList) {
      this.saveDocumentShard(doc.id)
    }
    this.rebuildGraph()
    this.saveManifest()

    return {
      changedDocs: changedDocsList.length,
      removedDocs,
      revision: this.revision
    }
  }

  /**
   * 写入开箱即用的示例知识库，方便体验消歧、重排序、星图与 MCP 调试。
   */
  public seedDemoData(): void {
    const now = new Date().toISOString()
    this.state.collections = structuredClone(DEFAULT_COLLECTIONS)
    this.state.documents = []
    this.state.chunks = []

    for (const seed of SEED_DOCUMENTS) {
      const { entities, tags } = extractEntitiesAndTags(seed.content)
      const doc: DocumentRecord = {
        id: seed.id,
        collectionId: seed.collectionId,
        title: seed.title,
        path: seed.path,
        format: detectFormatFromPath(seed.path),
        content: seed.content,
        sizeBytes: Buffer.byteLength(seed.content, 'utf-8'),
        tags,
        entities,
        updatedAt: now,
        indexedAt: now
      }
      this.state.documents.push(doc)
      this.state.chunks.push(...chunkDocument(doc))
    }

    const existingLogs = this.getMcpLogs()
    if (existingLogs.length === 0) {
      const seedLog: McpCallLog = {
        id: 'log-seed-1',
        timestamp: now,
        clientName: 'Cursor IDE',
        transport: 'http',
        method: 'tools/call',
        toolName: 'search_knowledge',
        paramsSummary: '"token 刷新怎么处理？"',
        requestPayload: {
          jsonrpc: '2.0',
          method: 'tools/call',
          params: {
            name: 'search_knowledge',
            arguments: { query: 'token 刷新怎么处理？', top_k: 4 }
          }
        },
        responsePayload: {
          disambiguatedEntity: 'Refresh Token',
          rerankModel: 'local-cross-feature-v1',
          hits: 3
        },
        latencyMs: 14,
        status: 'ok',
        resultSummary: '3 chunks · Rerank 0.97'
      }
      this.state.mcpLogs = [seedLog]
      this.globalConfigHooks?.saveMcpLogs(this.state.mcpLogs)
    }

    this.rebuildGraph()
    this.appendOpLogEntry('kb.reset', `初始化示例知识库 (${this.state.documents.length} 篇文档)`)
    this.saveAllShards()
  }

  /**
   * 从磁盘重新加载（用于 stdio 进程或跨进程同步最新索引）。
   */
  public reload(): void {
    if (fs.existsSync(this.manifestPath)) {
      this.state = this.loadShardedState()
      this.rebuildGraph()
    } else if (fs.existsSync(this.legacyStoreFilePath)) {
      this.state = this.migrateFromLegacySingleFile(this.legacyStoreFilePath)
      this.rebuildGraph()
    }
  }

  private rebuildGraph(): void {
    this.graph = buildConstellationGraph(this.state.documents, this.state.chunks)
  }

  public getCollections(): Collection[] {
    return this.state.collections
  }

  private normalizeFolderPath(raw: string): string {
    return raw
      .replace(/\\/g, '/')
      .split('/')
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && s !== '.' && s !== '..')
      .join('/')
  }

  private collectFolderAncestors(folderPath: string): string[] {
    const clean = this.normalizeFolderPath(folderPath)
    if (!clean) return []
    const parts = clean.split('/')
    const res: string[] = []
    for (let i = 0; i < parts.length; i++) {
      res.push(parts.slice(0, i + 1).join('/'))
    }
    return res
  }

  public getCollectionFolders(collectionId: string): string[] {
    const col = this.state.collections.find((c) => c.id === collectionId)
    if (!col) return []
    const set = new Set<string>()
    for (const f of col.folders ?? []) {
      for (const anc of this.collectFolderAncestors(f)) set.add(anc)
    }
    for (const doc of this.state.documents) {
      if (doc.collectionId !== collectionId) continue
      const dir = path.posix.dirname(doc.path.replace(/\\/g, '/'))
      if (dir && dir !== '.') {
        for (const anc of this.collectFolderAncestors(dir)) set.add(anc)
      }
    }
    return Array.from(set).sort()
  }

  public createFolder(collectionId: string, folderPath: string): Collection[] {
    const ancestors = this.collectFolderAncestors(folderPath)
    if (ancestors.length === 0) return this.state.collections
    this.state.collections = this.state.collections.map((c) => {
      if (c.id !== collectionId) return c
      const merged = Array.from(new Set([...(c.folders ?? []), ...ancestors])).sort()
      return { ...c, folders: merged }
    })
    this.appendOpLogEntry('folder.create', `新建目录 ${ancestors[ancestors.length - 1]}`, collectionId)
    this.saveManifest()
    return this.state.collections
  }

  public moveDocument(
    docId: string,
    targetFolderPath: string
  ): { document: DocumentRecord; chunks: ChunkRecord[] } | null {
    const doc = this.state.documents.find((d) => d.id === docId)
    if (!doc) return null
    return this.moveDocumentTo(docId, doc.collectionId, targetFolderPath)
  }

  public moveDocumentTo(
    docId: string,
    targetCollectionId: string,
    targetFolderPath: string
  ): { document: DocumentRecord; chunks: ChunkRecord[] } | null {
    const doc = this.state.documents.find((d) => d.id === docId)
    if (!doc) return null
    const targetCol = this.state.collections.find((c) => c.id === targetCollectionId)
    if (!targetCol) return null

    const cleanFolder = this.normalizeFolderPath(targetFolderPath)
    const fileName = path.posix.basename(doc.path.replace(/\\/g, '/'))
    const nextPath = cleanFolder ? `${cleanFolder}/${fileName}` : fileName
    if (doc.collectionId === targetCollectionId && doc.path === nextPath) {
      return { document: doc, chunks: this.getChunks(docId) }
    }

    const now = new Date().toISOString()
    const updatedDoc: DocumentRecord = {
      ...doc,
      collectionId: targetCollectionId,
      path: nextPath,
      updatedAt: now
    }

    this.state.documents = this.state.documents.map((d) => (d.id === docId ? updatedDoc : d))
    this.state.chunks = this.state.chunks.map((c) =>
      c.docId === docId
        ? { ...c, collectionId: targetCollectionId, docPath: nextPath }
        : c
    )

    if (cleanFolder) {
      const ancestors = this.collectFolderAncestors(cleanFolder)
      this.state.collections = this.state.collections.map((c) =>
        c.id === targetCollectionId
          ? {
              ...c,
              folders: Array.from(new Set([...(c.folders ?? []), ...ancestors])).sort()
            }
          : c
      )
    }

    this.rebuildGraph()
    const colLabel =
      doc.collectionId !== targetCollectionId ? `[${targetCol.name}] ` : ''
    this.appendOpLogEntry(
      'document.move',
      `移动文档 ${doc.title} → ${colLabel}${nextPath}`,
      docId
    )
    this.saveDocumentShard(docId)
    this.saveManifest()
    return {
      document: updatedDoc,
      chunks: this.getChunks(docId)
    }
  }

  public renameDocument(
    docId: string,
    newTitle: string,
    newFileName?: string
  ): { document: DocumentRecord; chunks: ChunkRecord[] } | null {
    const doc = this.state.documents.find((d) => d.id === docId)
    if (!doc) return null

    const cleanTitle = newTitle.trim()
    if (!cleanTitle) return null

    const normPath = doc.path.replace(/\\/g, '/')
    const dir = path.posix.dirname(normPath)
    const oldBase = path.posix.basename(normPath)
    const oldExt = path.posix.extname(oldBase) || '.md'

    let nextBase = oldBase
    if (newFileName !== undefined && newFileName.trim()) {
      const rawBase = path.posix.basename(newFileName.trim().replace(/\\/g, '/'))
      if (rawBase && rawBase !== '.' && rawBase !== '..') {
        nextBase = path.posix.extname(rawBase) ? rawBase : `${rawBase}${oldExt}`
      }
    }
    const nextPath = dir && dir !== '.' ? `${dir}/${nextBase}` : nextBase

    if (doc.title === cleanTitle && doc.path === nextPath) {
      return { document: doc, chunks: this.getChunks(docId) }
    }

    const now = new Date().toISOString()
    const updatedDoc: DocumentRecord = {
      ...doc,
      title: cleanTitle,
      path: nextPath,
      format: detectFormatFromPath(nextPath),
      updatedAt: now
    }

    this.state.documents = this.state.documents.map((d) => (d.id === docId ? updatedDoc : d))
    this.state.chunks = this.state.chunks.map((c) =>
      c.docId === docId ? { ...c, docTitle: cleanTitle, docPath: nextPath } : c
    )

    this.recordDocumentVersion(updatedDoc, doc, {
      source: 'rename',
      summary: `重命名：${doc.title} → ${cleanTitle}`
    })
    this.rebuildGraph()
    this.appendOpLogEntry(
      'document.rename',
      `重命名文档 ${doc.title} → ${cleanTitle} (${nextPath})`,
      docId
    )
    this.saveDocumentShard(docId)
    this.saveManifest()
    return {
      document: updatedDoc,
      chunks: this.getChunks(docId)
    }
  }

  public renameFolder(
    collectionId: string,
    oldFolderPath: string,
    newFolderPath: string
  ): { movedDocs: number; collections: Collection[] } {
    const oldClean = this.normalizeFolderPath(oldFolderPath)
    const newClean = this.normalizeFolderPath(newFolderPath)
    if (!oldClean || !newClean || oldClean === newClean) {
      return { movedDocs: 0, collections: this.state.collections }
    }
    if (newClean.startsWith(`${oldClean}/`)) {
      throw new Error('不能将文件夹移动到自身的子目录下')
    }

    const prefix = `${oldClean}/`
    const now = new Date().toISOString()
    const changedDocIds: string[] = []

    this.state.documents = this.state.documents.map((d) => {
      if (d.collectionId !== collectionId) return d
      const norm = d.path.replace(/\\/g, '/')
      if (!norm.startsWith(prefix)) return d
      const suffix = norm.slice(prefix.length)
      const nextPath = `${newClean}/${suffix}`
      changedDocIds.push(d.id)
      return { ...d, path: nextPath, updatedAt: now }
    })

    if (changedDocIds.length > 0) {
      const changedSet = new Set(changedDocIds)
      const nextPathMap = new Map(
        this.state.documents.filter((d) => changedSet.has(d.id)).map((d) => [d.id, d.path])
      )
      this.state.chunks = this.state.chunks.map((c) =>
        changedSet.has(c.docId)
          ? { ...c, docPath: nextPathMap.get(c.docId) ?? c.docPath }
          : c
      )
    }

    const newAncestors = this.collectFolderAncestors(newClean)
    this.state.collections = this.state.collections.map((c) => {
      if (c.id !== collectionId) return c
      const nextFolders = new Set<string>(newAncestors)
      for (const f of c.folders ?? []) {
        const nf = this.normalizeFolderPath(f)
        if (!nf) continue
        if (nf === oldClean) {
          nextFolders.add(newClean)
        } else if (nf.startsWith(prefix)) {
          const remapped = `${newClean}/${nf.slice(prefix.length)}`
          for (const anc of this.collectFolderAncestors(remapped)) {
            nextFolders.add(anc)
          }
        } else {
          nextFolders.add(nf)
        }
      }
      return { ...c, folders: Array.from(nextFolders).sort() }
    })

    for (const id of changedDocIds) {
      this.saveDocumentShard(id)
    }
    this.rebuildGraph()
    this.appendOpLogEntry(
      'folder.rename',
      `重命名/移动目录 ${oldClean} → ${newClean} (含 ${changedDocIds.length} 篇文档)`,
      collectionId
    )
    this.saveManifest()
    return {
      movedDocs: changedDocIds.length,
      collections: this.state.collections
    }
  }

  public deleteFolder(
    collectionId: string,
    folderPath: string
  ): { deletedDocs: number; collections: Collection[] } {
    const clean = this.normalizeFolderPath(folderPath)
    if (!clean) return { deletedDocs: 0, collections: this.state.collections }

    const prefix = `${clean}/`
    const targetDocs = this.state.documents.filter(
      (d) =>
        d.collectionId === collectionId &&
        (d.path.replace(/\\/g, '/') === clean || d.path.replace(/\\/g, '/').startsWith(prefix))
    )

    for (const doc of targetDocs) {
      this.deleteDocument(doc.id)
    }

    this.state.collections = this.state.collections.map((c) => {
      if (c.id !== collectionId) return c
      const nextFolders = (c.folders ?? []).filter(
        (f) => f !== clean && !f.startsWith(prefix)
      )
      return { ...c, folders: nextFolders }
    })
    this.appendOpLogEntry('folder.delete', `删除目录 ${clean} (含 ${targetDocs.length} 篇文档)`, collectionId)
    this.saveManifest()
    return {
      deletedDocs: targetDocs.length,
      collections: this.state.collections
    }
  }

  public setCollectionMcpExposed(collectionId: string, exposed: boolean): Collection[] {
    this.state.collections = this.state.collections.map((c) =>
      c.id === collectionId ? { ...c, mcpExposed: exposed } : c
    )
    this.appendOpLogEntry(
      'collection.update',
      `${exposed ? '开启' : '关闭'}知识集 MCP 暴露`,
      collectionId
    )
    this.saveManifest()
    return this.state.collections
  }

  public createCollection(name: string, description = '', mcpExposed = true): Collection {
    const col: Collection = {
      id: `col-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      name: name.trim(),
      description: description.trim() || '自定义本地知识集',
      color: '#7C8CFF',
      mcpExposed,
      createdAt: new Date().toISOString()
    }
    this.state.collections.push(col)
    this.appendOpLogEntry('collection.create', `创建知识集「${col.name}」`, col.id)
    this.saveManifest()
    return col
  }

  public deleteCollection(collectionId: string): {
    deleted: boolean
    deletedDocs: number
    deletedChunks: number
  } {
    const targetCol = this.state.collections.find((c) => c.id === collectionId)
    if (!targetCol) {
      return { deleted: false, deletedDocs: 0, deletedChunks: 0 }
    }

    const removedDocs = this.state.documents.filter((d) => d.collectionId === collectionId)
    const removedDocIds = new Set(removedDocs.map((d) => d.id))
    const removedChunks = this.state.chunks.filter(
      (c) => c.collectionId === collectionId || removedDocIds.has(c.docId)
    )

    // 将被删除的知识集连同其下文档与切片归档到废纸篓，支持后续还原或彻底清理
    const trashEntry: TrashItem = {
      id: `trash-col-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      kind: 'collection',
      deletedAt: new Date().toISOString(),
      collection: structuredClone(targetCol),
      documents: structuredClone(removedDocs),
      chunks: structuredClone(removedChunks)
    }
    this.state.trash = [trashEntry, ...(this.state.trash ?? [])]

    this.state.collections = this.state.collections.filter((c) => c.id !== collectionId)
    this.state.documents = this.state.documents.filter((d) => d.collectionId !== collectionId)
    this.state.chunks = this.state.chunks.filter(
      (c) => c.collectionId !== collectionId && !removedDocIds.has(c.docId)
    )

    for (const docId of removedDocIds) {
      this.removeDocumentShard(docId)
    }

    this.rebuildGraph()
    this.appendOpLogEntry(
      'collection.delete',
      `删除知识集「${targetCol.name}」(归档 ${removedDocs.length} 篇文档)`,
      collectionId
    )
    this.saveManifest()
    return {
      deleted: true,
      deletedDocs: removedDocs.length,
      deletedChunks: removedChunks.length
    }
  }

  public getDocuments(collectionId?: string): DocumentRecord[] {
    if (!collectionId) return this.state.documents
    return this.state.documents.filter((d) => d.collectionId === collectionId)
  }

  public getDocumentById(docId: string): DocumentRecord | undefined {
    return this.state.documents.find((d) => d.id === docId)
  }

  public getChunks(docId?: string): ChunkRecord[] {
    if (!docId) return this.state.chunks
    return this.state.chunks.filter((c) => c.docId === docId)
  }

  public getChunkWithNeighbors(chunkIdOrPath: string): {
    target?: ChunkRecord
    previous?: ChunkRecord
    next?: ChunkRecord
    document?: DocumentRecord
  } {
    let target = this.state.chunks.find((c) => c.id === chunkIdOrPath)
    if (!target) {
      target = this.state.chunks.find(
        (c) => c.docPath === chunkIdOrPath || c.docTitle === chunkIdOrPath
      )
    }
    if (!target) return {}

    const docChunks = this.state.chunks
      .filter((c) => c.docId === target!.docId)
      .sort((a, b) => a.chunkIndex - b.chunkIndex)
    const idx = docChunks.findIndex((c) => c.id === target!.id)

    return {
      target,
      previous: idx > 0 ? docChunks[idx - 1] : undefined,
      next: idx >= 0 && idx + 1 < docChunks.length ? docChunks[idx + 1] : undefined,
      document: this.state.documents.find((d) => d.id === target!.docId)
    }
  }

  public getConstellation(): ConstellationGraph {
    return this.graph
  }

  // ---------------------------------------------------------------------------
  // 单文档版本管理（分片 versions/<docId>.json，零依赖、按哈希去重、保留标签）
  // ---------------------------------------------------------------------------

  private versionShardPath(docId: string): string {
    return path.join(this.versionsDir, safeShardFilename(docId))
  }

  private loadVersionsChronological(docId: string): DocumentVersionRecord[] {
    const filePath = this.versionShardPath(docId)
    if (!fs.existsSync(filePath)) return []
    try {
      const raw = fs.readFileSync(filePath, 'utf-8')
      const parsed = JSON.parse(raw) as DocumentVersionRecord[]
      if (!Array.isArray(parsed)) return []
      return parsed.sort((a, b) => a.versionNumber - b.versionNumber)
    } catch {
      return []
    }
  }

  private saveVersionsChronological(docId: string, list: DocumentVersionRecord[]): void {
    fs.mkdirSync(this.versionsDir, { recursive: true })
    let next = [...list].sort((a, b) => a.versionNumber - b.versionNumber)
    if (next.length > MAX_DOC_VERSIONS) {
      // 超出上限时优先保留带标签的里程碑版本与最新记录
      while (next.length > MAX_DOC_VERSIONS) {
        const dropIdx = next.findIndex((v, i) => i < next.length - 1 && !v.tag)
        if (dropIdx >= 0) {
          next.splice(dropIdx, 1)
        } else {
          next.shift()
        }
      }
    }
    writeJsonAtomic(this.versionShardPath(docId), next)
  }

  private recordDocumentVersion(
    doc: DocumentRecord,
    previousDoc: DocumentRecord | undefined,
    opts?: {
      source?: DocumentVersionSource
      summary?: string
      tag?: string
      authorOverride?: { id: string; name: string }
      restoredFromVersion?: number
    }
  ): DocumentVersionRecord {
    const history = this.loadVersionsChronological(doc.id)
    const actor = opts?.authorOverride ?? this.actorProvider?.() ?? { id: 'local', name: '本地用户' }

    // 若旧文档此前尚未生成版本分片，先把变更前原文补记为 v1，避免首次编辑丢失基线
    if (history.length === 0 && previousDoc) {
      const prevLines = previousDoc.content ? previousDoc.content.split(/\r?\n/).length : 0
      history.push({
        id: `ver-${previousDoc.id}-1`,
        docId: previousDoc.id,
        versionNumber: 1,
        title: previousDoc.title,
        path: previousDoc.path,
        collectionId: previousDoc.collectionId,
        content: previousDoc.content,
        contentHash: sha256Text(previousDoc.content),
        sizeBytes: previousDoc.sizeBytes,
        createdAt: previousDoc.updatedAt,
        authorId: 'local',
        authorName: '历史基线',
        source: 'initial',
        summary: '初始基线版本',
        addedLines: prevLines,
        removedLines: 0
      })
    }

    const nextHash = sha256Text(doc.content)
    const latest = history[history.length - 1]
    const sameMetaAndContent =
      latest &&
      latest.contentHash === nextHash &&
      latest.title === doc.title &&
      latest.path === doc.path &&
      latest.collectionId === doc.collectionId

    if (sameMetaAndContent) {
      if (opts?.tag !== undefined || opts?.summary) {
        if (opts.tag !== undefined) latest.tag = opts.tag.trim() || undefined
        if (opts.summary) latest.summary = opts.summary
        this.saveVersionsChronological(doc.id, history)
      }
      return latest
    }

    const prevContent = latest?.content ?? ''
    const diffStats = latest
      ? summarizeDiffStats(computeLineDiff(prevContent, doc.content))
      : { added: doc.content ? doc.content.split(/\r?\n/).length : 0, removed: 0 }

    const nextNumber = latest ? latest.versionNumber + 1 : 1
    const record: DocumentVersionRecord = {
      id: `ver-${Date.now().toString(36)}-${nextNumber}-${Math.random().toString(36).slice(2, 5)}`,
      docId: doc.id,
      versionNumber: nextNumber,
      title: doc.title,
      path: doc.path,
      collectionId: doc.collectionId,
      content: doc.content,
      contentHash: nextHash,
      sizeBytes: doc.sizeBytes,
      createdAt: doc.updatedAt,
      authorId: actor.id,
      authorName: actor.name,
      source: opts?.source ?? (latest ? 'direct_edit' : 'initial'),
      summary: opts?.summary?.trim() || (latest ? '内容更新' : '初始创建'),
      tag: opts?.tag?.trim() || undefined,
      addedLines: diffStats.added,
      removedLines: diffStats.removed,
      restoredFromVersion: opts?.restoredFromVersion
    }

    history.push(record)
    this.saveVersionsChronological(doc.id, history)
    return record
  }

  public getDocumentVersions(docId: string): DocumentVersionRecord[] {
    const history = this.loadVersionsChronological(docId)
    if (history.length > 0) {
      return [...history].reverse()
    }
    const doc = this.state.documents.find((d) => d.id === docId)
    if (!doc) return []
    const lineCount = doc.content ? doc.content.split(/\r?\n/).length : 0
    return [
      {
        id: `ver-${doc.id}-1`,
        docId: doc.id,
        versionNumber: 1,
        title: doc.title,
        path: doc.path,
        collectionId: doc.collectionId,
        content: doc.content,
        contentHash: sha256Text(doc.content),
        sizeBytes: doc.sizeBytes,
        createdAt: doc.updatedAt,
        authorId: 'local',
        authorName: '初始基线',
        source: 'initial',
        summary: '初始版本',
        addedLines: lineCount,
        removedLines: 0
      }
    ]
  }

  public getDocumentVersion(docId: string, versionId: string): DocumentVersionRecord | undefined {
    return this.getDocumentVersions(docId).find((v) => v.id === versionId)
  }

  public tagDocumentVersion(
    docId: string,
    versionId: string,
    tag: string
  ): DocumentVersionRecord | null {
    const history = this.loadVersionsChronological(docId)
    if (history.length === 0) {
      const doc = this.state.documents.find((d) => d.id === docId)
      if (!doc) return null
      const seeded = this.recordDocumentVersion(doc, undefined, { source: 'initial', summary: '初始版本' })
      if (seeded.id === versionId || versionId === `ver-${doc.id}-1`) {
        seeded.tag = tag.trim() || undefined
        this.saveVersionsChronological(docId, [seeded])
        return seeded
      }
      return null
    }
    const target = history.find((v) => v.id === versionId)
    if (!target) return null
    target.tag = tag.trim() || undefined
    this.saveVersionsChronological(docId, history)
    return structuredClone(target)
  }

  public async restoreDocumentVersion(
    docId: string,
    versionId: string,
    embedBatch?: (texts: string[]) => Promise<{ vectors: number[][]; modelId: string } | null>
  ): Promise<{
    document: DocumentRecord
    chunks: ChunkRecord[]
    version: DocumentVersionRecord
  } | null> {
    const target = this.getDocumentVersion(docId, versionId)
    const current = this.state.documents.find((d) => d.id === docId)
    if (!target || !current) return null

    const now = new Date().toISOString()
    const { entities, tags } = extractEntitiesAndTags(target.content)
    const profile = this.getRagProfile()
    const restoredDoc: DocumentRecord = {
      ...current,
      title: target.title,
      content: target.content,
      sizeBytes: Buffer.byteLength(target.content, 'utf-8'),
      tags,
      entities,
      updatedAt: now,
      indexedAt: now
    }
    const chunks = chunkDocument(restoredDoc, {
      targetTokens: profile.targetTokens,
      overlapLines: profile.overlapLines
    })
    if (embedBatch && chunks.length > 0) {
      const texts = chunks.map((c) => `${c.docTitle} ${c.headingPath.join(' ')}\n${c.content}`)
      const embRes = await embedBatch(texts).catch(() => null)
      if (embRes && embRes.vectors.length === chunks.length) {
        chunks.forEach((c, idx) => {
          c.vector = embRes.vectors[idx]
        })
      }
    }

    this.state.documents = this.state.documents.map((d) => (d.id === docId ? restoredDoc : d))
    this.state.chunks = [...this.state.chunks.filter((c) => c.docId !== docId), ...chunks]
    const newVersion = this.recordDocumentVersion(restoredDoc, current, {
      source: 'rollback',
      summary: `回滚至 v${target.versionNumber}${target.tag ? ` (${target.tag})` : ''}`,
      restoredFromVersion: target.versionNumber
    })

    this.rebuildGraph()
    this.appendOpLogEntry(
      'document.restore_version',
      `回滚文档 ${restoredDoc.title} 至 v${target.versionNumber} (生成 v${newVersion.versionNumber})`,
      docId
    )
    this.saveDocumentShard(docId)
    this.saveManifest()
    return { document: restoredDoc, chunks, version: newVersion }
  }

  // ---------------------------------------------------------------------------
  // 工作区本地资源（粘贴/上传图片保存在 <workspaceDir>/assets/）
  // ---------------------------------------------------------------------------

  public saveAsset(
    fileName: string,
    dataBase64OrDataUrl: string,
    mimeTypeHint?: string
  ): SavedAssetInfo {
    let mimeType = mimeTypeHint || ''
    let rawBase64 = dataBase64OrDataUrl.trim()
    const dataUrlMatch = rawBase64.match(/^data:([^;]+);base64,(.+)$/s)
    if (dataUrlMatch) {
      mimeType = dataUrlMatch[1].toLowerCase()
      rawBase64 = dataUrlMatch[2]
    }
    const buf = Buffer.from(rawBase64, 'base64')
    if (buf.length === 0) {
      throw new Error('图片内容为空')
    }
    if (buf.length > 10 * 1024 * 1024) {
      throw new Error('单张图片不能超过 10 MB')
    }

    const inputExt = path.extname(fileName).toLowerCase()
    const ext =
      (inputExt && MIME_BY_EXT[inputExt] ? inputExt : undefined) ||
      EXT_BY_MIME[mimeType] ||
      '.png'
    const resolvedMime = MIME_BY_EXT[ext] || mimeType || 'image/png'
    const assetId = `img_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`
    const finalName = `${assetId}${ext}`

    fs.mkdirSync(this.assetsDir, { recursive: true })
    fs.writeFileSync(path.join(this.assetsDir, finalName), buf)

    return {
      assetId,
      fileName: finalName,
      relativePath: `assets/${finalName}`,
      mimeType: resolvedMime,
      sizeBytes: buf.length
    }
  }

  public readAsset(
    relativePath: string
  ): { dataUrl: string; mimeType: string; sizeBytes: number } | null {
    const clean = relativePath.replace(/\\/g, '/').replace(/^\/+/, '').replace(/^assets\//, '')
    if (!clean || clean.includes('/') || clean.includes('..')) {
      return null
    }
    const resolvedRoot = path.resolve(this.assetsDir)
    const targetPath = path.resolve(this.assetsDir, clean)
    if (!targetPath.startsWith(resolvedRoot + path.sep)) {
      return null
    }
    if (!fs.existsSync(targetPath)) return null
    const buf = fs.readFileSync(targetPath)
    const ext = path.extname(targetPath).toLowerCase()
    const mimeType = MIME_BY_EXT[ext] || 'application/octet-stream'
    return {
      dataUrl: `data:${mimeType};base64,${buf.toString('base64')}`,
      mimeType,
      sizeBytes: buf.length
    }
  }

  public upsertDocument(input: UpsertDocumentInput): {
    document: DocumentRecord
    chunks: ChunkRecord[]
  } {
    const now = new Date().toISOString()
    const normalizedPath = input.path.replace(/\\/g, '/')
    const existing =
      (input.id && this.state.documents.find((d) => d.id === input.id)) ||
      this.state.documents.find(
        (d) => d.path === normalizedPath && d.collectionId === input.collectionId
      )

    const id =
      existing?.id ??
      input.id ??
      `doc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
    const { entities, tags } = extractEntitiesAndTags(input.content)

    const doc: DocumentRecord = {
      id,
      collectionId: input.collectionId,
      title: input.title,
      path: normalizedPath,
      format: input.format ?? detectFormatFromPath(normalizedPath),
      content: input.content,
      sizeBytes: Buffer.byteLength(input.content, 'utf-8'),
      tags,
      entities,
      updatedAt: now,
      indexedAt: now
    }

    const profile = this.getRagProfile()
    const newChunks = chunkDocument(doc, {
      targetTokens: profile.targetTokens,
      overlapLines: profile.overlapLines
    })
    this.state.documents = [...this.state.documents.filter((d) => d.id !== id), doc]
    this.state.chunks = [...this.state.chunks.filter((c) => c.docId !== id), ...newChunks]

    this.recordDocumentVersion(doc, existing, {
      source: input.versionSource ?? (existing ? 'direct_edit' : 'initial'),
      summary: input.versionSummary,
      tag: input.versionTag,
      authorOverride: input.authorOverride
    })
    this.rebuildGraph()
    this.appendOpLogEntry(
      'document.upsert',
      `${existing ? '更新' : '新增'}文档 ${doc.title} (${newChunks.length} chunks)`,
      id
    )
    this.saveDocumentShard(id)
    this.saveManifest()
    return { document: doc, chunks: newChunks }
  }

  /**
   * 批量写入/更新文档并使用当前活跃模型（如 bge-m3）实时生成切片向量。
   */
  public async batchUpsertDocumentsAsync(
    inputs: UpsertDocumentInput[],
    embedBatch?: (texts: string[]) => Promise<{ vectors: number[][]; modelId: string } | null>
  ): Promise<{
    documents: DocumentRecord[]
    totalChunks: number
    embeddingModel: string
    warnings: string[]
  }> {
    const profile = this.getRagProfile()
    const now = new Date().toISOString()
    const warnings: string[] = []
    const stagedDocs: DocumentRecord[] = []
    const stagedInputs: Array<{
      doc: DocumentRecord
      previous?: DocumentRecord
      input: UpsertDocumentInput
    }> = []
    const stagedChunks: ChunkRecord[] = []
    const replaceDocIds = new Set<string>()

    for (const input of inputs) {
      const normalizedPath = input.path.replace(/\\/g, '/')
      const existing =
        (input.id && this.state.documents.find((d) => d.id === input.id)) ||
        this.state.documents.find(
          (d) => d.path === normalizedPath && d.collectionId === input.collectionId
        )
      const id =
        existing?.id ??
        input.id ??
        `doc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
      replaceDocIds.add(id)

      const { entities, tags } = extractEntitiesAndTags(input.content)
      const doc: DocumentRecord = {
        id,
        collectionId: input.collectionId,
        title: input.title,
        path: normalizedPath,
        format: input.format ?? detectFormatFromPath(normalizedPath),
        content: input.content,
        sizeBytes: Buffer.byteLength(input.content, 'utf-8'),
        tags,
        entities,
        updatedAt: now,
        indexedAt: now
      }
      const chunks = chunkDocument(doc, {
        targetTokens: profile.targetTokens,
        overlapLines: profile.overlapLines
      })
      if (entities.length === 0) {
        warnings.push(`${doc.path}: 未提取到核心实体，建议补充标题或 [[双链]]`)
      }
      if (chunks.some((c) => c.tokenCount > profile.targetTokens * 1.8)) {
        warnings.push(`${doc.path}: 存在超长切片 (>${Math.round(profile.targetTokens * 1.8)}t)`)
      }
      stagedDocs.push(doc)
      stagedInputs.push({ doc, previous: existing, input })
      stagedChunks.push(...chunks)
    }

    let embeddingModel = 'local-cross-lingual-fallback'
    if (embedBatch && stagedChunks.length > 0) {
      const texts = stagedChunks.map(
        (c) => `${c.docTitle} ${c.headingPath.join(' ')}\n${c.content}`
      )
      const embRes = await embedBatch(texts).catch(() => null)
      if (embRes && embRes.vectors.length === stagedChunks.length) {
        stagedChunks.forEach((c, idx) => {
          c.vector = embRes.vectors[idx]
        })
        embeddingModel = embRes.modelId
      }
    }

    this.state.documents = [
      ...this.state.documents.filter((d) => !replaceDocIds.has(d.id)),
      ...stagedDocs
    ]
    this.state.chunks = [
      ...this.state.chunks.filter((c) => !replaceDocIds.has(c.docId)),
      ...stagedChunks
    ]

    for (const item of stagedInputs) {
      this.recordDocumentVersion(item.doc, item.previous, {
        source:
          item.input.versionSource ??
          (stagedInputs.length > 1 ? 'import' : item.previous ? 'direct_edit' : 'initial'),
        summary: item.input.versionSummary,
        tag: item.input.versionTag,
        authorOverride: item.input.authorOverride
      })
    }

    this.rebuildGraph()
    const summary =
      stagedDocs.length === 1
        ? `写入文档 ${stagedDocs[0].title} (${stagedChunks.length} chunks)`
        : `批量写入 ${stagedDocs.length} 篇文档 (${stagedChunks.length} chunks)`
    this.appendOpLogEntry(
      'document.upsert',
      summary,
      stagedDocs.length === 1 ? stagedDocs[0].id : undefined
    )
    for (const doc of stagedDocs) {
      this.saveDocumentShard(doc.id)
    }
    this.saveManifest()

    return {
      documents: stagedDocs,
      totalChunks: stagedChunks.length,
      embeddingModel,
      warnings
    }
  }

  public deleteDocument(docId: string): boolean {
    const targetDoc = this.state.documents.find((d) => d.id === docId)
    if (!targetDoc) return false

    const removedChunks = this.state.chunks.filter((c) => c.docId === docId)
    const originCol = this.state.collections.find((c) => c.id === targetDoc.collectionId)
    const trashEntry: TrashItem = {
      id: `trash-doc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      kind: 'document',
      deletedAt: new Date().toISOString(),
      document: structuredClone(targetDoc),
      chunks: structuredClone(removedChunks),
      originCollectionName: originCol?.name ?? '未分类知识集',
      originCollectionColor: originCol?.color
    }
    this.state.trash = [trashEntry, ...(this.state.trash ?? [])]

    this.state.documents = this.state.documents.filter((d) => d.id !== docId)
    this.state.chunks = this.state.chunks.filter((c) => c.docId !== docId)
    this.removeDocumentShard(docId)
    this.rebuildGraph()
    this.appendOpLogEntry('document.delete', `删除文档 ${targetDoc.title} (已移入废纸篓)`, docId)
    this.saveManifest()
    return true
  }

  public getTrash(): TrashItem[] {
    return this.state.trash ?? []
  }

  public restoreTrashItem(trashId: string): {
    restored: boolean
    kind?: 'collection' | 'document'
    restoredDocs: number
  } {
    const list = this.state.trash ?? []
    const item = list.find((t) => t.id === trashId)
    if (!item) {
      return { restored: false, restoredDocs: 0 }
    }

    let restoredDocs = 0
    const touchedDocIds: string[] = []

    if (item.kind === 'collection') {
      const colExists = this.state.collections.some((c) => c.id === item.collection.id)
      if (!colExists) {
        this.state.collections.push(structuredClone(item.collection))
      }

      const existingDocIds = new Set(this.state.documents.map((d) => d.id))
      const existingChunkIds = new Set(this.state.chunks.map((c) => c.id))
      for (const doc of item.documents) {
        if (!existingDocIds.has(doc.id)) {
          this.state.documents.push(structuredClone(doc))
          existingDocIds.add(doc.id)
          touchedDocIds.push(doc.id)
          restoredDocs++
        }
      }
      for (const chunk of item.chunks) {
        if (!existingChunkIds.has(chunk.id)) {
          this.state.chunks.push(structuredClone(chunk))
          existingChunkIds.add(chunk.id)
        }
      }
    } else {
      let targetColId = item.document.collectionId
      const hasParentCol = this.state.collections.some((c) => c.id === targetColId)
      if (!hasParentCol) {
        const sameNameCol = this.state.collections.find(
          (c) => c.name.toLowerCase() === item.originCollectionName.toLowerCase()
        )
        if (sameNameCol) {
          targetColId = sameNameCol.id
        } else {
          this.state.collections.push({
            id: targetColId,
            name: item.originCollectionName || '已恢复的知识集',
            description: '从废纸篓恢复文档时自动重建所属知识集',
            color: item.originCollectionColor ?? '#7C8CFF',
            mcpExposed: true,
            createdAt: new Date().toISOString()
          })
        }
      }

      const restoredDoc: DocumentRecord = {
        ...structuredClone(item.document),
        collectionId: targetColId,
        updatedAt: new Date().toISOString()
      }
      // 避免与已有同 ID 文档冲突
      this.state.documents = this.state.documents.filter((d) => d.id !== restoredDoc.id)
      this.state.chunks = this.state.chunks.filter((c) => c.docId !== restoredDoc.id)
      this.state.documents.push(restoredDoc)
      this.state.chunks.push(
        ...item.chunks.map((c) => ({ ...structuredClone(c), collectionId: targetColId }))
      )
      touchedDocIds.push(restoredDoc.id)
      restoredDocs = 1
    }

    this.state.trash = list.filter((t) => t.id !== trashId)
    this.rebuildGraph()
    this.appendOpLogEntry(
      'trash.restore',
      `从废纸篓还原 ${item.kind === 'collection' ? '知识集' : '文档'} (${restoredDocs} 篇文档)`,
      trashId
    )
    for (const id of touchedDocIds) {
      this.saveDocumentShard(id)
    }
    this.saveManifest()
    return { restored: true, kind: item.kind, restoredDocs }
  }

  public purgeTrashItem(trashId: string): boolean {
    const list = this.state.trash ?? []
    const next = list.filter((t) => t.id !== trashId)
    if (next.length === list.length) return false
    this.state.trash = next
    this.saveManifest()
    return true
  }

  public emptyTrash(): number {
    const count = (this.state.trash ?? []).length
    if (count === 0) return 0
    this.state.trash = []
    this.saveManifest()
    return count
  }

  public importLocalFiles(
    collectionId: string,
    files: Array<{ path: string; baseDir?: string }>,
    targetFolder?: string
  ): { importedCount: number; chunkCount: number } {
    let importedCount = 0
    let chunkCount = 0
    const supportedExts = new Set(['.md', '.mdx', '.txt', '.json', '.ts', '.tsx', '.js', '.py', '.go'])
    const cleanPrefix = targetFolder ? this.normalizeFolderPath(targetFolder) : ''

    for (const item of files) {
      const ext = path.extname(item.path).toLowerCase()
      if (!supportedExts.has(ext)) continue
      try {
        const stat = fs.statSync(item.path)
        if (!stat.isFile() || stat.size > 2 * 1024 * 1024) continue
        const content = fs.readFileSync(item.path, 'utf-8')
        const rawRel = item.baseDir
          ? path.relative(item.baseDir, item.path).replace(/\\/g, '/')
          : path.basename(item.path)
        const relPath = cleanPrefix ? `${cleanPrefix}/${rawRel}` : rawRel
        const { chunks } = this.upsertDocument({
          collectionId,
          title: path.basename(item.path),
          path: relPath,
          content
        })
        importedCount++
        chunkCount += chunks.length
      } catch {
        // 跳过不可读文件
      }
    }
    return { importedCount, chunkCount }
  }

  public getMcpConfig(): McpServerConfig {
    if (this.globalConfigHooks) {
      return this.globalConfigHooks.getMcpConfig()
    }
    return this.state.mcpConfig
  }

  public updateMcpConfig(partial: Partial<McpServerConfig>): McpServerConfig {
    const next = { ...this.getMcpConfig(), ...partial }
    this.state.mcpConfig = next
    if (this.globalConfigHooks) {
      this.globalConfigHooks.saveMcpConfig(next)
    } else {
      this.saveManifest()
    }
    return next
  }

  public toggleMcpTool(toolName: McpToolName, enabled: boolean): McpServerConfig {
    const current = this.getMcpConfig()
    const next: McpServerConfig = {
      ...current,
      tools: current.tools.map((t) => (t.name === toolName ? { ...t, enabled } : t))
    }
    this.state.mcpConfig = next
    if (this.globalConfigHooks) {
      this.globalConfigHooks.saveMcpConfig(next)
    } else {
      this.saveManifest()
    }
    return next
  }

  public getMcpLogs(): McpCallLog[] {
    if (this.globalConfigHooks) {
      return this.globalConfigHooks.getMcpLogs()
    }
    return this.state.mcpLogs
  }

  public appendMcpLog(log: McpCallLog): void {
    const next = [log, ...this.getMcpLogs()].slice(0, 120)
    this.state.mcpLogs = next
    if (this.globalConfigHooks) {
      this.globalConfigHooks.saveMcpLogs(next)
    } else {
      this.saveManifest()
    }
  }

  public clearMcpLogs(): void {
    this.state.mcpLogs = []
    if (this.globalConfigHooks) {
      this.globalConfigHooks.saveMcpLogs([])
    } else {
      this.saveManifest()
    }
  }

  /**
   * 清空全部本地文档、切片与调用日志（保留自定义设置与本地已下载模型）。
   */
  public clearAllKnowledgeData(): void {
    this.state.documents = []
    this.state.chunks = []
    this.clearMcpLogs()
    this.rebuildGraph()
    this.appendOpLogEntry('kb.clear', '清空当前工作区全部文档与索引')
    this.saveAllShards()
  }

  public getRagProfile(): RagProfile {
    return this.state.ragProfile ?? structuredClone(DEFAULT_RAG_PROFILE)
  }

  public updateRagProfile(partial: Partial<RagProfile>): RagProfile {
    this.state.ragProfile = {
      ...this.getRagProfile(),
      ...partial,
      updatedAt: new Date().toISOString()
    }
    this.appendOpLogEntry('rag.profile_update', partial.note || '更新 RAG 检索与切片配置')
    this.saveManifest()
    return this.state.ragProfile
  }

  /**
   * 按当前 RagProfile 的切片参数重新切分全部文档，并按当前向量模型重建向量。
   */
  public async rechunkAndReindexAll(
    embedBatch?: (texts: string[]) => Promise<{ vectors: number[][]; modelId: string } | null>
  ): Promise<{ docCount: number; chunkCount: number; usedModel: string }> {
    const profile = this.getRagProfile()
    const nextChunks: ChunkRecord[] = []
    for (const doc of this.state.documents) {
      nextChunks.push(
        ...chunkDocument(doc, {
          targetTokens: profile.targetTokens,
          overlapLines: profile.overlapLines
        })
      )
    }
    this.state.chunks = nextChunks
    this.rebuildGraph()
    return this.reindexAllVectors(embedBatch)
  }

  /**
   * 诊断知识库切片健康度、向量维度一致性与实体覆盖率。
   */
  public diagnoseHealth(expectedVectorDim?: number) {
    const profile = this.getRagProfile()
    const chunks = this.state.chunks
    const docs = this.state.documents
    const totalTokens = chunks.reduce((s, c) => s + c.tokenCount, 0)
    const avgTokens = chunks.length > 0 ? Math.round(totalTokens / chunks.length) : 0
    const undersized = chunks.filter((c) => c.tokenCount < 35).map((c) => c.id)
    const oversized = chunks
      .filter((c) => c.tokenCount > Math.round(profile.targetTokens * 1.7))
      .map((c) => c.id)
    const dims = Array.from(new Set(chunks.map((c) => c.vector.length)))
    const mismatchedCount =
      expectedVectorDim != null
        ? chunks.filter((c) => c.vector.length !== expectedVectorDim).length
        : 0
    const orphanDocs = docs.filter((d) => d.entities.length === 0).map((d) => d.path)

    return {
      totalDocuments: docs.length,
      totalChunks: chunks.length,
      avgTokensPerChunk: avgTokens,
      undersizedCount: undersized.length,
      oversizedCount: oversized.length,
      vectorDimensions: dims,
      dimensionAligned: dims.length <= 1 && mismatchedCount === 0,
      mismatchedVectorCount: mismatchedCount,
      orphanDocumentPaths: orphanDocs,
      constellationNodes: this.graph.nodes.length,
      constellationEdges: this.graph.edges.length,
      activeProfile: profile
    }
  }

  /**
   * 使用当前活跃的本地 GGUF Embedding 模型（或回退向量）全量重建切片向量索引。
   */
  public async reindexAllVectors(
    embedBatch?: (texts: string[]) => Promise<{ vectors: number[][]; modelId: string } | null>
  ): Promise<{ docCount: number; chunkCount: number; usedModel: string }> {
    const chunks = this.state.chunks
    if (chunks.length === 0) {
      return { docCount: this.state.documents.length, chunkCount: 0, usedModel: 'none' }
    }

    const inputs = chunks.map(
      (c) => `${c.docTitle} ${c.headingPath.join(' ')}\n${c.content}`
    )

    if (embedBatch) {
      const res = await embedBatch(inputs).catch(() => null)
      if (res && res.vectors.length === chunks.length) {
        this.state.chunks = chunks.map((c, idx) => ({
          ...c,
          vector: res.vectors[idx]
        }))
        this.saveAllShards()
        return {
          docCount: this.state.documents.length,
          chunkCount: chunks.length,
          usedModel: res.modelId
        }
      }
    }

    // 回退至内置零依赖本地向量重建
    const { embedLocalText } = await import('./embeddings')
    this.state.chunks = chunks.map((c, idx) => ({
      ...c,
      vector: embedLocalText(inputs[idx])
    }))
    this.saveAllShards()
    return {
      docCount: this.state.documents.length,
      chunkCount: chunks.length,
      usedModel: 'local-cross-lingual-fallback'
    }
  }
}
