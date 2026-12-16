export type DocumentFormat = 'markdown' | 'text' | 'json' | 'code'

export interface Collection {
  id: string
  name: string
  description: string
  color: string
  mcpExposed: boolean
  folders?: string[]
  createdAt: string
}

export interface DocumentRecord {
  id: string
  collectionId: string
  title: string
  path: string
  format: DocumentFormat
  content: string
  sizeBytes: number
  tags: string[]
  entities: string[]
  updatedAt: string
  indexedAt: string
}

export interface ChunkRecord {
  id: string
  docId: string
  collectionId: string
  docTitle: string
  docPath: string
  chunkIndex: number
  headingPath: string[]
  content: string
  tokenCount: number
  startLine: number
  endLine: number
  entities: string[]
  vector: number[]
}

export interface ConstellationNode {
  id: string
  label: string
  kind: 'entity' | 'document'
  cluster: string
  aliases: string[]
  docIds: string[]
  weight: number
  description?: string
}

export interface ConstellationEdge {
  id: string
  source: string
  target: string
  relation: 'mentions' | 'related' | 'alias_of' | 'links_to'
  weight: number
}

export interface ConstellationGraph {
  nodes: ConstellationNode[]
  edges: ConstellationEdge[]
}

export interface DisambiguationCandidate {
  entityId: string
  label: string
  aliases: string[]
  confidence: number
  reason: string
  excluded: boolean
}

export interface DisambiguationReport {
  originalQuery: string
  ambiguousTerms: string[]
  selectedEntityId: string | null
  candidates: DisambiguationCandidate[]
  rewrittenQueries: string[]
  excludedTerms: string[]
}

export interface RagResultItem {
  chunk: ChunkRecord
  bm25Score: number
  vectorScore: number
  graphScore: number
  rrfScore: number
  rerankScore: number
  vectorRank: number
  finalRank: number
  rankDelta: number
  matchedTerms: string[]
  rerankReasons: string[]
}

export interface RagSearchOptions {
  query: string
  collectionIds?: string[]
  focusNodeId?: string | null
  selectedEntityId?: string | null
  topK?: number
  tokenBudget?: number
  minScore?: number
  maxChunksPerDoc?: number
  enableDisambiguation?: boolean
  enableGraphExpansion?: boolean
  enableRerank?: boolean
  mcpExposedOnly?: boolean
  profile?: Partial<RagProfile>
}

export interface RagSearchResponse {
  query: string
  disambiguation: DisambiguationReport
  stats: {
    bm25Hits: number
    vectorHits: number
    graphHits: number
    fusedCandidates: number
    finalCount: number
    filteredLowScore?: number
    filteredDocCap?: number
    assembledTokens: number
    tokenBudget: number
    latencyMs: number
    rerankModel: string
  }
  results: RagResultItem[]
}

export interface RagProfile {
  targetTokens: number
  overlapLines: number
  bm25Weight: number
  vectorWeight: number
  graphWeight: number
  rrfK: number
  rerankWeight: number
  enableDisambiguation: boolean
  enableGraphExpansion: boolean
  enableRerank: boolean
  updatedAt: string
  note?: string
}

export interface RecallEvalCase {
  query: string
  expectedDocPaths: string[]
  expectedKeywords?: string[]
  focusEntity?: string
}

export interface RecallCaseReport {
  query: string
  expectedDocPaths: string[]
  hitAtK: boolean
  firstHitRank: number | null
  reciprocalRank: number
  ndcgAtK: number
  keywordHitRate: number
  latencyMs: number
  topMatchedPaths: string[]
  disambiguatedEntity: string | null
  diagnosis:
    | 'ok'
    | 'missed_all'
    | 'demoted_below_k'
    | 'keyword_missed'
}

export interface RecallEvalSummary {
  topK: number
  totalCases: number
  recallAtK: number
  mrr: number
  ndcgAtK: number
  avgKeywordHitRate: number
  avgLatencyMs: number
  compositeScore: number
  profileUsed: RagProfile
  rerankModel: string
  cases: RecallCaseReport[]
}

export type McpToolName =
  | 'search_knowledge'
  | 'read_document_chunk'
  | 'list_collections'
  | 'explore_constellation'
  | 'upsert_memory_note'
  | 'batch_import_documents'
  | 'manage_collection'
  | 'delete_document'
  | 'diagnose_kb_health'
  | 'evaluate_rag_recall'
  | 'get_rag_profile'
  | 'optimize_rag_profile'
  | 'reindex_knowledge_base'

export interface McpToolConfig {
  name: McpToolName
  title: string
  description: string
  permission: 'read' | 'write'
  enabled: boolean
}

export type ThemePreference = 'dark' | 'light' | 'system'

