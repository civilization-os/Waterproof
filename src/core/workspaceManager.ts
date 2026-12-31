import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { IdentityManager } from './identity'
import { DEFAULT_MCP_CONFIG } from './seed'
import {
  GlobalConfigHooks,
  KnowledgeStore,
  mergeMcpConfigWithDefaults
} from './store'
import type {
  ChangeRequest,
  ChangeRequestComment,
  Collection,
  CreateChangeRequestInput,
  CreateTeamWorkspaceInput,
  McpCallLog,
  McpServerConfig,
  OpLogEntry,
  ProjectMember,
  ReviewChangeRequestInput,
  UpdateWorkspaceMetaInput,
  UserIdentity,
  WorkspaceListSnapshot,
  WorkspaceMeta,
  WorkspaceRole,
  WorkspaceSummary
} from './types'

export const PERSONAL_WORKSPACE_ID = 'personal'

interface GlobalConfigFile {
  version: number
  activeWorkspaceId: string
  mcpConfig: McpServerConfig
  mcpLogs: McpCallLog[]
}

const WORKSPACE_COLORS = [
  '#7C8CFF',
  '#34D399',
  '#F59E0B',
  '#38BDF8',
  '#EC4899',
  '#A78BFA',
  '#FB7185',
  '#2DD4BF'
]

function writeJsonAtomic(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const tmpPath = `${filePath}.${process.pid}.${Math.random().toString(36).slice(2, 7)}.tmp`
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf-8')
  fs.renameSync(tmpPath, filePath)
}

function generateInviteCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const bytes = crypto.randomBytes(8)
  let out = ''
  for (let i = 0; i < 8; i++) {
    out += alphabet[bytes[i] % alphabet.length]
  }
  return `${out.slice(0, 4)}-${out.slice(4, 8)}`
}

function guessLanHostAddress(): string {
  const interfaces = os.networkInterfaces()
  for (const entries of Object.values(interfaces)) {
    if (!entries) continue
    for (const info of entries) {
      if (info.family === 'IPv4' && !info.internal) {
        return info.address
      }
    }
  }
  return '127.0.0.1'
}

/**
 * 动态代理到当前活跃工作区的 KnowledgeStore，
 * 使 MCP Server / LlamaManager 无需修改数百行调用即可自动跟随工作区切换。
 */
export function createActiveStoreProxy(getStore: () => KnowledgeStore): KnowledgeStore {
  return new Proxy({} as KnowledgeStore, {
    get(_target, prop) {
      const current = getStore()
      const value = Reflect.get(current, prop, current)
      return typeof value === 'function' ? value.bind(current) : value
    }
  })
}

/**
 * 多工作区管理器：
 * - 管理 `<dataDir>/identity.json`（Ed25519 本地设备身份）
 * - 管理 `<dataDir>/global-config.json`（跨空间共享的 MCP/主题/模型/代理设置与活跃工作区指针）
 * - 管理 `<dataDir>/workspaces/personal/`（自动无损迁移旧 `waterproof-index.json`）及各个团队项目组 `workspaces/proj_<id>/`
 */
export class WorkspaceManager {
  private readonly dataDir: string
  private readonly workspacesRoot: string
  private readonly globalConfigPath: string
  private readonly identityManager: IdentityManager
  private readonly seedPersonalIfEmpty: boolean

  private globalConfig: GlobalConfigFile
  private metas = new Map<string, WorkspaceMeta>()
  private stores = new Map<string, KnowledgeStore>()

  constructor(dataDir: string, options: { seedIfEmpty?: boolean } = {}) {
    this.dataDir = dataDir
    this.workspacesRoot = path.join(dataDir, 'workspaces')
    this.globalConfigPath = path.join(dataDir, 'global-config.json')
    this.seedPersonalIfEmpty = options.seedIfEmpty ?? true

    fs.mkdirSync(this.workspacesRoot, { recursive: true })
    this.identityManager = new IdentityManager(dataDir)
    this.globalConfig = this.loadOrInitGlobalConfig()

    this.ensurePersonalWorkspace()
    this.discoverWorkspaces()

    if (!this.metas.has(this.globalConfig.activeWorkspaceId)) {
      this.globalConfig.activeWorkspaceId = PERSONAL_WORKSPACE_ID
      this.saveGlobalConfig()
    }
  }

  private getGlobalConfigHooks(): GlobalConfigHooks {
    return {
      getMcpConfig: () => this.globalConfig.mcpConfig,
      saveMcpConfig: (cfg) => {
        this.globalConfig.mcpConfig = cfg
        this.saveGlobalConfig()
      },
      getMcpLogs: () => this.globalConfig.mcpLogs,
      saveMcpLogs: (logs) => {
        this.globalConfig.mcpLogs = logs
        this.saveGlobalConfig()
      }
    }
  }

