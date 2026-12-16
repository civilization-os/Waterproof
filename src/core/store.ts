import fs from 'node:fs'
import path from 'node:path'
import {
  ChunkRecord,
  Collection,
  ConstellationGraph,
  DocumentFormat,
  DocumentRecord,
  McpCallLog,
  McpServerConfig,
  McpToolName,
  RagProfile,
  TrashItem
} from './types'
import { chunkDocument, extractEntitiesAndTags } from './chunker'
import { buildConstellationGraph } from './constellation'
import {
  DEFAULT_COLLECTIONS,
  DEFAULT_MCP_CONFIG,
  DEFAULT_RAG_PROFILE,
  SEED_DOCUMENTS
} from './seed'

export interface PersistedState {
  version: number
  collections: Collection[]
  documents: DocumentRecord[]
  chunks: ChunkRecord[]
  mcpConfig: McpServerConfig
  mcpLogs: McpCallLog[]
  ragProfile?: RagProfile
  trash?: TrashItem[]
}

export interface UpsertDocumentInput {
  id?: string
  collectionId: string
  title: string
  path: string
  format?: DocumentFormat
  content: string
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

/**
 * 本地原子化持久化存储：管理知识集、文档、切片索引、知识星图与 MCP 配置/日志。
 * 同时供 Electron 主进程与独立 stdio MCP Server 共享同一份本地索引文件。
 */
export class KnowledgeStore {
  private readonly storeFilePath: string
  private state: PersistedState
  private graph: ConstellationGraph

  constructor(dataDir: string, options: { seedIfEmpty?: boolean } = {}) {
    fs.mkdirSync(dataDir, { recursive: true })
    this.storeFilePath = path.join(dataDir, 'waterproof-index.json')
    const seedIfEmpty = options.seedIfEmpty ?? true

    if (fs.existsSync(this.storeFilePath)) {
      try {
        const raw = fs.readFileSync(this.storeFilePath, 'utf-8')
        const parsed = JSON.parse(raw) as PersistedState
        this.state = {
          version: parsed.version ?? 1,
          collections: parsed.collections ?? structuredClone(DEFAULT_COLLECTIONS),
          documents: parsed.documents ?? [],
          chunks: parsed.chunks ?? [],
          mcpConfig: this.mergeMcpConfig(parsed.mcpConfig),
          mcpLogs: parsed.mcpLogs ?? [],
          ragProfile: { ...DEFAULT_RAG_PROFILE, ...(parsed.ragProfile ?? {}) },
          trash: parsed.trash ?? []
        }
      } catch {
        this.state = this.createEmptyState()
      }
    } else {
      this.state = this.createEmptyState()
      if (seedIfEmpty) {
        this.seedDemoData()
      } else {
        this.save()
      }
    }

    this.graph = buildConstellationGraph(this.state.documents, this.state.chunks)
  }

