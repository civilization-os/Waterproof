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
  mcpExcludedWorkspaceIds?: string[]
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

export type WorkspaceKind = 'personal' | 'team'
export type WorkspaceRole = 'owner' | 'admin' | 'member' | 'viewer'
export type JoinPolicy = 'open' | 'invite_code' | 'approval_required' | 'private'
export type WorkspaceConnectionState = 'local' | 'hosting' | 'synced' | 'syncing' | 'offline'

export interface UserIdentity {
  id: string
  publicKeyPem: string
  displayName: string
  avatarColor: string
  createdAt: string
  updatedAt: string
}

export interface ProjectMember {
  memberId: string
  publicKeyPem: string
  displayName: string
  avatarColor: string
  role: WorkspaceRole
  status: 'active' | 'pending' | 'removed'
  joinMessage?: string
  joinedAt: string
  lastSeenAt: string
}

export type DocumentVersionSource =
  | 'initial'
  | 'direct_edit'
  | 'pr_merge'
  | 'import'
  | 'rollback'
  | 'rename'

export interface DocumentVersionRecord {
  id: string
  docId: string
  versionNumber: number
  title: string
  path: string
  collectionId: string
  content: string
  contentHash: string
  sizeBytes: number
  createdAt: string
  authorId: string
  authorName: string
  source: DocumentVersionSource
  summary?: string
  tag?: string
  addedLines: number
  removedLines: number
  restoredFromVersion?: number
}

export interface SavedAssetInfo {
  assetId: string
  fileName: string
  relativePath: string
  mimeType: string
  sizeBytes: number
}

export type OpLogAction =
  | 'workspace.create'
  | 'workspace.update'
  | 'collection.create'
  | 'collection.delete'
  | 'collection.update'
  | 'folder.create'
  | 'folder.rename'
  | 'folder.delete'
  | 'document.upsert'
  | 'document.rename'
  | 'document.move'
  | 'document.restore_version'
  | 'document.delete'
  | 'trash.restore'
  | 'rag.profile_update'
  | 'kb.reset'
  | 'kb.clear'
  | 'member.join'
  | 'member.request'
  | 'member.reject'
  | 'member.remove'
  | 'member.role_change'
  | 'cr.create'
  | 'cr.merge'
  | 'cr.reject'

export interface OpLogEntry {
  revision: number
  id: string
  timestamp: string
  actorId: string
  actorName: string
  action: OpLogAction
  entityId?: string
  summary: string
}

export type ChangeRequestKind = 'content_change' | 'quality_feedback'
export type ChangeRequestStatus =
  | 'open'
  | 'changes_requested'
  | 'approved'
  | 'merged'
  | 'rejected'

export type QualityIssueCategory =
  | 'missing_knowledge'
  | 'outdated_content'
  | 'irrelevant_recall'
  | 'bad_chunking'
  | 'disambiguation_error'
  | 'other'

export type ContentOperation =
  | {
      type: 'upsert_document'
      docId?: string
      collectionId: string
      title: string
      path: string
      beforeContent?: string
      afterContent: string
    }
  | {
      type: 'delete_document'
      docId: string
      collectionId: string
      title: string
      path: string
      beforeContent: string
    }

export interface RagQualitySnapshot {
  query: string
  category: QualityIssueCategory
  expectedDocHint?: string
  selectedEntityLabel?: string | null
  ambiguousTerms: string[]
  rerankModel: string
  latencyMs: number
  topResults: Array<{
    docId: string
    docTitle: string
    docPath: string
    headingPath: string[]
    snippet: string
    bm25Score: number
    vectorScore: number
    graphScore: number
    rerankScore: number
    rankDelta: number
  }>
  profileSnapshot?: Partial<RagProfile>
}

export interface ChangeRequestComment {
  id: string
  authorId: string
  authorName: string
  authorRole: WorkspaceRole
  body: string
  createdAt: string
}

export interface ChangeRequest {
  id: string
  workspaceId: string
  kind: ChangeRequestKind
  status: ChangeRequestStatus
  title: string
  description: string
  authorId: string
  authorName: string
  authorRole: WorkspaceRole
  baseRevision: number
  operations?: ContentOperation[]
  qualitySnapshot?: RagQualitySnapshot
  comments: ChangeRequestComment[]
  reviewerId?: string
  reviewerName?: string
  resolutionNote?: string
  mergedRevision?: number
  createdAt: string
  updatedAt: string
}

export interface CreateChangeRequestInput {
  kind: ChangeRequestKind
  title: string
  description?: string
  baseRevision?: number
  operations?: ContentOperation[]
  qualitySnapshot?: RagQualitySnapshot
}