export type ProxyMode = 'system' | 'custom' | 'direct'

export type CloseBehavior = 'tray' | 'quit'

export type ModelTierId = 'auto' | 'fallback' | 'eco' | 'balanced' | 'pro'
export type ResolvedModelTierId = 'fallback' | 'eco' | 'balanced' | 'pro'
export type ModelRole = 'embedding' | 'rerank' | 'llm'
export type ModelMirror = 'hf-mirror' | 'huggingface'

export interface GpuInfo {
  name: string
  vramMB: number
  vendor: 'nvidia' | 'amd' | 'intel' | 'apple' | 'unknown'
}

export interface SystemHardwareProfile {
  platform: string
  arch: string
  cpuModel: string
  cpuCores: number
  totalRamGB: number
  freeRamGB: number
  gpus: GpuInfo[]
  maxVramMB: number
  recommendedTier: ResolvedModelTierId
  reason: string
  detectedBackend: 'vulkan' | 'cuda' | 'metal' | 'cpu'
}

export interface ModelSpec {
  id: string
  name: string
  role: ModelRole
  repo: string
  filename: string
  quantization: string
  approxSizeMB: number
  description: string
}

export interface ModelTierPreset {
  id: ResolvedModelTierId
  name: string
  badge: string
  summary: string
  minRamGB: number
  minVramMB: number
  embeddingModelId: string | null
  rerankModelId: string | null
  llmModelId: string | null
}

export interface LocalModelStatus {
  spec: ModelSpec
  installed: boolean
  filePath: string
  actualSizeBytes: number
  downloading: boolean
  progressPercent: number
  downloadedBytes: number
  totalBytes: number
  speedMBps: number
  loadedInEngine: boolean
  error?: string
}

export interface LlamaCacheStats {
  embeddingHits: number
  embeddingMisses: number
  embeddingEntries: number
  rerankHits: number
  rerankMisses: number
  rerankEntries: number
}

export interface LlamaEngineStatus {
  ready: boolean
  backend: 'vulkan' | 'cuda' | 'metal' | 'cpu' | 'fallback'
  gpuDevices: string[]
  activeTier: ResolvedModelTierId
  loadedModels: {
    embedding: string | null
    rerank: string | null
    llm: string | null
  }
  vramTotalMB: number
  vramUsedMB: number
  cacheStats?: LlamaCacheStats
  lastError?: string
}

export interface McpServerConfig {
  enabled: boolean
  port: number
  host: string
  theme?: ThemePreference
  modelTier?: ModelTierId
  modelMirror?: ModelMirror
  proxyMode?: ProxyMode
  customProxyUrl?: string
  closeBehavior?: CloseBehavior
  enableLocalLlmDisambiguation?: boolean
  customModelPaths?: Partial<Record<ModelRole, string>>
  tools: McpToolConfig[]
  externalEmbeddingUrl?: string
  externalEmbeddingModel?: string
  externalRerankUrl?: string
  externalRerankModel?: string
}

export interface McpCallLog {
  id: string
  timestamp: string
  clientName: string
  transport: 'http' | 'stdio'
  method: string
  toolName?: string
  paramsSummary: string
  requestPayload: unknown
  responsePayload: unknown
  latencyMs: number
  status: 'ok' | 'error'
  resultSummary: string
}

export interface McpServerStatus {
  running: boolean
  url: string
  port: number
  activeSessions: number
  connectedClients: string[]
  lastError?: string
}

export interface TrashCollectionItem {
  id: string
  kind: 'collection'
  deletedAt: string
  collection: Collection
  documents: DocumentRecord[]
  chunks: ChunkRecord[]
}

export interface TrashDocumentItem {
  id: string
  kind: 'document'
  deletedAt: string
  document: DocumentRecord
  chunks: ChunkRecord[]
  originCollectionName: string
  originCollectionColor?: string
}

export type TrashItem = TrashCollectionItem | TrashDocumentItem

export interface KnowledgeSnapshot {
  collections: Collection[]
  documents: DocumentRecord[]
  constellation: ConstellationGraph
  totalChunks: number
  trashCount: number
  dataDir: string
  stdioCommandExample: string
}

export interface McpStateSnapshot {
  config: McpServerConfig
  status: McpServerStatus
  logs: McpCallLog[]
}

export type UpdateStatus =
  | 'idle'
  | 'checking'
  | 'available'
  | 'not-available'
  | 'downloading'
  | 'downloaded'
  | 'error'

export interface AppUpdateState {
  currentVersion: string
  status: UpdateStatus
  latestVersion?: string
  releaseNotes?: string
  releaseUrl: string
  downloadProgress?: number
  transferredMB?: number
  totalMB?: number
  checkedAt?: string
  message?: string
  error?: string
}