  private mergeMcpConfig(loaded?: McpServerConfig): McpServerConfig {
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

  private createEmptyState(): PersistedState {
    return {
      version: 1,
      collections: structuredClone(DEFAULT_COLLECTIONS),
      documents: [],
      chunks: [],
      mcpConfig: structuredClone(DEFAULT_MCP_CONFIG),
      mcpLogs: [],
      ragProfile: structuredClone(DEFAULT_RAG_PROFILE),
      trash: []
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

    if (this.state.mcpLogs.length === 0) {
      this.state.mcpLogs = [
        {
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
      ]
    }

    this.rebuildGraph()
    this.save()
  }

  /**
   * 从磁盘重新加载（用于 stdio 进程或跨进程同步最新索引）。
   */
  public reload(): void {
    if (!fs.existsSync(this.storeFilePath)) return
    const raw = fs.readFileSync(this.storeFilePath, 'utf-8')
    const parsed = JSON.parse(raw) as PersistedState
    this.state = {
      version: parsed.version ?? 1,
      collections: parsed.collections ?? [],
      documents: parsed.documents ?? [],
      chunks: parsed.chunks ?? [],
      mcpConfig: this.mergeMcpConfig(parsed.mcpConfig),
      mcpLogs: parsed.mcpLogs ?? [],
      ragProfile: { ...DEFAULT_RAG_PROFILE, ...(parsed.ragProfile ?? {}) },
      trash: parsed.trash ?? []
    }
    this.rebuildGraph()
  }

  public getStoreFilePath(): string {
    return this.storeFilePath
  }

  private rebuildGraph(): void {
    this.graph = buildConstellationGraph(this.state.documents, this.state.chunks)
  }

  private save(): void {
    const tmpPath = `${this.storeFilePath}.tmp`
    fs.writeFileSync(tmpPath, JSON.stringify(this.state, null, 2), 'utf-8')
    fs.renameSync(tmpPath, this.storeFilePath)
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
    this.save()
    return this.state.collections
  }

  public moveDocument(
    docId: string,
    targetFolderPath: string
  ): { document: DocumentRecord; chunks: ChunkRecord[] } | null {
    const doc = this.state.documents.find((d) => d.id === docId)
    if (!doc) return null

    const cleanFolder = this.normalizeFolderPath(targetFolderPath)
    const fileName = path.posix.basename(doc.path.replace(/\\/g, '/'))
    const nextPath = cleanFolder ? `${cleanFolder}/${fileName}` : fileName
    const now = new Date().toISOString()

    const updatedDoc: DocumentRecord = {
      ...doc,
      path: nextPath,
      updatedAt: now
    }

    this.state.documents = this.state.documents.map((d) => (d.id === docId ? updatedDoc : d))
    this.state.chunks = this.state.chunks.map((c) =>
      c.docId === docId ? { ...c, docPath: nextPath } : c
    )

    if (cleanFolder) {
      const ancestors = this.collectFolderAncestors(cleanFolder)
      this.state.collections = this.state.collections.map((c) =>
        c.id === doc.collectionId
          ? {
              ...c,
              folders: Array.from(new Set([...(c.folders ?? []), ...ancestors])).sort()
            }
          : c
      )
    }

    this.rebuildGraph()
    this.save()
    return {
      document: updatedDoc,
      chunks: this.getChunks(docId)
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
    this.save()
    return {
      deletedDocs: targetDocs.length,
      collections: this.state.collections
    }
  }

  public setCollectionMcpExposed(collectionId: string, exposed: boolean): Collection[] {
    this.state.collections = this.state.collections.map((c) =>
      c.id === collectionId ? { ...c, mcpExposed: exposed } : c
    )
    this.save()
    return this.state.collections
  }

  public createCollection(name: string, description = '', mcpExposed = true): Collection {
    const col: Collection = {
      id: `col-${Date.now().toString(36)}`,
      name: name.trim(),
      description: description.trim() || '自定义本地知识集',
      color: '#7C8CFF',
      mcpExposed,
      createdAt: new Date().toISOString()
    }
    this.state.collections.push(col)
    this.save()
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

    this.rebuildGraph()
    this.save()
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

    const id = existing?.id ?? input.id ?? `doc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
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
    this.state.documents = [
      ...this.state.documents.filter((d) => d.id !== id),
      doc
    ]
    this.state.chunks = [
      ...this.state.chunks.filter((c) => c.docId !== id),
      ...newChunks
    ]

    this.rebuildGraph()
    this.save()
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

    this.rebuildGraph()
    this.save()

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
    this.rebuildGraph()
    this.save()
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
      restoredDocs = 1
    }

    this.state.trash = list.filter((t) => t.id !== trashId)
    this.rebuildGraph()
    this.save()
    return { restored: true, kind: item.kind, restoredDocs }
  }

  public purgeTrashItem(trashId: string): boolean {
    const list = this.state.trash ?? []
    const next = list.filter((t) => t.id !== trashId)
    if (next.length === list.length) return false
    this.state.trash = next
    this.save()
    return true
  }

  public emptyTrash(): number {
    const count = (this.state.trash ?? []).length
    if (count === 0) return 0
    this.state.trash = []
    this.save()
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
    return this.state.mcpConfig
  }

  public updateMcpConfig(partial: Partial<McpServerConfig>): McpServerConfig {
    this.state.mcpConfig = { ...this.state.mcpConfig, ...partial }
    this.save()
    return this.state.mcpConfig
  }

  public toggleMcpTool(toolName: McpToolName, enabled: boolean): McpServerConfig {
    this.state.mcpConfig.tools = this.state.mcpConfig.tools.map((t) =>
      t.name === toolName ? { ...t, enabled } : t
    )
    this.save()
    return this.state.mcpConfig
  }

  public getMcpLogs(): McpCallLog[] {
    return this.state.mcpLogs
  }

  public appendMcpLog(log: McpCallLog): void {
    this.state.mcpLogs = [log, ...this.state.mcpLogs].slice(0, 120)
    this.save()
  }

  public clearMcpLogs(): void {
    this.state.mcpLogs = []
    this.save()
  }

  /**
   * 清空全部本地文档、切片与调用日志（保留自定义设置与本地已下载模型）。
   */
  public clearAllKnowledgeData(): void {
    this.state.documents = []
    this.state.chunks = []
    this.state.mcpLogs = []
    this.rebuildGraph()
    this.save()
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
    this.save()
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
        this.save()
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
    this.save()
    return {
      docCount: this.state.documents.length,
      chunkCount: chunks.length,
      usedModel: 'local-cross-lingual-fallback'
    }
  }
}
