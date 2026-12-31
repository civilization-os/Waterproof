import { WorkspaceManager } from '../core/workspaceManager'
import type {
  ChangeRequest,
  Collection,
  CreateChangeRequestInput,
  DiscoveredProjectBeacon,
  JoinProjectResult,
  ProjectMember,
  RemoteSyncPayload,
  ReviewChangeRequestInput,
  WorkspaceRole
} from '../core/types'
import { buildSignedHeaders } from './auth'

export interface CollabSyncClientOptions {
  embedBatch?: (texts: string[]) => Promise<{ vectors: number[][]; modelId: string } | null>
  onWorkspaceDataChanged?: (workspaceId: string) => void
  onWorkspaceMetaChanged?: (workspaceId: string) => void
  onChangeRequestsChanged?: (workspaceId: string, list: ChangeRequest[]) => void
}

interface ParsedEndpoint {
  hostUrl: string
  workspaceId?: string
  inviteCode?: string
}

interface SseConnectionState {
  controller: AbortController
  reconnectTimer?: NodeJS.Timeout
  backoffMs: number
  stopped: boolean
}

/**
 * 解析跨网段直连目标或邀请链接：
 * 支持 `wp://192.168.1.5:3345/proj_xxx?code=ABCD-EFGH`、`http://100.x.x.x:3345/proj_xxx?code=...` 或 `192.168.1.5:3345`
 */
export function parseDirectConnectTarget(rawInput: string): ParsedEndpoint {
  const trimmed = rawInput.trim()
  if (!trimmed) {
    throw new Error('请输入项目组邀请链接或主机地址')
  }
  const normalized = trimmed.startsWith('wp://')
    ? `http://${trimmed.slice(5)}`
    : /^https?:\/\//i.test(trimmed)
      ? trimmed
      : `http://${trimmed}`

  const url = new URL(normalized)
  const segments = url.pathname.split('/').filter(Boolean)
  const workspaceId = segments.length > 0 ? decodeURIComponent(segments[0]) : undefined
  const inviteCode = url.searchParams.get('code')?.trim() || undefined

  return {
    hostUrl: url.origin,
    workspaceId,
    inviteCode
  }
}

/**
 * 成员端协同同步引擎：
 * - 支持跨网段直连探测、Ed25519 签名申请/加入远端项目组
 * - 维护每个远端项目组的 SSE 长连接，实时同步 Host 修订、成员变动与角色升降级
 * - Host 离线时自动切换为本地离线只读镜像并按指数退避自动重连
 * - 支持 Admin 成员将写入/审批/角色调整操作经 Ed25519 签名路由至 Host
 */
export class CollabSyncClient {
  private connections = new Map<string, SseConnectionState>()

  constructor(
    private readonly workspaceManager: WorkspaceManager,
    private readonly options: CollabSyncClientOptions = {}
  ) {}

  private async signedFetch<T>(
    hostUrl: string,
    method: 'GET' | 'POST',
    pathname: string,
    query = '',
    body?: unknown,
    timeoutMs = 12_000
  ): Promise<{ ok: boolean; status: number; data: T & { ok?: boolean; error?: string } }> {
    const cleanHost = hostUrl.replace(/\/+$/, '')
    const bodyText = body !== undefined ? JSON.stringify(body) : ''
    const signedHeaders = buildSignedHeaders(
      this.workspaceManager.getIdentityManager(),
      method,
      pathname,
      bodyText
    )
    const headers: Record<string, string> = {
      ...signedHeaders,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
    }

    const res = await fetch(`${cleanHost}${pathname}${query}`, {
      method,
      headers,
      body: method === 'POST' ? bodyText : undefined,
      signal: AbortSignal.timeout(timeoutMs)
    })
    const data = (await res.json().catch(() => ({}))) as T & { ok?: boolean; error?: string }
    return { ok: res.ok && data.ok !== false, status: res.status, data }
  }