export interface ReviewChangeRequestInput {
  action: 'merge' | 'resolve' | 'request_changes' | 'reject'
  note?: string
}

export interface WorkspaceMeta {
  id: string
  kind: WorkspaceKind
  name: string
  description: string
  color: string
  createdAt: string
  updatedAt: string
  revision: number
  isSelfHosted: boolean
  hostEndpoint?: string
  joinPolicy: JoinPolicy
  discoverable: boolean
  inviteCode?: string
  myRole: WorkspaceRole
  connectionState: WorkspaceConnectionState
  members: ProjectMember[]
}

export interface WorkspaceSummary {
  id: string
  kind: WorkspaceKind
  name: string
  description: string
  color: string
  myRole: WorkspaceRole
  joinPolicy: JoinPolicy
  discoverable: boolean
  inviteCode?: string
  isSelfHosted: boolean
  hostEndpoint?: string
  connectionState: WorkspaceConnectionState
  revision: number
  docCount: number
  collectionCount: number
  memberCount: number
  pendingMemberCount: number
  pendingCrCount: number
  updatedAt: string
}

export interface DiscoveredProjectBeacon {
  workspaceId: string
  name: string
  description: string
  color: string
  hostUrl: string
  hostMemberId: string
  hostDisplayName: string
  joinPolicy: JoinPolicy
  memberCount: number
  docCount: number
  revision: number
  lastSeenAt: string
  source: 'lan' | 'direct'
  alreadyJoined?: boolean
}

export interface CollabHostStatus {
  running: boolean
  port: number
  lanAddress: string
  hostUrl: string
  lanDiscoveryActive: boolean
  discoveryPort: number
  connectedPeers: number
  hostedProjectCount: number
  lastError?: string
}

export interface RemoteSyncPayload {
  workspace: {
    id: string
    name: string
    description: string
    color: string
    joinPolicy: JoinPolicy
    discoverable: boolean
    hostEndpoint: string
    createdAt: string
    updatedAt: string
  }
  revision: number
  myRole: WorkspaceRole
  members: ProjectMember[]
  collections: Collection[]
  documents: DocumentRecord[]
  ragProfile: RagProfile
  oplog: OpLogEntry[]
  changeRequests?: ChangeRequest[]
}

export interface JoinProjectResult {
  status: 'joined' | 'pending' | 'rejected'
  message: string
  workspaceId: string
  role?: WorkspaceRole
  snapshot?: RemoteSyncPayload
}

export interface CreateTeamWorkspaceInput {
  name: string
  description?: string
  color?: string
  joinPolicy?: JoinPolicy
  discoverable?: boolean
}

export interface UpdateWorkspaceMetaInput {
  name?: string
  description?: string
  color?: string
  joinPolicy?: JoinPolicy
  discoverable?: boolean
  regenerateInviteCode?: boolean
}

export interface WorkspaceListSnapshot {
  activeWorkspaceId: string
  identity: UserIdentity
  workspaces: WorkspaceSummary[]
}