  private loadOrInitGlobalConfig(): GlobalConfigFile {
    if (fs.existsSync(this.globalConfigPath)) {
      try {
        const raw = fs.readFileSync(this.globalConfigPath, 'utf-8')
        const parsed = JSON.parse(raw) as Partial<GlobalConfigFile>
        return {
          version: parsed.version ?? 1,
          activeWorkspaceId: parsed.activeWorkspaceId || PERSONAL_WORKSPACE_ID,
          mcpConfig: mergeMcpConfigWithDefaults(parsed.mcpConfig),
          mcpLogs: parsed.mcpLogs ?? []
        }
      } catch {
        // 损坏时重建默认全局配置
      }
    }

    const initial: GlobalConfigFile = {
      version: 1,
      activeWorkspaceId: PERSONAL_WORKSPACE_ID,
      mcpConfig: structuredClone(DEFAULT_MCP_CONFIG),
      mcpLogs: []
    }
    writeJsonAtomic(this.globalConfigPath, initial)
    return initial
  }

  private saveGlobalConfig(): void {
    writeJsonAtomic(this.globalConfigPath, this.globalConfig)
  }

  private workspaceDir(id: string): string {
    return path.join(this.workspacesRoot, id)
  }

  private workspaceMetaPath(id: string): string {
    return path.join(this.workspaceDir(id), 'meta.json')
  }

  private buildOwnerMember(): ProjectMember {
    const id = this.identityManager.getPublicIdentity()
    const now = new Date().toISOString()
    return {
      memberId: id.id,
      publicKeyPem: id.publicKeyPem,
      displayName: id.displayName,
      avatarColor: id.avatarColor,
      role: 'owner',
      status: 'active',
      joinedAt: now,
      lastSeenAt: now
    }
  }

  private ensurePersonalWorkspace(): void {
    const personalDir = this.workspaceDir(PERSONAL_WORKSPACE_ID)
    const metaPath = this.workspaceMetaPath(PERSONAL_WORKSPACE_ID)
    fs.mkdirSync(personalDir, { recursive: true })

    // 初始化个人空间 store（若旧 waterproof-index.json 存在且 personal 未迁移，则自动无损迁移）
    const legacyFile = path.join(this.dataDir, 'waterproof-index.json')
    const store = this.openWorkspaceStore(PERSONAL_WORKSPACE_ID, {
      seedIfEmpty: this.seedPersonalIfEmpty,
      migrateFromLegacyFile: legacyFile
    })

    if (!fs.existsSync(metaPath)) {
      const now = new Date().toISOString()
      const meta: WorkspaceMeta = {
        id: PERSONAL_WORKSPACE_ID,
        kind: 'personal',
        name: '个人知识库',
        description: '本机私有知识库空间，仅当前设备可见与维护',
        color: '#7C8CFF',
        createdAt: now,
        updatedAt: now,
        revision: store.getRevision(),
        isSelfHosted: true,
        joinPolicy: 'private',
        discoverable: false,
        myRole: 'owner',
        connectionState: 'local',
        members: [this.buildOwnerMember()]
      }
      writeJsonAtomic(metaPath, meta)
      this.metas.set(PERSONAL_WORKSPACE_ID, meta)
    }
  }