  public async probeEndpoint(rawInput: string): Promise<{
    beacons: DiscoveredProjectBeacon[]
    inviteCode?: string
    error?: string
  }> {
    try {
      const parsed = parseDirectConnectTarget(rawInput)
      const joinedIds = new Set(
        this.workspaceManager.getWorkspaceListSnapshot().workspaces.map((w) => w.id)
      )

      if (parsed.workspaceId) {
        const q = parsed.inviteCode ? `?code=${encodeURIComponent(parsed.inviteCode)}` : ''
        const res = await fetch(
          `${parsed.hostUrl}/collab/v1/projects/${encodeURIComponent(parsed.workspaceId)}/card${q}`,
          { signal: AbortSignal.timeout(8000) }
        )
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean
          project?: DiscoveredProjectBeacon
          error?: string
        }
        if (!res.ok || !json.project) {
          return {
            beacons: [],
            inviteCode: parsed.inviteCode,
            error: json.error || `无法探测该项目组 (HTTP ${res.status})`
          }
        }
        return {
          beacons: [
            {
              ...json.project,
              hostUrl: parsed.hostUrl,
              source: 'direct',
              alreadyJoined: joinedIds.has(json.project.workspaceId)
            }
          ],
          inviteCode: parsed.inviteCode
        }
      }

      const res = await fetch(`${parsed.hostUrl}/collab/v1/projects`, {
        signal: AbortSignal.timeout(8000)
      })
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean
        projects?: DiscoveredProjectBeacon[]
        error?: string
      }
      if (!res.ok || !Array.isArray(json.projects)) {
        return {
          beacons: [],
          error: json.error || `主机无响应或未开启协同服务 (HTTP ${res.status})`
        }
      }