export interface WaterproofApi {
  kb: {
    getSnapshot: () => Promise<KnowledgeSnapshot>
    getDocChunks: (docId: string) => Promise<ChunkRecord[]>
    createCollection: (name: string, description?: string, mcpExposed?: boolean) => Promise<Collection>
    deleteCollection: (
      collectionId: string
    ) => Promise<{ deleted: boolean; deletedDocs: number; deletedChunks: number }>
    createFolder: (collectionId: string, folderPath: string) => Promise<Collection[]>
    deleteFolder: (
      collectionId: string,
      folderPath: string
    ) => Promise<{ deletedDocs: number; collections: Collection[] }>
    moveDocument: (
      docId: string,
      targetFolderPath: string
    ) => Promise<{ document: DocumentRecord; chunks: ChunkRecord[] } | null>
    toggleCollectionMcp: (collectionId: string, exposed: boolean) => Promise<Collection[]>
    upsertDocument: (input: {
      id?: string
      collectionId: string
      title: string
      path: string
      content: string
    }) => Promise<{ document: DocumentRecord; chunks: ChunkRecord[] }>
    deleteDocument: (docId: string) => Promise<boolean>
    importFilesDialog: (
      collectionId: string,
      targetFolder?: string
    ) => Promise<{ importedCount: number; chunkCount: number }>
    importFolderDialog: (
      collectionId: string,
      targetFolder?: string
    ) => Promise<{ importedCount: number; chunkCount: number }>
    resetDemoData: () => Promise<KnowledgeSnapshot>
    clearAllData: () => Promise<KnowledgeSnapshot>
    getTrash: () => Promise<TrashItem[]>
    restoreTrashItem: (trashId: string) => Promise<{
      restored: boolean
      kind?: 'collection' | 'document'
      restoredDocs: number
    }>
    purgeTrashItem: (trashId: string) => Promise<boolean>
    emptyTrash: () => Promise<number>
    onChanged: (cb: () => void) => () => void
  }
  rag: {
    search: (options: RagSearchOptions) => Promise<RagSearchResponse>
    getProfile: () => Promise<RagProfile>
    updateProfile: (partial: Partial<RagProfile>) => Promise<RagProfile>
  }
  mcp: {
    getState: () => Promise<McpStateSnapshot>
    toggleServer: (enabled: boolean) => Promise<McpServerStatus>
    toggleTool: (toolName: McpToolName, enabled: boolean) => Promise<McpServerConfig>
    updateConfig: (partial: Partial<McpServerConfig>) => Promise<McpServerConfig>
    clearLogs: () => Promise<void>
    runSelfTest: (query: string) => Promise<RagSearchResponse>
    onLogAdded: (cb: (log: McpCallLog) => void) => () => void
    onStatusChanged: (cb: (status: McpServerStatus) => void) => () => void
  }
  app: {
    platform: string
    setTheme: (resolvedTheme: 'dark' | 'light', preference: ThemePreference) => Promise<void>
    getUpdateState: () => Promise<AppUpdateState>
    checkForUpdates: () => Promise<AppUpdateState>
    downloadUpdate: () => Promise<AppUpdateState>
    quitAndInstallUpdate: () => Promise<void>
    openExternal: (url: string) => Promise<void>
    testNetworkProxy: () => Promise<{
      ok: boolean
      resolvedProxy: string
      latencyMs: number
      message: string
    }>
    onUpdateChanged: (cb: (state: AppUpdateState) => void) => () => void
  }
  models: {
    getState: () => Promise<{
      hardware: SystemHardwareProfile
      tiers: ModelTierPreset[]
      models: LocalModelStatus[]
      engine: LlamaEngineStatus
      modelsDir: string
      selectedTier: ModelTierId
      mirror: ModelMirror
      enableLocalLlmDisambiguation: boolean
    }>
    setTier: (tier: ModelTierId) => Promise<void>
    setMirror: (mirror: ModelMirror) => Promise<void>
    setLlmDisambiguation: (enabled: boolean) => Promise<void>
    downloadModel: (modelId: string) => Promise<void>
    downloadTierBundle: (tier: ResolvedModelTierId) => Promise<void>
    cancelDownload: (modelId: string) => Promise<void>
    deleteModel: (modelId: string) => Promise<void>
    importCustomGguf: (role: ModelRole) => Promise<string | null>
    reindexAllDocuments: () => Promise<{ docCount: number; chunkCount: number; usedModel: string }>
    onDownloadProgress: (
      cb: (payload: {
        modelId: string
        progressPercent: number
        downloadedBytes: number
        totalBytes: number
        speedMBps: number
        done?: boolean
        error?: string
      }) => void
    ) => () => void
    onEngineChanged: (cb: (status: LlamaEngineStatus) => void) => () => void
  }
}