export interface KnowledgeSnapshot {
  workspaceId: string
  workspaceName: string
  workspaceKind: WorkspaceKind
  workspaceRole: WorkspaceRole
  revision: number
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
  workspace: {
    list: () => Promise<WorkspaceListSnapshot>
    switch: (workspaceId: string) => Promise<{
      workspaces: WorkspaceListSnapshot
      snapshot: KnowledgeSnapshot
    }>
    create: (input: CreateTeamWorkspaceInput) => Promise<{
      created: WorkspaceSummary
      workspaces: WorkspaceListSnapshot
      snapshot: KnowledgeSnapshot
    }>
    update: (
      workspaceId: string,
      patch: UpdateWorkspaceMetaInput
    ) => Promise<WorkspaceListSnapshot>
    delete: (workspaceId: string) => Promise<{
      deleted: boolean
      workspaces: WorkspaceListSnapshot
      snapshot: KnowledgeSnapshot
    }>
    getMembers: (workspaceId?: string) => Promise<ProjectMember[]>
    getOpLog: (workspaceId?: string, limit?: number) => Promise<OpLogEntry[]>
    onChanged: (cb: (payload: WorkspaceListSnapshot) => void) => () => void
  }
  identity: {
    get: () => Promise<UserIdentity>
    update: (patch: { displayName?: string; avatarColor?: string }) => Promise<UserIdentity>
  }
  collab: {
    getHostStatus: () => Promise<CollabHostStatus>
    listDiscovered: () => Promise<DiscoveredProjectBeacon[]>
    refreshDiscovery: () => Promise<DiscoveredProjectBeacon[]>
    probeEndpoint: (input: string) => Promise<{
      beacons: DiscoveredProjectBeacon[]
      inviteCode?: string
      error?: string
    }>
    joinProject: (input: {
      hostUrl: string
      workspaceId: string
      inviteCode?: string
      message?: string
    }) => Promise<{
      result: JoinProjectResult
      workspaces: WorkspaceListSnapshot
      snapshot?: KnowledgeSnapshot
    }>
    syncWorkspace: (workspaceId: string) => Promise<{
      synced: boolean
      revision: number
      error?: string
    }>
    leaveWorkspace: (workspaceId: string) => Promise<{
      left: boolean
      workspaces: WorkspaceListSnapshot
      snapshot: KnowledgeSnapshot
    }>
    approveMember: (
      workspaceId: string,
      memberId: string,
      role?: WorkspaceRole
    ) => Promise<{ members: ProjectMember[]; workspaces: WorkspaceListSnapshot }>
    rejectMember: (
      workspaceId: string,
      memberId: string
    ) => Promise<{ members: ProjectMember[]; workspaces: WorkspaceListSnapshot }>
    setMemberRole: (
      workspaceId: string,
      memberId: string,
      role: WorkspaceRole
    ) => Promise<{ members: ProjectMember[]; workspaces: WorkspaceListSnapshot }>
    removeMember: (
      workspaceId: string,
      memberId: string
    ) => Promise<{ members: ProjectMember[]; workspaces: WorkspaceListSnapshot }>
    onDiscoveredChanged: (cb: (beacons: DiscoveredProjectBeacon[]) => void) => () => void
    onHostStatusChanged: (cb: (status: CollabHostStatus) => void) => () => void
  }
  cr: {
    list: (workspaceId?: string) => Promise<ChangeRequest[]>
    create: (
      workspaceId: string,
      input: CreateChangeRequestInput
    ) => Promise<{ cr: ChangeRequest; workspaces: WorkspaceListSnapshot }>
    comment: (
      workspaceId: string,
      crId: string,
      body: string
    ) => Promise<{ cr: ChangeRequest; list: ChangeRequest[] }>
    review: (
      workspaceId: string,
      crId: string,
      input: ReviewChangeRequestInput
    ) => Promise<{
      cr: ChangeRequest
      list: ChangeRequest[]
      workspaces: WorkspaceListSnapshot
      snapshot: KnowledgeSnapshot
    }>
    onChanged: (cb: (payload: { workspaceId: string; list: ChangeRequest[] }) => void) => () => void
  }
  kb: {
    getSnapshot: () => Promise<KnowledgeSnapshot>
    getDocChunks: (docId: string) => Promise<ChunkRecord[]>
    getDocVersions: (docId: string) => Promise<DocumentVersionRecord[]>
    tagDocVersion: (
      docId: string,
      versionId: string,
      tag: string
    ) => Promise<DocumentVersionRecord | null>
    restoreDocVersion: (
      docId: string,
      versionId: string
    ) => Promise<{
      document: DocumentRecord
      chunks: ChunkRecord[]
      version: DocumentVersionRecord
    } | null>
    createCollection: (name: string, description?: string, mcpExposed?: boolean) => Promise<Collection>
    deleteCollection: (
      collectionId: string
    ) => Promise<{ deleted: boolean; deletedDocs: number; deletedChunks: number }>
    createFolder: (collectionId: string, folderPath: string) => Promise<Collection[]>
    renameFolder: (
      collectionId: string,
      oldFolderPath: string,
      newFolderPath: string
    ) => Promise<{ movedDocs: number; collections: Collection[] }>
    deleteFolder: (
      collectionId: string,
      folderPath: string
    ) => Promise<{ deletedDocs: number; collections: Collection[] }>
    moveDocument: (
      docId: string,
      targetFolderPath: string
    ) => Promise<{ document: DocumentRecord; chunks: ChunkRecord[] } | null>
    moveDocumentTo: (
      docId: string,
      targetCollectionId: string,
      targetFolderPath: string
    ) => Promise<{ document: DocumentRecord; chunks: ChunkRecord[] } | null>
    renameDocument: (
      docId: string,
      newTitle: string,
      newFileName?: string
    ) => Promise<{ document: DocumentRecord; chunks: ChunkRecord[] } | null>
    saveAsset: (
      fileName: string,
      dataBase64OrDataUrl: string,
      mimeTypeHint?: string
    ) => Promise<SavedAssetInfo>
    readAsset: (
      relativePath: string
    ) => Promise<{ dataUrl: string; mimeType: string; sizeBytes: number } | null>
    toggleCollectionMcp: (collectionId: string, exposed: boolean) => Promise<Collection[]>
    upsertDocument: (input: {
      id?: string
      collectionId: string
      title: string
      path: string
      content: string
      versionSummary?: string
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
