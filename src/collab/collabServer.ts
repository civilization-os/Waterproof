import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { WorkspaceManager } from '../core/workspaceManager'
import type {
  CollabHostStatus,
  CreateChangeRequestInput,
  JoinProjectResult,
  ReviewChangeRequestInput,
  WorkspaceRole
} from '../core/types'
import { verifySignedRequest } from './auth'
import {
  canApproveJoin,
  canChangeMemberRole,
  canDirectWrite,
  canRemoveMember,
  canReviewChangeRequests,
  canSubmitContentCr,
  canSubmitQualityFeedback
} from './rbac'

interface SseClient {
  workspaceId: string
  memberId: string
  res: http.ServerResponse
}

export interface CollabHostServerOptions {
  port?: number
  bindHost?: string
  discoveryPort?: number
  embedBatch?: (texts: string[]) => Promise<{ vectors: number[][]; modelId: string } | null>
  onWorkspaceMutated?: (workspaceId: string) => void
  onChangeRequestsMutated?: (workspaceId: string) => void
  onStatusChanged?: (status: CollabHostStatus) => void
}

function sendJson(res: http.ServerResponse, statusCode: number, body: unknown): void {
  if (res.writableEnded) return
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}

async function readBodyText(req: http.IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = chunk as Buffer
    total += buf.length
    if (total > 15 * 1024 * 1024) {
      throw new Error('Request payload exceeds 15MB limit')
    }
    chunks.push(buf)
  }
  return Buffer.concat(chunks).toString('utf-8')
}

/**
 * 桌面端内嵌的项目组权威协同主机（Host HTTP + SSE Server）：
 * - 零外部依赖，基于 Node 22 原生 `node:http`
 * - 对所有成员加入、同步、管理与写入请求执行 Ed25519 签验与 RBAC 强制守卫
 * - 通过 SSE 长连接向所有在线成员实时广播文档修订、角色变更与踢出事件
 */
export class CollabHostServer {
  private server: http.Server | null = null
  private sseClients = new Set<SseClient>()
  private heartbeatTimer: NodeJS.Timeout | null = null
  private actualPort: number
  private readonly bindHost: string
  private readonly discoveryPort: number
  private lanDiscoveryActive = false
  private lastError?: string

  constructor(
    private readonly workspaceManager: WorkspaceManager,
    private readonly options: CollabHostServerOptions = {}
  ) {
    this.actualPort = options.port ?? 3345
    this.bindHost = options.bindHost ?? '0.0.0.0'
    this.discoveryPort = options.discoveryPort ?? 41234

    this.workspaceManager.setRevisionListener((workspaceId, revision, entry) => {
      this.broadcastRevision(workspaceId, revision, entry.summary)
    })
  }

  public getHostUrl(): string {
    const hostIp =
      this.bindHost === '127.0.0.1' ? '127.0.0.1' : this.workspaceManager.getLanAddress()
    return `http://${hostIp}:${this.actualPort}`
  }

  public getPort(): number {
    return this.actualPort
  }

  public setLanDiscoveryActive(active: boolean): void {
    this.lanDiscoveryActive = active
    this.options.onStatusChanged?.(this.getStatus())
  }

  public getStatus(): CollabHostStatus {
    const lanAddress =
      this.bindHost === '127.0.0.1' ? '127.0.0.1' : this.workspaceManager.getLanAddress()
    const hostedProjectCount = this.workspaceManager
      .getWorkspaceListSnapshot()
      .workspaces.filter((w) => w.kind === 'team' && w.isSelfHosted).length

    return {
      running: Boolean(this.server),
      port: this.actualPort,
      lanAddress,
      hostUrl: `http://${lanAddress}:${this.actualPort}`,
      lanDiscoveryActive: this.lanDiscoveryActive,
      discoveryPort: this.discoveryPort,
      connectedPeers: this.sseClients.size,
      hostedProjectCount,
      lastError: this.lastError
    }
  }