  private discoverWorkspaces(): void {
    const entries = fs.readdirSync(this.workspacesRoot, { withFileTypes: true })
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const id = entry.name
      const metaPath = this.workspaceMetaPath(id)
      if (!fs.existsSync(metaPath)) continue
      try {
        const raw = fs.readFileSync(metaPath, 'utf-8')
        const meta = JSON.parse(raw) as WorkspaceMeta
        if (meta && meta.id) {
          this.metas.set(meta.id, meta)
        }
      } catch {
        // 跳过损坏元数据目录
      }
    }
  }

  private revisionListener?: (workspaceId: string, revision: number, entry: OpLogEntry) => void

  public setRevisionListener(
    listener: (workspaceId: string, revision: number, entry: OpLogEntry) => void
  ): void {
    this.revisionListener = listener
  }

  private openWorkspaceStore(
    workspaceId: string,
    opts?: {
      seedIfEmpty?: boolean
      defaultCollections?: Collection[]
      migrateFromLegacyFile?: string
    }
  ): KnowledgeStore {
    const existing = this.stores.get(workspaceId)
    if (existing) return existing

    const store = new KnowledgeStore(this.workspaceDir(workspaceId), {
      seedIfEmpty: opts?.seedIfEmpty ?? false,
      defaultCollections: opts?.defaultCollections,
      migrateFromLegacyFile: opts?.migrateFromLegacyFile,
      globalConfigHooks: this.getGlobalConfigHooks(),
      actorProvider: () => {
        const id = this.identityManager.getPublicIdentity()
        return { id: id.id, name: id.displayName }
      },
      onRevisionChanged: (revision, entry) => {
        const meta = this.metas.get(workspaceId)
        if (meta) {
          meta.revision = revision
          meta.updatedAt = new Date().toISOString()
          writeJsonAtomic(this.workspaceMetaPath(workspaceId), meta)
          if (meta.kind === 'team' && meta.isSelfHosted) {
            this.revisionListener?.(workspaceId, revision, entry)
          }
        }
      }
    })
    this.stores.set(workspaceId, store)
    return store
  }

  public getDataDir(): string {
    return this.dataDir
  }

  public getIdentity(): UserIdentity {
    return this.identityManager.getPublicIdentity()
  }

  public getIdentityManager(): IdentityManager {
    return this.identityManager
  }

  public updateIdentity(patch: { displayName?: string; avatarColor?: string }): UserIdentity {
    const updated = this.identityManager.updateProfile(patch)
    // 同步更新本机作为成员存在于各工作区元数据中的昵称/头像色
    for (const [id, meta] of this.metas.entries()) {
      let changed = false
      meta.members = meta.members.map((m) => {
        if (m.memberId === updated.id) {
          changed = true
          return {
            ...m,
            displayName: updated.displayName,
            avatarColor: updated.avatarColor,
            lastSeenAt: new Date().toISOString()
          }
        }
        return m
      })
      if (changed) {
        writeJsonAtomic(this.workspaceMetaPath(id), meta)
      }
    }
    return updated
  }

  public getActiveWorkspaceId(): string {
    return this.globalConfig.activeWorkspaceId
  }

  public getActiveWorkspaceMeta(): WorkspaceMeta {
    return (
      this.metas.get(this.globalConfig.activeWorkspaceId) ??
      this.metas.get(PERSONAL_WORKSPACE_ID)!
    )
  }

  public getWorkspaceMeta(workspaceId: string): WorkspaceMeta | undefined {
    return this.metas.get(workspaceId)
  }

  public getStore(workspaceId: string): KnowledgeStore {
    if (!this.metas.has(workspaceId)) {
      return this.openWorkspaceStore(PERSONAL_WORKSPACE_ID)
    }
    return this.openWorkspaceStore(workspaceId)
  }

  public getActiveStore(): KnowledgeStore {
    return this.getStore(this.globalConfig.activeWorkspaceId)
  }

  /**
   * 供独立 stdio MCP 进程重新读取磁盘上的活跃工作区指针与最新数据。
   */
  public reloadActiveFromDisk(): KnowledgeStore {
    this.globalConfig = this.loadOrInitGlobalConfig()
    this.discoverWorkspaces()
    const activeId = this.metas.has(this.globalConfig.activeWorkspaceId)
      ? this.globalConfig.activeWorkspaceId
      : PERSONAL_WORKSPACE_ID
    const store = this.getStore(activeId)
    store.reload()
    return store
  }

  public setActiveWorkspace(workspaceId: string): WorkspaceMeta {
    const meta = this.metas.get(workspaceId)
    if (!meta) {
      throw new Error(`Workspace not found: ${workspaceId}`)
    }
    this.globalConfig.activeWorkspaceId = workspaceId
    this.saveGlobalConfig()
    this.openWorkspaceStore(workspaceId)
    return meta
  }

  public createTeamWorkspace(input: CreateTeamWorkspaceInput): WorkspaceSummary {
    const name = input.name.trim()
    if (!name) {
      throw new Error('项目组名称不能为空')
    }

    const id = `proj_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`
    const now = new Date().toISOString()
    const color =
      input.color && /^#[0-9a-fA-F]{6}$/.test(input.color)
        ? input.color
        : WORKSPACE_COLORS[this.metas.size % WORKSPACE_COLORS.length]
    const joinPolicy = input.joinPolicy ?? 'approval_required'
    const discoverable = input.discoverable ?? joinPolicy !== 'private'
    const inviteCode = generateInviteCode()
    const collabPort = (this.globalConfig.mcpConfig.port || 3344) + 1
    const hostEndpoint = `http://${guessLanHostAddress()}:${collabPort}`

    const defaultTeamCollections: Collection[] = [
      {
        id: `col-team-general`,
        name: '团队核心文档',
        description: `${name} 项目组默认共享知识集`,
        color,
        mcpExposed: true,
        createdAt: now
      }
    ]

    const store = this.openWorkspaceStore(id, {
      seedIfEmpty: false,
      defaultCollections: defaultTeamCollections
    })

    // 写入一篇轻量欢迎指引文档，方便新建项目组后直接体验编辑/星图/RAG
    store.upsertDocument({
      collectionId: 'col-team-general',
      title: `${name} 协作说明.md`,
      path: `${name}-协作说明.md`,
      content: `# ${name} 知识库空间\n\n> 本项目组由当前桌面端创建并托管（Host 模式），底层采用目录分片 + OpLog 持久化。\n\n## 协作规范\n\n- **管理员（Owner / Admin）**：可直接维护文档、审核成员提交的变更请求、分配角色并处理 [[RAG 质量反馈]]。\n- **普通成员（Member）**：可浏览检索、提交文档新增/修订请求，或在检索结果页一键反馈效果不佳的查询现场。\n\n## 快速开始\n\n1. 在左侧「知识集」导入团队规范、架构文档或接口手册。\n2. 在「成员与权限」中调整局域网可见性、准入策略或复制邀请码。\n`
    })

    const meta: WorkspaceMeta = {
      id,
      kind: 'team',
      name,
      description: input.description?.trim() || '局域网协同维护的团队项目组知识库',
      color,
      createdAt: now,
      updatedAt: now,
      revision: store.getRevision(),
      isSelfHosted: true,
      hostEndpoint,
      joinPolicy,
      discoverable,
      inviteCode,
      myRole: 'owner',
      connectionState: 'hosting',
      members: [this.buildOwnerMember()]
    }

    writeJsonAtomic(this.workspaceMetaPath(id), meta)
    this.metas.set(id, meta)
    this.setActiveWorkspace(id)
    return this.buildSummary(meta)
  }

  public updateWorkspaceMeta(
    workspaceId: string,
    patch: UpdateWorkspaceMetaInput
  ): WorkspaceMeta {
    const meta = this.metas.get(workspaceId)
    if (!meta) {
      throw new Error(`Workspace not found: ${workspaceId}`)
    }
    if (patch.name?.trim()) {
      meta.name = patch.name.trim().slice(0, 60)
    }
    if (patch.description !== undefined) {
      meta.description = patch.description.trim().slice(0, 240)
    }
    if (patch.color && /^#[0-9a-fA-F]{6}$/.test(patch.color)) {
      meta.color = patch.color
    }
    if (meta.kind === 'team') {
      if (patch.joinPolicy) meta.joinPolicy = patch.joinPolicy
      if (patch.discoverable !== undefined) meta.discoverable = patch.discoverable
      if (patch.regenerateInviteCode) meta.inviteCode = generateInviteCode()
    }
    meta.updatedAt = new Date().toISOString()
    writeJsonAtomic(this.workspaceMetaPath(workspaceId), meta)
    return meta
  }

  public deleteTeamWorkspace(workspaceId: string): boolean {
    if (workspaceId === PERSONAL_WORKSPACE_ID) {
      return false
    }
    const meta = this.metas.get(workspaceId)
    if (!meta) return false

    this.metas.delete(workspaceId)
    this.stores.delete(workspaceId)
    fs.rmSync(this.workspaceDir(workspaceId), { recursive: true, force: true })

    if (this.globalConfig.activeWorkspaceId === workspaceId) {
      this.globalConfig.activeWorkspaceId = PERSONAL_WORKSPACE_ID
      this.saveGlobalConfig()
    }
    return true
  }

  public listMembers(workspaceId?: string): ProjectMember[] {
    const id = workspaceId ?? this.globalConfig.activeWorkspaceId
    const meta = this.metas.get(id)
    return meta ? structuredClone(meta.members) : []
  }

  public getOpLog(workspaceId?: string, limit = 60): OpLogEntry[] {
    const id = workspaceId ?? this.globalConfig.activeWorkspaceId
    return this.getStore(id).getOpLog(limit)
  }

  private buildSummary(meta: WorkspaceMeta): WorkspaceSummary {
    const store = this.openWorkspaceStore(meta.id)
    const crs = meta.kind === 'team' ? this.listChangeRequests(meta.id) : []
    const pendingCrCount = crs.filter(
      (c) => c.status === 'open' || c.status === 'changes_requested'
    ).length
    return {
      id: meta.id,
      kind: meta.kind,
      name: meta.name,
      description: meta.description,
      color: meta.color,
      myRole: meta.myRole,
      joinPolicy: meta.joinPolicy,
      discoverable: meta.discoverable,
      inviteCode: meta.inviteCode,
      isSelfHosted: meta.isSelfHosted,
      hostEndpoint: meta.hostEndpoint,
      connectionState: meta.connectionState,
      revision: store.getRevision(),
      docCount: store.getDocuments().length,
      collectionCount: store.getCollections().length,
      memberCount: meta.members.filter((m) => m.status === 'active').length,
      pendingMemberCount: meta.members.filter((m) => m.status === 'pending').length,
      pendingCrCount,
      updatedAt: meta.updatedAt
    }
  }

  public getLanAddress(): string {
    return guessLanHostAddress()
  }

  public syncSelfHostedEndpoints(hostUrl: string): void {
    for (const [id, meta] of this.metas.entries()) {
      if (meta.kind === 'team' && meta.isSelfHosted && meta.hostEndpoint !== hostUrl) {
        meta.hostEndpoint = hostUrl
        writeJsonAtomic(this.workspaceMetaPath(id), meta)
      }
    }
  }

  public listDiscoverableBeacons(hostUrl: string): import('./types').DiscoveredProjectBeacon[] {
    const identity = this.identityManager.getPublicIdentity()
    const now = new Date().toISOString()
    const result: import('./types').DiscoveredProjectBeacon[] = []
    for (const meta of this.metas.values()) {
      if (meta.kind !== 'team' || !meta.isSelfHosted || !meta.discoverable) continue
      const store = this.openWorkspaceStore(meta.id)
      result.push({
        workspaceId: meta.id,
        name: meta.name,
        description: meta.description,
        color: meta.color,
        hostUrl,
        hostMemberId: identity.id,
        hostDisplayName: identity.displayName,
        joinPolicy: meta.joinPolicy,
        memberCount: meta.members.filter((m) => m.status === 'active').length,
        docCount: store.getDocuments().length,
        revision: store.getRevision(),
        lastSeenAt: now,
        source: 'lan'
      })
    }
    return result
  }

  public buildProjectCard(
    workspaceId: string,
    hostUrl: string
  ): import('./types').DiscoveredProjectBeacon | null {
    const meta = this.metas.get(workspaceId)
    if (!meta || meta.kind !== 'team' || !meta.isSelfHosted) return null
    const identity = this.identityManager.getPublicIdentity()
    const store = this.openWorkspaceStore(meta.id)
    return {
      workspaceId: meta.id,
      name: meta.name,
      description: meta.description,
      color: meta.color,
      hostUrl,
      hostMemberId: identity.id,
      hostDisplayName: identity.displayName,
      joinPolicy: meta.joinPolicy,
      memberCount: meta.members.filter((m) => m.status === 'active').length,
      docCount: store.getDocuments().length,
      revision: store.getRevision(),
      lastSeenAt: new Date().toISOString(),
      source: 'direct'
    }
  }

  public getMember(workspaceId: string, memberId: string): ProjectMember | undefined {
    return this.metas.get(workspaceId)?.members.find((m) => m.memberId === memberId)
  }

  public buildSyncPayloadForMember(
    workspaceId: string,
    memberId: string,
    hostUrl: string
  ): import('./types').RemoteSyncPayload | null {
    const meta = this.metas.get(workspaceId)
    if (!meta || meta.kind !== 'team' || !meta.isSelfHosted) return null
    const member = meta.members.find((m) => m.memberId === memberId && m.status === 'active')
    if (!member) return null

    const store = this.openWorkspaceStore(workspaceId)
    const isAdmin = member.role === 'owner' || member.role === 'admin'
    const visibleMembers = isAdmin
      ? meta.members.filter((m) => m.status !== 'removed')
      : meta.members.filter((m) => m.status === 'active')

    return {
      workspace: {
        id: meta.id,
        name: meta.name,
        description: meta.description,
        color: meta.color,
        joinPolicy: meta.joinPolicy,
        discoverable: meta.discoverable,
        hostEndpoint: hostUrl,
        createdAt: meta.createdAt,
        updatedAt: meta.updatedAt
      },
      revision: store.getRevision(),
      myRole: member.role,
      members: structuredClone(visibleMembers),
      collections: structuredClone(store.getCollections()),
      documents: structuredClone(store.getDocuments()),
      ragProfile: structuredClone(store.getRagProfile()),
      oplog: store.getOpLog(80),
      changeRequests: this.listChangeRequests(workspaceId)
    }
  }

  public upsertHostMember(
    workspaceId: string,
    member: Omit<ProjectMember, 'joinedAt' | 'lastSeenAt'>
  ): ProjectMember {
    const meta = this.metas.get(workspaceId)
    if (!meta || !meta.isSelfHosted) {
      throw new Error(`Hosted workspace not found: ${workspaceId}`)
    }
    const now = new Date().toISOString()
    const existing = meta.members.find((m) => m.memberId === member.memberId)
    let saved: ProjectMember
    if (existing) {
      saved = {
        ...existing,
        displayName: member.displayName,
        avatarColor: member.avatarColor,
        publicKeyPem: member.publicKeyPem,
        role: existing.status === 'active' ? existing.role : member.role,
        status: existing.status === 'active' ? 'active' : member.status,
        joinMessage: member.joinMessage ?? existing.joinMessage,
        lastSeenAt: now
      }
      meta.members = meta.members.map((m) => (m.memberId === member.memberId ? saved : m))
    } else {
      saved = {
        ...member,
        joinedAt: now,
        lastSeenAt: now
      }
      meta.members.push(saved)
    }
    meta.updatedAt = now
    writeJsonAtomic(this.workspaceMetaPath(workspaceId), meta)

    const store = this.openWorkspaceStore(workspaceId)
    store.recordOpLog(
      saved.status === 'active' ? 'member.join' : 'member.request',
      saved.status === 'active'
        ? `${saved.displayName} 加入项目组 (${saved.role})`
        : `${saved.displayName} 申请加入项目组`,
      saved.memberId,
      { id: saved.memberId, name: saved.displayName }
    )
    return saved
  }

  public approveHostMember(
    workspaceId: string,
    memberId: string,
    role: import('./types').WorkspaceRole = 'member',
    actor?: { id: string; name: string }
  ): ProjectMember {
    const meta = this.metas.get(workspaceId)
    if (!meta || !meta.isSelfHosted) throw new Error('Workspace is not self-hosted')
    const target = meta.members.find((m) => m.memberId === memberId)
    if (!target) throw new Error(`Member not found: ${memberId}`)
    const safeRole = role === 'owner' ? 'member' : role
    const now = new Date().toISOString()
    target.status = 'active'
    target.role = safeRole
    target.lastSeenAt = now
    meta.updatedAt = now
    writeJsonAtomic(this.workspaceMetaPath(workspaceId), meta)

    this.openWorkspaceStore(workspaceId).recordOpLog(
      'member.join',
      `批准 ${target.displayName} 加入项目组 (${safeRole})`,
      memberId,
      actor
    )
    return structuredClone(target)
  }

  public rejectHostMember(
    workspaceId: string,
    memberId: string,
    actor?: { id: string; name: string }
  ): boolean {
    const meta = this.metas.get(workspaceId)
    if (!meta || !meta.isSelfHosted) return false
    const target = meta.members.find((m) => m.memberId === memberId && m.status === 'pending')
    if (!target) return false
    meta.members = meta.members.filter((m) => m.memberId !== memberId)
    meta.updatedAt = new Date().toISOString()
    writeJsonAtomic(this.workspaceMetaPath(workspaceId), meta)
    this.openWorkspaceStore(workspaceId).recordOpLog(
      'member.reject',
      `拒绝 ${target.displayName} 的入组申请`,
      memberId,
      actor
    )
    return true
  }

  public setHostMemberRole(
    workspaceId: string,
    memberId: string,
    role: import('./types').WorkspaceRole,
    actor?: { id: string; name: string }
  ): ProjectMember {
    const meta = this.metas.get(workspaceId)
    if (!meta || !meta.isSelfHosted) throw new Error('Workspace is not self-hosted')
    const target = meta.members.find((m) => m.memberId === memberId && m.status === 'active')
    if (!target) throw new Error(`Active member not found: ${memberId}`)
    if (target.role === 'owner' || role === 'owner') {
      throw new Error('不可通过角色变更修改 Owner 所有权')
    }
    const prevRole = target.role
    target.role = role
    target.lastSeenAt = new Date().toISOString()
    meta.updatedAt = new Date().toISOString()
    writeJsonAtomic(this.workspaceMetaPath(workspaceId), meta)
    this.openWorkspaceStore(workspaceId).recordOpLog(
      'member.role_change',
      `调整 ${target.displayName} 角色：${prevRole} → ${role}`,
      memberId,
      actor
    )
    return structuredClone(target)
  }

  public removeHostMember(
    workspaceId: string,
    memberId: string,
    actor?: { id: string; name: string }
  ): boolean {
    const meta = this.metas.get(workspaceId)
    if (!meta || !meta.isSelfHosted) return false
    const target = meta.members.find((m) => m.memberId === memberId)
    if (!target || target.role === 'owner') return false
    meta.members = meta.members.filter((m) => m.memberId !== memberId)
    meta.updatedAt = new Date().toISOString()
    writeJsonAtomic(this.workspaceMetaPath(workspaceId), meta)
    this.openWorkspaceStore(workspaceId).recordOpLog(
      'member.remove',
      `移除成员 ${target.displayName}`,
      memberId,
      actor
    )
    return true
  }

  /**
   * 成员端加入远端项目组后，在本地创建/刷新隔离的镜像分片目录。
   */
  public async attachRemoteWorkspace(
    payload: import('./types').RemoteSyncPayload,
    embedBatch?: (texts: string[]) => Promise<{ vectors: number[][]; modelId: string } | null>
  ): Promise<WorkspaceSummary> {
    const id = payload.workspace.id
    const now = new Date().toISOString()
    const meta: WorkspaceMeta = {
      id,
      kind: 'team',
      name: payload.workspace.name,
      description: payload.workspace.description,
      color: payload.workspace.color,
      createdAt: payload.workspace.createdAt || now,
      updatedAt: payload.workspace.updatedAt || now,
      revision: payload.revision,
      isSelfHosted: false,
      hostEndpoint: payload.workspace.hostEndpoint,
      joinPolicy: payload.workspace.joinPolicy,
      discoverable: payload.workspace.discoverable,
      myRole: payload.myRole,
      connectionState: 'synced',
      members: structuredClone(payload.members)
    }

    fs.mkdirSync(this.workspaceDir(id), { recursive: true })
    writeJsonAtomic(this.workspaceMetaPath(id), meta)
    this.metas.set(id, meta)

    const store = this.openWorkspaceStore(id, {
      seedIfEmpty: false,
      defaultCollections: payload.collections
    })
    await store.applyRemoteSnapshot(
      {
        revision: payload.revision,
        collections: payload.collections,
        documents: payload.documents,
        ragProfile: payload.ragProfile,
        oplog: payload.oplog
      },
      embedBatch
    )

    if (payload.changeRequests) {
      this.replaceRemoteChangeRequests(id, payload.changeRequests)
    }

    this.setActiveWorkspace(id)
    return this.buildSummary(meta)
  }

  public async applyRemoteSyncSnapshot(
    workspaceId: string,
    payload: import('./types').RemoteSyncPayload,
    embedBatch?: (texts: string[]) => Promise<{ vectors: number[][]; modelId: string } | null>
  ): Promise<{ changedDocs: number; removedDocs: number; revision: number }> {
    const meta = this.metas.get(workspaceId)
    if (!meta || meta.isSelfHosted) {
      return { changedDocs: 0, removedDocs: 0, revision: 0 }
    }

    meta.name = payload.workspace.name
    meta.description = payload.workspace.description
    meta.color = payload.workspace.color
    meta.joinPolicy = payload.workspace.joinPolicy
    meta.discoverable = payload.workspace.discoverable
    meta.hostEndpoint = payload.workspace.hostEndpoint
    meta.myRole = payload.myRole
    meta.members = structuredClone(payload.members)
    meta.revision = payload.revision
    meta.updatedAt = payload.workspace.updatedAt || new Date().toISOString()
    meta.connectionState = 'synced'
    writeJsonAtomic(this.workspaceMetaPath(workspaceId), meta)

    if (payload.changeRequests) {
      this.replaceRemoteChangeRequests(workspaceId, payload.changeRequests)
    }

    const store = this.openWorkspaceStore(workspaceId)
    return store.applyRemoteSnapshot(
      {
        revision: payload.revision,
        collections: payload.collections,
        documents: payload.documents,
        ragProfile: payload.ragProfile,
        oplog: payload.oplog
      },
      embedBatch
    )
  }

  // ==================== 分片式变更请求与 RAG 质量反馈治理 ====================

  private changeRequestsDir(workspaceId: string): string {
    return path.join(this.workspaceDir(workspaceId), 'change-requests')
  }

  private changeRequestPath(workspaceId: string, crId: string): string {
    const safe = crId.replace(/[^a-zA-Z0-9._-]/g, '_')
    return path.join(this.changeRequestsDir(workspaceId), `${safe}.json`)
  }

  public listChangeRequests(workspaceId?: string): ChangeRequest[] {
    const id = workspaceId ?? this.globalConfig.activeWorkspaceId
    const dir = this.changeRequestsDir(id)
    if (!fs.existsSync(dir)) return []
    const items: ChangeRequest[] = []
    for (const file of fs.readdirSync(dir)) {
      if (!file.endsWith('.json')) continue
      try {
        const raw = fs.readFileSync(path.join(dir, file), 'utf-8')
        const parsed = JSON.parse(raw) as ChangeRequest
        if (parsed && parsed.id) items.push(parsed)
      } catch {
        // 忽略损坏的变更单分片
      }
    }
    return items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }

  public getChangeRequest(workspaceId: string, crId: string): ChangeRequest | undefined {
    const filePath = this.changeRequestPath(workspaceId, crId)
    if (!fs.existsSync(filePath)) return undefined
    try {
      return JSON.parse(fs.readFileSync(filePath, 'utf-8')) as ChangeRequest
    } catch {
      return undefined
    }
  }

  public replaceRemoteChangeRequests(workspaceId: string, list: ChangeRequest[]): void {
    const dir = this.changeRequestsDir(workspaceId)
    fs.mkdirSync(dir, { recursive: true })
    const keepFiles = new Set<string>()
    for (const cr of list) {
      const target = this.changeRequestPath(workspaceId, cr.id)
      keepFiles.add(path.basename(target))
      writeJsonAtomic(target, cr)
    }
    for (const file of fs.readdirSync(dir)) {
      if (file.endsWith('.json') && !keepFiles.has(file)) {
        fs.unlinkSync(path.join(dir, file))
      }
    }
  }

  public createHostChangeRequest(
    workspaceId: string,
    input: CreateChangeRequestInput,
    actor: { id: string; name: string; role: WorkspaceRole }
  ): ChangeRequest {
    const meta = this.metas.get(workspaceId)
    if (!meta || !meta.isSelfHosted) {
      throw new Error('仅可在托管项目组主机上创建权威变更请求')
    }
    const title = input.title.trim()
    if (!title) throw new Error('变更请求标题不能为空')

    const store = this.openWorkspaceStore(workspaceId)
    const now = new Date().toISOString()

    // 对内容变更自动补全 beforeContent（便于审阅 Diff）
    const normalizedOps = input.operations?.map((op) => {
      if (op.type === 'upsert_document') {
        const existing =
          (op.docId && store.getDocumentById(op.docId)) ||
          store
            .getDocuments(op.collectionId)
            .find((d) => d.path === op.path.replace(/\\/g, '/'))
        return {
          ...op,
          docId: op.docId ?? existing?.id,
          beforeContent: op.beforeContent ?? existing?.content ?? ''
        }
      }
      const existing = store.getDocumentById(op.docId)
      return {
        ...op,
        beforeContent: op.beforeContent ?? existing?.content ?? ''
      }
    })

    const cr: ChangeRequest = {
      id: `cr-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
      workspaceId,
      kind: input.kind,
      status: 'open',
      title: title.slice(0, 120),
      description: input.description?.trim().slice(0, 2000) ?? '',
      authorId: actor.id,
      authorName: actor.name,
      authorRole: actor.role,
      baseRevision: input.baseRevision ?? store.getRevision(),
      operations: normalizedOps,
      qualitySnapshot: input.qualitySnapshot,
      comments: [],
      createdAt: now,
      updatedAt: now
    }

    fs.mkdirSync(this.changeRequestsDir(workspaceId), { recursive: true })
    writeJsonAtomic(this.changeRequestPath(workspaceId, cr.id), cr)

    store.recordOpLog(
      'cr.create',
      `${cr.kind === 'content_change' ? '提交内容变更 PR' : '提交 RAG 效果反馈'}：${cr.title}`,
      cr.id,
      { id: actor.id, name: actor.name }
    )
    return cr
  }

  public addHostChangeRequestComment(
    workspaceId: string,
    crId: string,
    body: string,
    actor: { id: string; name: string; role: WorkspaceRole }
  ): ChangeRequest {
    const cr = this.getChangeRequest(workspaceId, crId)
    if (!cr) throw new Error(`Change request not found: ${crId}`)
    const trimmed = body.trim()
    if (!trimmed) throw new Error('评论内容不能为空')

    const comment: ChangeRequestComment = {
      id: `cmt-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
      authorId: actor.id,
      authorName: actor.name,
      authorRole: actor.role,
      body: trimmed.slice(0, 2000),
      createdAt: new Date().toISOString()
    }
    cr.comments.push(comment)
    cr.updatedAt = comment.createdAt
    writeJsonAtomic(this.changeRequestPath(workspaceId, cr.id), cr)
    return cr
  }

  public async reviewHostChangeRequest(
    workspaceId: string,
    crId: string,
    input: ReviewChangeRequestInput,
    actor: { id: string; name: string; role: WorkspaceRole },
    embedBatch?: (texts: string[]) => Promise<{ vectors: number[][]; modelId: string } | null>
  ): Promise<ChangeRequest> {
    const meta = this.metas.get(workspaceId)
    if (!meta || !meta.isSelfHosted) {
      throw new Error('仅可在托管主机上审核变更请求')
    }
    const cr = this.getChangeRequest(workspaceId, crId)
    if (!cr) throw new Error(`Change request not found: ${crId}`)
    if (cr.status === 'merged' || cr.status === 'rejected') {
      throw new Error('该变更请求已归档，不可重复审核')
    }

    const store = this.openWorkspaceStore(workspaceId)
    const now = new Date().toISOString()
    const note = input.note?.trim()

    if (note) {
      cr.comments.push({
        id: `cmt-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
        authorId: actor.id,
        authorName: actor.name,
        authorRole: actor.role,
        body: note,
        createdAt: now
      })
    }

    cr.reviewerId = actor.id
    cr.reviewerName = actor.name
    cr.resolutionNote = note
    cr.updatedAt = now

    if (input.action === 'merge') {
      if (cr.kind === 'content_change' && cr.operations && cr.operations.length > 0) {
        const upserts = cr.operations.filter((o) => o.type === 'upsert_document')
        const deletes = cr.operations.filter((o) => o.type === 'delete_document')

        if (upserts.length > 0) {
          await store.batchUpsertDocumentsAsync(
            upserts.map((op) => ({
              id: op.docId,
              collectionId: op.collectionId,
              title: op.title,
              path: op.path,
              content: op.afterContent,
              versionSource: 'pr_merge',
              versionSummary: `合并 PR：${cr.title}`,
              authorOverride: { id: cr.authorId, name: cr.authorName }
            })),
            embedBatch
          )
        }
        for (const del of deletes) {
          store.deleteDocument(del.docId)
        }
      }
      cr.status = 'merged'
      cr.mergedRevision = store.getRevision()
      writeJsonAtomic(this.changeRequestPath(workspaceId, cr.id), cr)
      store.recordOpLog(
        'cr.merge',
        `批准合并变更 PR「${cr.title}」`,
        cr.id,
        { id: actor.id, name: actor.name }
      )
      return cr
    }

    if (input.action === 'resolve') {
      cr.status = 'merged'
      cr.mergedRevision = store.getRevision()
      writeJsonAtomic(this.changeRequestPath(workspaceId, cr.id), cr)
      store.recordOpLog(
        'cr.merge',
        `标记质量反馈已解决「${cr.title}」`,
        cr.id,
        { id: actor.id, name: actor.name }
      )
      return cr
    }

    if (input.action === 'request_changes') {
      cr.status = 'changes_requested'
      writeJsonAtomic(this.changeRequestPath(workspaceId, cr.id), cr)
      return cr
    }

    cr.status = 'rejected'
    writeJsonAtomic(this.changeRequestPath(workspaceId, cr.id), cr)
    store.recordOpLog(
      'cr.reject',
      `驳回变更请求「${cr.title}」`,
      cr.id,
      { id: actor.id, name: actor.name }
    )
    return cr
  }

  public updateRemoteMembersAndRole(
    workspaceId: string,
    members: ProjectMember[],
    myRole?: import('./types').WorkspaceRole
  ): void {
    const meta = this.metas.get(workspaceId)
    if (!meta || meta.isSelfHosted) return
    meta.members = structuredClone(members)
    if (myRole) meta.myRole = myRole
    meta.updatedAt = new Date().toISOString()
    writeJsonAtomic(this.workspaceMetaPath(workspaceId), meta)
  }

  public setWorkspaceConnectionState(
    workspaceId: string,
    state: import('./types').WorkspaceConnectionState
  ): void {
    const meta = this.metas.get(workspaceId)
    if (!meta) return
    if (meta.connectionState === state) return
    meta.connectionState = state
    writeJsonAtomic(this.workspaceMetaPath(workspaceId), meta)
  }

  public listRemoteWorkspaces(): WorkspaceMeta[] {
    return Array.from(this.metas.values()).filter(
      (m) => m.kind === 'team' && !m.isSelfHosted && Boolean(m.hostEndpoint)
    )
  }

  public getWorkspaceListSnapshot(): WorkspaceListSnapshot {
    const list = Array.from(this.metas.values())
      .sort((a, b) => {
        if (a.id === PERSONAL_WORKSPACE_ID) return -1
        if (b.id === PERSONAL_WORKSPACE_ID) return 1
        return a.createdAt.localeCompare(b.createdAt)
      })
      .map((m) => this.buildSummary(m))

    return {
      activeWorkspaceId: this.globalConfig.activeWorkspaceId,
      identity: this.identityManager.getPublicIdentity(),
      workspaces: list
    }
  }
}