      return {
        beacons: json.projects.map((p) => ({
          ...p,
          hostUrl: parsed.hostUrl,
          source: 'direct' as const,
          alreadyJoined: joinedIds.has(p.workspaceId)
        })),
        inviteCode: parsed.inviteCode
      }
    } catch (err) {
      return {
        beacons: [],
        error: err instanceof Error ? err.message : String(err)
      }
    }
  }

  public async joinProject(input: {
    hostUrl: string
    workspaceId: string
    inviteCode?: string
    message?: string
  }): Promise<JoinProjectResult> {
    const identity = this.workspaceManager.getIdentity()
    const pathname = `/collab/v1/projects/${encodeURIComponent(input.workspaceId)}/join`
    const { data } = await this.signedFetch<{ result?: JoinProjectResult }>(
      input.hostUrl,
      'POST',
      pathname,
      '',
      {
        displayName: identity.displayName,
        avatarColor: identity.avatarColor,
        inviteCode: input.inviteCode?.trim() || undefined,
        message: input.message?.trim() || undefined
      }
    )

    const result: JoinProjectResult = data.result ?? {
      status: 'rejected',
      message: data.error || '加入项目组失败',
      workspaceId: input.workspaceId
    }

    if (result.status === 'joined' && result.snapshot) {
      result.snapshot.workspace.hostEndpoint = input.hostUrl.replace(/\/+$/, '')
      await this.workspaceManager.attachRemoteWorkspace(result.snapshot, this.options.embedBatch)
      this.connectSse(input.workspaceId)
      this.options.onWorkspaceDataChanged?.(input.workspaceId)
      this.options.onWorkspaceMetaChanged?.(input.workspaceId)
    }

    return result
  }

  public async syncWorkspace(
    workspaceId: string
  ): Promise<{ synced: boolean; revision: number; error?: string }> {
    const meta = this.workspaceManager.getWorkspaceMeta(workspaceId)
    if (!meta || meta.isSelfHosted || !meta.hostEndpoint) {
      return { synced: false, revision: meta?.revision ?? 0, error: 'Not a remote workspace' }
    }

    const localRev = this.workspaceManager.getStore(workspaceId).getRevision()
    this.workspaceManager.setWorkspaceConnectionState(workspaceId, 'syncing')
    this.options.onWorkspaceMetaChanged?.(workspaceId)

    try {
      const pathname = `/collab/v1/projects/${encodeURIComponent(workspaceId)}/sync`
      const { ok, status, data } = await this.signedFetch<{
        upToDate?: boolean
        revision?: number
        myRole?: WorkspaceRole
        snapshot?: RemoteSyncPayload
      }>(meta.hostEndpoint, 'GET', pathname, `?sinceRevision=${localRev}`)

      if (!ok) {
        this.workspaceManager.setWorkspaceConnectionState(workspaceId, 'offline')
        this.options.onWorkspaceMetaChanged?.(workspaceId)
        return {
          synced: false,
          revision: localRev,
          error: data.error || `Sync failed (HTTP ${status})`
        }
      }

      if (data.upToDate) {
        if (data.myRole && data.myRole !== meta.myRole) {
          this.workspaceManager.updateRemoteMembersAndRole(workspaceId, meta.members, data.myRole)
        }
        this.workspaceManager.setWorkspaceConnectionState(workspaceId, 'synced')
        this.options.onWorkspaceMetaChanged?.(workspaceId)
        return { synced: true, revision: data.revision ?? localRev }
      }

      if (data.snapshot) {
        data.snapshot.workspace.hostEndpoint = meta.hostEndpoint
        const applied = await this.workspaceManager.applyRemoteSyncSnapshot(
          workspaceId,
          data.snapshot,
          this.options.embedBatch
        )
        this.options.onWorkspaceDataChanged?.(workspaceId)
        this.options.onWorkspaceMetaChanged?.(workspaceId)
        return { synced: true, revision: applied.revision }
      }

      this.workspaceManager.setWorkspaceConnectionState(workspaceId, 'synced')
      return { synced: true, revision: localRev }
    } catch (err) {
      this.workspaceManager.setWorkspaceConnectionState(workspaceId, 'offline')
      this.options.onWorkspaceMetaChanged?.(workspaceId)
      return {
        synced: false,
        revision: localRev,
        error: err instanceof Error ? err.message : String(err)
      }
    }
  }

  public startAllRemoteConnections(): void {
    for (const meta of this.workspaceManager.listRemoteWorkspaces()) {
      void this.syncWorkspace(meta.id)
      this.connectSse(meta.id)
    }
  }

  public connectSse(workspaceId: string): void {
    const meta = this.workspaceManager.getWorkspaceMeta(workspaceId)
    if (!meta || meta.isSelfHosted || !meta.hostEndpoint) return

    this.disconnectSse(workspaceId)
    const state: SseConnectionState = {
      controller: new AbortController(),
      backoffMs: 2500,
      stopped: false
    }
    this.connections.set(workspaceId, state)
    void this.runSseLoop(workspaceId, state)
  }

  public disconnectSse(workspaceId: string): void {
    const existing = this.connections.get(workspaceId)
    if (!existing) return
    existing.stopped = true
    if (existing.reconnectTimer) clearTimeout(existing.reconnectTimer)
    existing.controller.abort()
    this.connections.delete(workspaceId)
  }

  public dispose(): void {
    for (const id of Array.from(this.connections.keys())) {
      this.disconnectSse(id)
    }
  }

  private async runSseLoop(workspaceId: string, state: SseConnectionState): Promise<void> {
    const meta = this.workspaceManager.getWorkspaceMeta(workspaceId)
    if (!meta || meta.isSelfHosted || !meta.hostEndpoint || state.stopped) return

    const pathname = `/collab/v1/projects/${encodeURIComponent(workspaceId)}/events`
    const headers = buildSignedHeaders(
      this.workspaceManager.getIdentityManager(),
      'GET',
      pathname,
      ''
    )

    try {
      const res = await fetch(`${meta.hostEndpoint.replace(/\/+$/, '')}${pathname}`, {
        method: 'GET',
        headers: { ...headers, Accept: 'text/event-stream' },
        signal: state.controller.signal
      })

      if (!res.ok || !res.body) {
        throw new Error(`SSE HTTP ${res.status}`)
      }

      state.backoffMs = 2500
      this.workspaceManager.setWorkspaceConnectionState(workspaceId, 'synced')
      this.options.onWorkspaceMetaChanged?.(workspaceId)

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''

      while (!state.stopped) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        let splitIdx = buffer.indexOf('\n\n')
        while (splitIdx !== -1) {
          const frame = buffer.slice(0, splitIdx)
          buffer = buffer.slice(splitIdx + 2)
          await this.handleSseFrame(workspaceId, frame)
          splitIdx = buffer.indexOf('\n\n')
        }
      }
    } catch {
      if (state.stopped) return
      this.workspaceManager.setWorkspaceConnectionState(workspaceId, 'offline')
      this.options.onWorkspaceMetaChanged?.(workspaceId)
    }

    if (!state.stopped && this.workspaceManager.getWorkspaceMeta(workspaceId)) {
      const delay = state.backoffMs
      state.backoffMs = Math.min(25_000, Math.round(state.backoffMs * 1.8))
      state.reconnectTimer = setTimeout(() => {
        if (state.stopped) return
        state.controller = new AbortController()
        void this.runSseLoop(workspaceId, state)
      }, delay)
    }
  }

  private async handleSseFrame(workspaceId: string, frame: string): Promise<void> {
    let eventName = 'message'
    const dataLines: string[] = []
    for (const line of frame.split('\n')) {
      if (line.startsWith(':')) continue
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim()
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trim())
      }
    }
    if (dataLines.length === 0) return

    let payload: Record<string, unknown>
    try {
      payload = JSON.parse(dataLines.join('\n')) as Record<string, unknown>
    } catch {
      return
    }

    if (eventName === 'connected' || eventName === 'revision_updated') {
      const remoteRev = Number(payload.revision ?? 0)
      const localRev = this.workspaceManager.getStore(workspaceId).getRevision()
      if (remoteRev > localRev) {
        await this.syncWorkspace(workspaceId)
      }
      return
    }

    if (eventName === 'members_updated') {
      const members = Array.isArray(payload.members) ? (payload.members as ProjectMember[]) : []
      const yourRole = payload.yourRole as WorkspaceRole | undefined
      this.workspaceManager.updateRemoteMembersAndRole(workspaceId, members, yourRole)
      this.options.onWorkspaceMetaChanged?.(workspaceId)
      return
    }

    if (eventName === 'crs_updated') {
      const list = Array.isArray(payload.changeRequests)
        ? (payload.changeRequests as ChangeRequest[])
        : []
      this.workspaceManager.replaceRemoteChangeRequests(workspaceId, list)
      this.options.onChangeRequestsChanged?.(workspaceId, list)
      this.options.onWorkspaceMetaChanged?.(workspaceId)
      return
    }

    if (eventName === 'kicked') {
      this.disconnectSse(workspaceId)
      this.workspaceManager.setWorkspaceConnectionState(workspaceId, 'offline')
      this.options.onWorkspaceMetaChanged?.(workspaceId)
    }
  }

  // ==================== 远端管理员协同代理操作 ====================

  private getRemoteHostUrl(workspaceId: string): string {
    const meta = this.workspaceManager.getWorkspaceMeta(workspaceId)
    if (!meta || meta.isSelfHosted || !meta.hostEndpoint) {
      throw new Error('目标工作区不是远端协同空间')
    }
    return meta.hostEndpoint
  }

  public async remoteCreateChangeRequest(
    workspaceId: string,
    input: CreateChangeRequestInput
  ): Promise<{ cr: ChangeRequest; list: ChangeRequest[] }> {
    const hostUrl = this.getRemoteHostUrl(workspaceId)
    const pathname = `/collab/v1/projects/${encodeURIComponent(workspaceId)}/change-requests`
    const { ok, data } = await this.signedFetch<{
      cr?: ChangeRequest
      list?: ChangeRequest[]
    }>(hostUrl, 'POST', pathname, '', input)
    if (!ok || !data.cr) {
      throw new Error(data.error || '提交变更请求失败')
    }
    const list = data.list ?? [data.cr, ...this.workspaceManager.listChangeRequests(workspaceId)]
    this.workspaceManager.replaceRemoteChangeRequests(workspaceId, list)
    this.options.onChangeRequestsChanged?.(workspaceId, list)
    this.options.onWorkspaceMetaChanged?.(workspaceId)
    return { cr: data.cr, list }
  }

  public async remoteCommentChangeRequest(
    workspaceId: string,
    crId: string,
    body: string
  ): Promise<{ cr: ChangeRequest; list: ChangeRequest[] }> {
    const hostUrl = this.getRemoteHostUrl(workspaceId)
    const pathname = `/collab/v1/projects/${encodeURIComponent(workspaceId)}/change-requests/${encodeURIComponent(crId)}/comments`
    const { ok, data } = await this.signedFetch<{
      cr?: ChangeRequest
      list?: ChangeRequest[]
    }>(hostUrl, 'POST', pathname, '', { body })
    if (!ok || !data.cr) {
      throw new Error(data.error || '发送评审评论失败')
    }
    const list = data.list ?? this.workspaceManager.listChangeRequests(workspaceId)
    this.workspaceManager.replaceRemoteChangeRequests(workspaceId, list)
    this.options.onChangeRequestsChanged?.(workspaceId, list)
    return { cr: data.cr, list }
  }

  public async remoteReviewChangeRequest(
    workspaceId: string,
    crId: string,
    input: ReviewChangeRequestInput
  ): Promise<{ cr: ChangeRequest; list: ChangeRequest[] }> {
    const hostUrl = this.getRemoteHostUrl(workspaceId)
    const pathname = `/collab/v1/projects/${encodeURIComponent(workspaceId)}/change-requests/${encodeURIComponent(crId)}/review`
    const { ok, data } = await this.signedFetch<{
      cr?: ChangeRequest
      list?: ChangeRequest[]
    }>(hostUrl, 'POST', pathname, '', input)
    if (!ok || !data.cr) {
      throw new Error(data.error || '审核变更请求失败')
    }
    const list = data.list ?? this.workspaceManager.listChangeRequests(workspaceId)
    this.workspaceManager.replaceRemoteChangeRequests(workspaceId, list)
    if (input.action === 'merge') {
      await this.syncWorkspace(workspaceId)
    }
    this.options.onChangeRequestsChanged?.(workspaceId, list)
    this.options.onWorkspaceMetaChanged?.(workspaceId)
    return { cr: data.cr, list }
  }

  public async remoteMemberAction(
    workspaceId: string,
    targetMemberId: string,
    action: 'approve' | 'reject' | 'role' | 'remove',
    body: { role?: WorkspaceRole } = {}
  ): Promise<ProjectMember[]> {
    const hostUrl = this.getRemoteHostUrl(workspaceId)
    const pathname = `/collab/v1/projects/${encodeURIComponent(workspaceId)}/members/${encodeURIComponent(targetMemberId)}/${action}`
    const { ok, data } = await this.signedFetch<{ members?: ProjectMember[] }>(
      hostUrl,
      'POST',
      pathname,
      '',
      body
    )
    if (!ok) {
      throw new Error(data.error || `成员操作 ${action} 失败`)
    }
    const members = data.members ?? []
    this.workspaceManager.updateRemoteMembersAndRole(workspaceId, members)
    this.options.onWorkspaceMetaChanged?.(workspaceId)
    return members
  }

  public async remoteUpsertDocument(
    workspaceId: string,
    input: {
      id?: string
      collectionId: string
      title: string
      path: string
      content: string
      versionSummary?: string
    }
  ): Promise<{ document: import('../core/types').DocumentRecord; chunks: import('../core/types').ChunkRecord[] }> {
    const hostUrl = this.getRemoteHostUrl(workspaceId)
    const pathname = `/collab/v1/projects/${encodeURIComponent(workspaceId)}/documents/upsert`
    const { ok, data } = await this.signedFetch<{
      document?: import('../core/types').DocumentRecord
      chunks?: import('../core/types').ChunkRecord[]
    }>(hostUrl, 'POST', pathname, '', input)
    if (!ok || !data.document) {
      throw new Error(data.error || '写入远端项目组文档失败')
    }
    await this.syncWorkspace(workspaceId)
    return {
      document: data.document,
      chunks: this.workspaceManager.getStore(workspaceId).getChunks(data.document.id)
    }
  }

  public async remoteDeleteDocument(workspaceId: string, docId: string): Promise<boolean> {
    const hostUrl = this.getRemoteHostUrl(workspaceId)
    const pathname = `/collab/v1/projects/${encodeURIComponent(workspaceId)}/documents/delete`
    const { ok, data } = await this.signedFetch<Record<string, unknown>>(
      hostUrl,
      'POST',
      pathname,
      '',
      { docId }
    )
    if (!ok) {
      throw new Error(data.error || '删除远端文档失败')
    }
    await this.syncWorkspace(workspaceId)
    return true
  }

  public async remoteMoveDocument(
    workspaceId: string,
    docId: string,
    targetFolderPath: string,
    targetCollectionId?: string
  ) {
    const hostUrl = this.getRemoteHostUrl(workspaceId)
    const pathname = `/collab/v1/projects/${encodeURIComponent(workspaceId)}/documents/move`
    const { ok, data } = await this.signedFetch<{
      result?: { document: import('../core/types').DocumentRecord; chunks: import('../core/types').ChunkRecord[] }
    }>(hostUrl, 'POST', pathname, '', { docId, targetFolderPath, targetCollectionId })
    if (!ok) {
      throw new Error(data.error || '移动远端文档失败')
    }
    await this.syncWorkspace(workspaceId)
    return data.result ?? null
  }

  public async remoteRenameDocument(
    workspaceId: string,
    docId: string,
    newTitle: string,
    newFileName?: string
  ) {
    const hostUrl = this.getRemoteHostUrl(workspaceId)
    const pathname = `/collab/v1/projects/${encodeURIComponent(workspaceId)}/documents/rename`
    const { ok, data } = await this.signedFetch<{
      result?: { document: import('../core/types').DocumentRecord; chunks: import('../core/types').ChunkRecord[] }
    }>(hostUrl, 'POST', pathname, '', { docId, newTitle, newFileName })
    if (!ok) {
      throw new Error(data.error || '重命名远端文档失败')
    }
    await this.syncWorkspace(workspaceId)
    return data.result ?? null
  }

  public async remoteGetDocumentVersions(
    workspaceId: string,
    docId: string
  ): Promise<import('../core/types').DocumentVersionRecord[]> {
    const hostUrl = this.getRemoteHostUrl(workspaceId)
    const pathname = `/collab/v1/projects/${encodeURIComponent(workspaceId)}/documents/${encodeURIComponent(docId)}/versions`
    const { ok, data } = await this.signedFetch<{
      versions?: import('../core/types').DocumentVersionRecord[]
    }>(hostUrl, 'GET', pathname)
    if (!ok) {
      throw new Error(data.error || '获取远端版本历史失败')
    }
    return data.versions ?? []
  }

  public async remoteTagDocumentVersion(
    workspaceId: string,
    docId: string,
    versionId: string,
    tag: string
  ): Promise<import('../core/types').DocumentVersionRecord | null> {
    const hostUrl = this.getRemoteHostUrl(workspaceId)
    const pathname = `/collab/v1/projects/${encodeURIComponent(workspaceId)}/documents/${encodeURIComponent(docId)}/versions/${encodeURIComponent(versionId)}/tag`
    const { ok, data } = await this.signedFetch<{
      version?: import('../core/types').DocumentVersionRecord | null
    }>(hostUrl, 'POST', pathname, '', { tag })
    if (!ok) {
      throw new Error(data.error || '更新版本标签失败')
    }
    return data.version ?? null
  }

  public async remoteRestoreDocumentVersion(
    workspaceId: string,
    docId: string,
    versionId: string
  ): Promise<{
    document: import('../core/types').DocumentRecord
    chunks: import('../core/types').ChunkRecord[]
    version: import('../core/types').DocumentVersionRecord
  } | null> {
    const hostUrl = this.getRemoteHostUrl(workspaceId)
    const pathname = `/collab/v1/projects/${encodeURIComponent(workspaceId)}/documents/${encodeURIComponent(docId)}/versions/${encodeURIComponent(versionId)}/restore`
    const { ok, data } = await this.signedFetch<{
      document?: import('../core/types').DocumentRecord
      chunks?: import('../core/types').ChunkRecord[]
      version?: import('../core/types').DocumentVersionRecord
    }>(hostUrl, 'POST', pathname, '', {})
    if (!ok || !data.document || !data.version) {
      throw new Error(data.error || '回滚远端文档版本失败')
    }
    await this.syncWorkspace(workspaceId)
    return {
      document: data.document,
      chunks: this.workspaceManager.getStore(workspaceId).getChunks(data.document.id),
      version: data.version
    }
  }

  public async remoteUploadAsset(
    workspaceId: string,
    fileName: string,
    dataBase64OrDataUrl: string,
    mimeType?: string
  ): Promise<import('../core/types').SavedAssetInfo> {
    const hostUrl = this.getRemoteHostUrl(workspaceId)
    const pathname = `/collab/v1/projects/${encodeURIComponent(workspaceId)}/assets/upload`
    const { ok, data } = await this.signedFetch<{
      asset?: import('../core/types').SavedAssetInfo
    }>(hostUrl, 'POST', pathname, '', { fileName, data: dataBase64OrDataUrl, mimeType })
    if (!ok || !data.asset) {
      throw new Error(data.error || '上传图片到项目组主机失败')
    }
    return data.asset
  }

  public async remoteFetchAsset(
    workspaceId: string,
    relativePath: string
  ): Promise<{ dataUrl: string; mimeType: string; sizeBytes: number } | null> {
    const clean = relativePath.replace(/\\/g, '/').replace(/^\/+/, '').replace(/^assets\//, '')
    if (!clean || clean.includes('/') || clean.includes('..')) return null
    const hostUrl = this.getRemoteHostUrl(workspaceId)
    const pathname = `/collab/v1/projects/${encodeURIComponent(workspaceId)}/assets/${encodeURIComponent(clean)}`
    const { ok, data } = await this.signedFetch<{
      asset?: { dataUrl: string; mimeType: string; sizeBytes: number }
    }>(hostUrl, 'GET', pathname)
    if (!ok || !data.asset) return null
    return data.asset
  }

  public async remoteCreateCollection(
    workspaceId: string,
    name: string,
    description?: string,
    mcpExposed?: boolean
  ): Promise<Collection> {
    const hostUrl = this.getRemoteHostUrl(workspaceId)
    const pathname = `/collab/v1/projects/${encodeURIComponent(workspaceId)}/collections/create`
    const { ok, data } = await this.signedFetch<{ collection?: Collection }>(
      hostUrl,
      'POST',
      pathname,
      '',
      { name, description, mcpExposed }
    )
    if (!ok || !data.collection) {
      throw new Error(data.error || '创建远端知识集失败')
    }
    await this.syncWorkspace(workspaceId)
    return data.collection
  }

  public async remoteDeleteCollection(workspaceId: string, collectionId: string) {
    const hostUrl = this.getRemoteHostUrl(workspaceId)
    const pathname = `/collab/v1/projects/${encodeURIComponent(workspaceId)}/collections/delete`
    const { ok, data } = await this.signedFetch<{
      deleted?: boolean
      deletedDocs?: number
      deletedChunks?: number
    }>(hostUrl, 'POST', pathname, '', { collectionId })
    if (!ok) {
      throw new Error(data.error || '删除远端知识集失败')
    }
    await this.syncWorkspace(workspaceId)
    return {
      deleted: Boolean(data.deleted),
      deletedDocs: data.deletedDocs ?? 0,
      deletedChunks: data.deletedChunks ?? 0
    }
  }

  public async remoteCreateFolder(workspaceId: string, collectionId: string, folderPath: string) {
    const hostUrl = this.getRemoteHostUrl(workspaceId)
    const pathname = `/collab/v1/projects/${encodeURIComponent(workspaceId)}/folders/create`
    const { ok, data } = await this.signedFetch<{ collections?: Collection[] }>(
      hostUrl,
      'POST',
      pathname,
      '',
      { collectionId, folderPath }
    )
    if (!ok) {
      throw new Error(data.error || '创建远端目录失败')
    }
    await this.syncWorkspace(workspaceId)
    return data.collections ?? this.workspaceManager.getStore(workspaceId).getCollections()
  }

  public async remoteRenameFolder(
    workspaceId: string,
    collectionId: string,
    oldFolderPath: string,
    newFolderPath: string
  ) {
    const hostUrl = this.getRemoteHostUrl(workspaceId)
    const pathname = `/collab/v1/projects/${encodeURIComponent(workspaceId)}/folders/rename`
    const { ok, data } = await this.signedFetch<{
      movedDocs?: number
      collections?: Collection[]
    }>(hostUrl, 'POST', pathname, '', { collectionId, oldFolderPath, newFolderPath })
    if (!ok) {
      throw new Error(data.error || '重命名远端目录失败')
    }
    await this.syncWorkspace(workspaceId)
    return {
      movedDocs: data.movedDocs ?? 0,
      collections: data.collections ?? this.workspaceManager.getStore(workspaceId).getCollections()
    }
  }

  public async remoteDeleteFolder(workspaceId: string, collectionId: string, folderPath: string) {
    const hostUrl = this.getRemoteHostUrl(workspaceId)
    const pathname = `/collab/v1/projects/${encodeURIComponent(workspaceId)}/folders/delete`
    const { ok, data } = await this.signedFetch<{
      deletedDocs?: number
      collections?: Collection[]
    }>(hostUrl, 'POST', pathname, '', { collectionId, folderPath })
    if (!ok) {
      throw new Error(data.error || '删除远端目录失败')
    }
    await this.syncWorkspace(workspaceId)
    return {
      deletedDocs: data.deletedDocs ?? 0,
      collections: data.collections ?? this.workspaceManager.getStore(workspaceId).getCollections()
    }
  }
}