  public async start(): Promise<CollabHostStatus> {
    if (this.server) return this.getStatus()
    this.lastError = undefined

    this.server = http.createServer((req, res) => {
      this.handleRequest(req, res).catch((err) => {
        sendJson(res, 500, {
          ok: false,
          error: err instanceof Error ? err.message : String(err)
        })
      })
    })

    await new Promise<void>((resolve, reject) => {
      const srv = this.server!
      const onError = (err: Error) => {
        this.lastError = err.message
        this.server = null
        reject(err)
      }
      srv.once('error', onError)
      srv.listen(this.actualPort, this.bindHost, () => {
        srv.off('error', onError)
        const addr = srv.address() as AddressInfo | null
        if (addr && typeof addr.port === 'number') {
          this.actualPort = addr.port
        }
        resolve()
      })
    })

    this.workspaceManager.syncSelfHostedEndpoints(this.getHostUrl())

    this.heartbeatTimer = setInterval(() => {
      for (const client of this.sseClients) {
        if (client.res.writableEnded) {
          this.sseClients.delete(client)
          continue
        }
        try {
          client.res.write(': ping\n\n')
        } catch {
          this.sseClients.delete(client)
        }
      }
    }, 20_000)

    const status = this.getStatus()
    this.options.onStatusChanged?.(status)
    return status
  }

  public async stop(): Promise<CollabHostStatus> {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer)
      this.heartbeatTimer = null
    }
    for (const client of this.sseClients) {
      try {
        client.res.end()
      } catch {
        // 忽略关闭异常
      }
    }
    this.sseClients.clear()

    if (this.server) {
      const srv = this.server
      this.server = null
      await new Promise<void>((resolve) => srv.close(() => resolve()))
    }
    const status = this.getStatus()
    this.options.onStatusChanged?.(status)
    return status
  }

  public broadcastRevision(workspaceId: string, revision: number, summary = ''): void {
    const payload = JSON.stringify({ workspaceId, revision, summary })
    for (const client of this.sseClients) {
      if (client.workspaceId !== workspaceId) continue
      this.sendSseEvent(client, 'revision_updated', payload)
    }
  }

  public broadcastMembers(workspaceId: string): void {
    const meta = this.workspaceManager.getWorkspaceMeta(workspaceId)
    if (!meta) return
    for (const client of this.sseClients) {
      if (client.workspaceId !== workspaceId) continue
      const member = meta.members.find(
        (m) => m.memberId === client.memberId && m.status === 'active'
      )
      if (!member) {
        this.sendSseEvent(
          client,
          'kicked',
          JSON.stringify({ workspaceId, reason: '你已被移出该项目组' })
        )
        try {
          client.res.end()
        } catch {
          // 忽略
        }
        this.sseClients.delete(client)
        continue
      }
      const isAdmin = member.role === 'owner' || member.role === 'admin'
      const visibleMembers = isAdmin
        ? meta.members.filter((m) => m.status !== 'removed')
        : meta.members.filter((m) => m.status === 'active')
      this.sendSseEvent(
        client,
        'members_updated',
        JSON.stringify({
          workspaceId,
          yourRole: member.role,
          members: visibleMembers
        })
      )
    }
    this.options.onStatusChanged?.(this.getStatus())
  }

  public broadcastChangeRequests(workspaceId: string): void {
    const changeRequests = this.workspaceManager.listChangeRequests(workspaceId)
    const payload = JSON.stringify({ workspaceId, changeRequests })
    for (const client of this.sseClients) {
      if (client.workspaceId !== workspaceId) continue
      this.sendSseEvent(client, 'crs_updated', payload)
    }
  }

  private sendSseEvent(client: SseClient, event: string, dataJson: string): void {
    if (client.res.writableEnded) {
      this.sseClients.delete(client)
      return
    }
    try {
      client.res.write(`event: ${event}\ndata: ${dataJson}\n\n`)
    } catch {
      this.sseClients.delete(client)
    }
  }

  private requireActiveMember(
    workspaceId: string,
    memberId: string,
    publicKeyPem: string
  ):
    | { ok: false; error: string; status: 403 | 404 }
    | {
        ok: true
        meta: import('../core/types').WorkspaceMeta
        member: import('../core/types').ProjectMember
      } {
    const meta = this.workspaceManager.getWorkspaceMeta(workspaceId)
    if (!meta || meta.kind !== 'team' || !meta.isSelfHosted) {
      return { ok: false, error: 'Workspace not hosted on this node', status: 404 }
    }
    const member = meta.members.find((m) => m.memberId === memberId && m.status === 'active')
    if (!member) {
      return { ok: false, error: 'Forbidden: Not an active member of this workspace', status: 403 }
    }
    if (member.publicKeyPem !== publicKeyPem) {
      return { ok: false, error: 'Forbidden: Public key mismatch', status: 403 }
    }
    return { ok: true, meta, member }
  }

  private async handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, x-wp-member-id, x-wp-public-key, x-wp-timestamp, x-wp-nonce, x-wp-signature'
    )

    if (req.method === 'OPTIONS') {
      res.writeHead(204)
      res.end()
      return
    }

    const parsedUrl = new URL(req.url || '/', `http://127.0.0.1:${this.actualPort}`)
    const pathname = parsedUrl.pathname
    const method = (req.method || 'GET').toUpperCase()
    const hostUrl = this.getHostUrl()

    // 1. 公开健康检查与可发现项目组列表
    if (method === 'GET' && pathname === '/collab/v1/health') {
      const id = this.workspaceManager.getIdentity()
      sendJson(res, 200, {
        ok: true,
        hostMemberId: id.id,
        hostDisplayName: id.displayName,
        status: this.getStatus()
      })
      return
    }

    if (method === 'GET' && pathname === '/collab/v1/projects') {
      sendJson(res, 200, {
        ok: true,
        projects: this.workspaceManager.listDiscoverableBeacons(hostUrl)
      })
      return
    }

    // 匹配 /collab/v1/projects/:workspaceId/...
    const match = pathname.match(/^\/collab\/v1\/projects\/([^/]+)(?:\/(.*))?$/)
    if (!match) {
      sendJson(res, 404, { ok: false, error: 'Not found' })
      return
    }

    const workspaceId = decodeURIComponent(match[1])
    const subPath = match[2] ?? ''

    // 2. 单个项目组名片探测（隐藏项目组需携带正确 inviteCode）
    if (method === 'GET' && subPath === 'card') {
      const meta = this.workspaceManager.getWorkspaceMeta(workspaceId)
      if (!meta || meta.kind !== 'team' || !meta.isSelfHosted) {
        sendJson(res, 404, { ok: false, error: 'Project not found on this host' })
        return
      }
      const code = parsedUrl.searchParams.get('code')?.trim() ?? ''
      if (!meta.discoverable && (!meta.inviteCode || code.toUpperCase() !== meta.inviteCode.toUpperCase())) {
        sendJson(res, 403, { ok: false, error: '此项目组为私密空间，需要有效邀请码才可探测' })
        return
      }
      sendJson(res, 200, {
        ok: true,
        project: this.workspaceManager.buildProjectCard(workspaceId, hostUrl)
      })
      return
    }

    // 以下全部路由均强制执行 Ed25519 签名验证
    const bodyText = method === 'POST' ? await readBodyText(req) : ''
    const auth = verifySignedRequest(req.headers, method, pathname, bodyText)
    if (!auth.ok) {
      sendJson(res, 401, { ok: false, error: auth.error })
      return
    }

    const { memberId, publicKeyPem } = auth.actor

    // 3. 申请加入 / 凭邀请码加入 / 公开加入
    if (method === 'POST' && subPath === 'join') {
      const meta = this.workspaceManager.getWorkspaceMeta(workspaceId)
      if (!meta || meta.kind !== 'team' || !meta.isSelfHosted) {
        sendJson(res, 404, { ok: false, error: 'Project not found on this host' })
        return
      }

      const body = (bodyText ? JSON.parse(bodyText) : {}) as {
        displayName?: string
        avatarColor?: string
        inviteCode?: string
        message?: string
      }

      const displayName = body.displayName?.trim() || memberId
      const avatarColor =
        body.avatarColor && /^#[0-9a-fA-F]{6}$/.test(body.avatarColor)
          ? body.avatarColor
          : '#38BDF8'

      const existing = meta.members.find((m) => m.memberId === memberId)
      if (existing && existing.status === 'active') {
        if (existing.publicKeyPem !== publicKeyPem) {
          sendJson(res, 403, { ok: false, error: 'Member key mismatch' })
          return
        }
        const snapshot = this.workspaceManager.buildSyncPayloadForMember(
          workspaceId,
          memberId,
          hostUrl
        )!
        const result: JoinProjectResult = {
          status: 'joined',
          message: '已是该项目组成员，已同步最新数据',
          workspaceId,
          role: existing.role,
          snapshot
        }
        sendJson(res, 200, { ok: true, result })
        return
      }

      const providedCode = body.inviteCode?.trim().toUpperCase() ?? ''
      const expectedCode = meta.inviteCode?.trim().toUpperCase() ?? ''
      const codeValid = Boolean(expectedCode && providedCode === expectedCode)

      if (meta.joinPolicy === 'invite_code' || meta.joinPolicy === 'private') {
        if (!codeValid) {
          const result: JoinProjectResult = {
            status: 'rejected',
            message: '邀请码无效或已过期，请向项目组管理员索取最新邀请码',
            workspaceId
          }
          sendJson(res, 403, { ok: false, error: result.message, result })
          return
        }
        this.workspaceManager.upsertHostMember(workspaceId, {
          memberId,
          publicKeyPem,
          displayName,
          avatarColor,
          role: 'member',
          status: 'active',
          joinMessage: body.message?.trim()
        })
        const snapshot = this.workspaceManager.buildSyncPayloadForMember(
          workspaceId,
          memberId,
          hostUrl
        )!
        this.broadcastMembers(workspaceId)
        this.options.onWorkspaceMutated?.(workspaceId)
        const result: JoinProjectResult = {
          status: 'joined',
          message: `已凭邀请码加入「${meta.name}」`,
          workspaceId,
          role: 'member',
          snapshot
        }
        sendJson(res, 200, { ok: true, result })
        return
      }

      if (meta.joinPolicy === 'open') {
        this.workspaceManager.upsertHostMember(workspaceId, {
          memberId,
          publicKeyPem,
          displayName,
          avatarColor,
          role: 'member',
          status: 'active',
          joinMessage: body.message?.trim()
        })
        const snapshot = this.workspaceManager.buildSyncPayloadForMember(
          workspaceId,
          memberId,
          hostUrl
        )!
        this.broadcastMembers(workspaceId)
        this.options.onWorkspaceMutated?.(workspaceId)
        const result: JoinProjectResult = {
          status: 'joined',
          message: `已加入项目组「${meta.name}」`,
          workspaceId,
          role: 'member',
          snapshot
        }
        sendJson(res, 200, { ok: true, result })
        return
      }

      // approval_required: 进入待审批队列
      this.workspaceManager.upsertHostMember(workspaceId, {
        memberId,
        publicKeyPem,
        displayName,
        avatarColor,
        role: 'member',
        status: 'pending',
        joinMessage: body.message?.trim()
      })
      this.broadcastMembers(workspaceId)
      this.options.onWorkspaceMutated?.(workspaceId)
      const result: JoinProjectResult = {
        status: 'pending',
        message: '已提交入组申请，等待 Owner / Admin 管理员审批',
        workspaceId
      }
      sendJson(res, 202, { ok: true, result })
      return
    }

    // 4. 以下接口仅允许已入组的 active 成员访问
    const check = this.requireActiveMember(workspaceId, memberId, publicKeyPem)
    if (!check.ok) {
      sendJson(res, check.status, { ok: false, error: check.error })
      return
    }
    const { meta, member } = check

    // 4a. 全量/增量拉取同步快照
    if (method === 'GET' && subPath === 'sync') {
      const sinceRevision = Number(parsedUrl.searchParams.get('sinceRevision') ?? 0)
      const store = this.workspaceManager.getStore(workspaceId)
      const currentRev = store.getRevision()
      if (Number.isFinite(sinceRevision) && sinceRevision >= currentRev) {
        sendJson(res, 200, {
          ok: true,
          upToDate: true,
          revision: currentRev,
          myRole: member.role
        })
        return
      }
      const snapshot = this.workspaceManager.buildSyncPayloadForMember(
        workspaceId,
        memberId,
        hostUrl
      )
      sendJson(res, 200, {
        ok: true,
        upToDate: false,
        revision: currentRev,
        snapshot
      })
      return
    }

    // 4b. SSE 实时事件流
    if (method === 'GET' && subPath === 'events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive'
      })
      const client: SseClient = { workspaceId, memberId, res }
      this.sseClients.add(client)
      this.options.onStatusChanged?.(this.getStatus())

      const store = this.workspaceManager.getStore(workspaceId)
      this.sendSseEvent(
        client,
        'connected',
        JSON.stringify({
          workspaceId,
          revision: store.getRevision(),
          yourRole: member.role
        })
      )

      req.on('close', () => {
        this.sseClients.delete(client)
        this.options.onStatusChanged?.(this.getStatus())
      })
      return
    }

    // 4c. 成员列表查询
    if (method === 'GET' && subPath === 'members') {
      const isAdmin = canApproveJoin(member.role)
      const visible = isAdmin
        ? meta.members.filter((m) => m.status !== 'removed')
        : meta.members.filter((m) => m.status === 'active')
      sendJson(res, 200, { ok: true, members: visible, myRole: member.role })
      return
    }

    // 5. 成员管理（审批/拒绝/分配角色/移除）
    const memberActionMatch = subPath.match(/^members\/([^/]+)\/(approve|reject|role|remove)$/)
    if (method === 'POST' && memberActionMatch) {
      const targetId = decodeURIComponent(memberActionMatch[1])
      const action = memberActionMatch[2]
      const body = (bodyText ? JSON.parse(bodyText) : {}) as { role?: WorkspaceRole }
      const actorInfo = { id: member.memberId, name: member.displayName }

      if (action === 'approve') {
        if (!canApproveJoin(member.role)) {
          sendJson(res, 403, { ok: false, error: '仅 Owner 或 Admin 可审批入组申请' })
          return
        }
        const initialRole: WorkspaceRole =
          body.role === 'viewer' ? 'viewer' : 'member'
        const approved = this.workspaceManager.approveHostMember(
          workspaceId,
          targetId,
          initialRole,
          actorInfo
        )
        this.broadcastMembers(workspaceId)
        this.options.onWorkspaceMutated?.(workspaceId)
        sendJson(res, 200, {
          ok: true,
          member: approved,
          members: this.workspaceManager.listMembers(workspaceId)
        })
        return
      }

      if (action === 'reject') {
        if (!canApproveJoin(member.role)) {
          sendJson(res, 403, { ok: false, error: '仅 Owner 或 Admin 可拒绝入组申请' })
          return
        }
        const ok = this.workspaceManager.rejectHostMember(workspaceId, targetId, actorInfo)
        this.broadcastMembers(workspaceId)
        this.options.onWorkspaceMutated?.(workspaceId)
        sendJson(res, 200, {
          ok,
          members: this.workspaceManager.listMembers(workspaceId)
        })
        return
      }

      if (action === 'role') {
        const target = meta.members.find((m) => m.memberId === targetId && m.status === 'active')
        if (!target) {
          sendJson(res, 404, { ok: false, error: 'Target active member not found' })
          return
        }
        const nextRole = body.role
        if (!nextRole || !canChangeMemberRole(member.role, target.role, nextRole)) {
          sendJson(res, 403, { ok: false, error: '当前角色无权执行该角色变更操作' })
          return
        }
        const updated = this.workspaceManager.setHostMemberRole(
          workspaceId,
          targetId,
          nextRole,
          actorInfo
        )
        this.broadcastMembers(workspaceId)
        this.options.onWorkspaceMutated?.(workspaceId)
        sendJson(res, 200, {
          ok: true,
          member: updated,
          members: this.workspaceManager.listMembers(workspaceId)
        })
        return
      }

      if (action === 'remove') {
        const target = meta.members.find((m) => m.memberId === targetId)
        if (!target) {
          sendJson(res, 404, { ok: false, error: 'Target member not found' })
          return
        }
        if (!canRemoveMember(member.role, target.role)) {
          sendJson(res, 403, { ok: false, error: '当前角色无权移除该成员' })
          return
        }
        const ok = this.workspaceManager.removeHostMember(workspaceId, targetId, actorInfo)
        this.broadcastMembers(workspaceId)
        this.options.onWorkspaceMutated?.(workspaceId)
        sendJson(res, 200, {
          ok,
          members: this.workspaceManager.listMembers(workspaceId)
        })
        return
      }
    }

    // 6a. 文档版本历史读取（所有 active 成员可读）
    const docVersionsMatch = subPath.match(/^documents\/([^/]+)\/versions$/)
    if (method === 'GET' && docVersionsMatch) {
      const docId = decodeURIComponent(docVersionsMatch[1])
      const store = this.workspaceManager.getStore(workspaceId)
      sendJson(res, 200, { ok: true, versions: store.getDocumentVersions(docId) })
      return
    }

    // 6b. 文档版本打标签 / 回滚（Owner / Admin）
    const docVersionActionMatch = subPath.match(/^documents\/([^/]+)\/versions\/([^/]+)\/(tag|restore)$/)
    if (method === 'POST' && docVersionActionMatch) {
      if (!canDirectWrite(member.role)) {
        sendJson(res, 403, { ok: false, error: '仅 Owner 或 Admin 可操作历史版本标签或直接回滚' })
        return
      }
      const docId = decodeURIComponent(docVersionActionMatch[1])
      const versionId = decodeURIComponent(docVersionActionMatch[2])
      const action = docVersionActionMatch[3]
      const store = this.workspaceManager.getStore(workspaceId)
      const body = bodyText ? JSON.parse(bodyText) : {}

      if (action === 'tag') {
        const version = store.tagDocumentVersion(docId, versionId, String(body.tag ?? ''))
        sendJson(res, 200, { ok: Boolean(version), version })
        return
      }
      if (action === 'restore') {
        const restored = await store.restoreDocumentVersion(docId, versionId, this.options.embedBatch)
        if (!restored) {
          sendJson(res, 404, { ok: false, error: '目标历史版本不存在' })
          return
        }
        this.options.onWorkspaceMutated?.(workspaceId)
        sendJson(res, 200, { ok: true, ...restored, revision: store.getRevision() })
        return
      }
    }

    // 6c. 工作区图片资源读取与上传（任意成员可读，非 Viewer 可上传用于编辑或 PR 附图）
    const assetGetMatch = subPath.match(/^assets\/([^/]+)$/)
    if (method === 'GET' && assetGetMatch) {
      const fileName = decodeURIComponent(assetGetMatch[1])
      const store = this.workspaceManager.getStore(workspaceId)
      const asset = store.readAsset(fileName)
      if (!asset) {
        sendJson(res, 404, { ok: false, error: 'Asset not found' })
        return
      }
      sendJson(res, 200, { ok: true, asset })
      return
    }

    if (method === 'POST' && subPath === 'assets/upload') {
      if (!canSubmitContentCr(member.role)) {
        sendJson(res, 403, { ok: false, error: '只读成员不可上传工作区图片资源' })
        return
      }
      const store = this.workspaceManager.getStore(workspaceId)
      const body = bodyText ? JSON.parse(bodyText) : {}
      const saved = store.saveAsset(
        String(body.fileName ?? 'image.png'),
        String(body.data ?? ''),
        body.mimeType ? String(body.mimeType) : undefined
      )
      sendJson(res, 200, { ok: true, asset: saved })
      return
    }

    // 6. 管理员直写接口（Owner / Admin 可远端直接写入 Host 主库，自动同步全员）
    if (method === 'POST' && subPath.startsWith('documents/')) {
      if (!canDirectWrite(member.role)) {
        sendJson(res, 403, {
          ok: false,
          error: '普通成员不可直接覆盖主库，请通过变更请求提交修订'
        })
        return
      }
      const store = this.workspaceManager.getStore(workspaceId)
      const body = bodyText ? JSON.parse(bodyText) : {}

      if (subPath === 'documents/upsert') {
        const resDoc = store.upsertDocument({
          ...body,
          authorOverride: { id: member.memberId, name: member.displayName }
        })
        this.options.onWorkspaceMutated?.(workspaceId)
        sendJson(res, 200, { ok: true, ...resDoc, revision: store.getRevision() })
        return
      }
      if (subPath === 'documents/delete') {
        const ok = store.deleteDocument(String(body.docId ?? ''))
        this.options.onWorkspaceMutated?.(workspaceId)
        sendJson(res, 200, { ok, revision: store.getRevision() })
        return
      }
      if (subPath === 'documents/move') {
        const moved = body.targetCollectionId
          ? store.moveDocumentTo(
              String(body.docId ?? ''),
              String(body.targetCollectionId),
              String(body.targetFolderPath ?? '')
            )
          : store.moveDocument(String(body.docId ?? ''), String(body.targetFolderPath ?? ''))
        this.options.onWorkspaceMutated?.(workspaceId)
        sendJson(res, 200, { ok: Boolean(moved), result: moved, revision: store.getRevision() })
        return
      }
      if (subPath === 'documents/rename') {
        const renamed = store.renameDocument(
          String(body.docId ?? ''),
          String(body.newTitle ?? ''),
          body.newFileName ? String(body.newFileName) : undefined
        )
        this.options.onWorkspaceMutated?.(workspaceId)
        sendJson(res, 200, { ok: Boolean(renamed), result: renamed, revision: store.getRevision() })
        return
      }
    }

    if (method === 'POST' && subPath.startsWith('collections/')) {
      if (!canDirectWrite(member.role)) {
        sendJson(res, 403, { ok: false, error: '仅管理员可直接管理项目组知识集' })
        return
      }
      const store = this.workspaceManager.getStore(workspaceId)
      const body = bodyText ? JSON.parse(bodyText) : {}

      if (subPath === 'collections/create') {
        const col = store.createCollection(body.name, body.description, body.mcpExposed)
        this.options.onWorkspaceMutated?.(workspaceId)
        sendJson(res, 200, { ok: true, collection: col, revision: store.getRevision() })
        return
      }
      if (subPath === 'collections/delete') {
        const deleted = store.deleteCollection(String(body.collectionId ?? ''))
        this.options.onWorkspaceMutated?.(workspaceId)
        sendJson(res, 200, { ok: deleted.deleted, ...deleted, revision: store.getRevision() })
        return
      }
    }

    if (method === 'POST' && subPath.startsWith('folders/')) {
      if (!canDirectWrite(member.role)) {
        sendJson(res, 403, { ok: false, error: '仅管理员可直接修改目录结构' })
        return
      }
      const store = this.workspaceManager.getStore(workspaceId)
      const body = bodyText ? JSON.parse(bodyText) : {}

      if (subPath === 'folders/create') {
        const collections = store.createFolder(String(body.collectionId ?? ''), String(body.folderPath ?? ''))
        this.options.onWorkspaceMutated?.(workspaceId)
        sendJson(res, 200, { ok: true, collections, revision: store.getRevision() })
        return
      }
      if (subPath === 'folders/rename') {
        const renamed = store.renameFolder(
          String(body.collectionId ?? ''),
          String(body.oldFolderPath ?? ''),
          String(body.newFolderPath ?? '')
        )
        this.options.onWorkspaceMutated?.(workspaceId)
        sendJson(res, 200, { ok: true, ...renamed, revision: store.getRevision() })
        return
      }
      if (subPath === 'folders/delete') {
        const deleted = store.deleteFolder(String(body.collectionId ?? ''), String(body.folderPath ?? ''))
        this.options.onWorkspaceMutated?.(workspaceId)
        sendJson(res, 200, { ok: true, ...deleted, revision: store.getRevision() })
        return
      }
    }

    // 7. 变更请求 (Content PR) 与 RAG 质量反馈治理接口
    if (method === 'GET' && subPath === 'change-requests') {
      sendJson(res, 200, {
        ok: true,
        list: this.workspaceManager.listChangeRequests(workspaceId)
      })
      return
    }

    if (method === 'POST' && subPath === 'change-requests') {
      const body = (bodyText ? JSON.parse(bodyText) : {}) as CreateChangeRequestInput
      const allowed =
        body.kind === 'quality_feedback'
          ? canSubmitQualityFeedback(member.role)
          : canSubmitContentCr(member.role)
      if (!allowed) {
        sendJson(res, 403, { ok: false, error: '当前角色无权提交此类变更请求' })
        return
      }
      const cr = this.workspaceManager.createHostChangeRequest(workspaceId, body, {
        id: member.memberId,
        name: member.displayName,
        role: member.role
      })
      this.broadcastChangeRequests(workspaceId)
      this.options.onChangeRequestsMutated?.(workspaceId)
      this.options.onWorkspaceMutated?.(workspaceId)
      sendJson(res, 200, {
        ok: true,
        cr,
        list: this.workspaceManager.listChangeRequests(workspaceId)
      })
      return
    }

    const crCommentMatch = subPath.match(/^change-requests\/([^/]+)\/comments$/)
    if (method === 'POST' && crCommentMatch) {
      const crId = decodeURIComponent(crCommentMatch[1])
      const body = (bodyText ? JSON.parse(bodyText) : {}) as { body?: string }
      const cr = this.workspaceManager.addHostChangeRequestComment(
        workspaceId,
        crId,
        body.body ?? '',
        { id: member.memberId, name: member.displayName, role: member.role }
      )
      this.broadcastChangeRequests(workspaceId)
      this.options.onChangeRequestsMutated?.(workspaceId)
      sendJson(res, 200, {
        ok: true,
        cr,
        list: this.workspaceManager.listChangeRequests(workspaceId)
      })
      return
    }

    const crReviewMatch = subPath.match(/^change-requests\/([^/]+)\/review$/)
    if (method === 'POST' && crReviewMatch) {
      if (!canReviewChangeRequests(member.role)) {
        sendJson(res, 403, { ok: false, error: '仅 Owner 或 Admin 可审核并合并变更请求' })
        return
      }
      const crId = decodeURIComponent(crReviewMatch[1])
      const body = (bodyText ? JSON.parse(bodyText) : {}) as ReviewChangeRequestInput
      const cr = await this.workspaceManager.reviewHostChangeRequest(
        workspaceId,
        crId,
        body,
        { id: member.memberId, name: member.displayName, role: member.role },
        this.options.embedBatch
      )
      this.broadcastChangeRequests(workspaceId)
      this.options.onChangeRequestsMutated?.(workspaceId)
      this.options.onWorkspaceMutated?.(workspaceId)
      sendJson(res, 200, {
        ok: true,
        cr,
        list: this.workspaceManager.listChangeRequests(workspaceId),
        revision: this.workspaceManager.getStore(workspaceId).getRevision()
      })
      return
    }

    sendJson(res, 404, { ok: false, error: `Unknown collab endpoint: ${subPath}` })
  }
}
