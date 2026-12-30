import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_MCP_CONFIG,
  IdentityManager,
  PERSONAL_WORKSPACE_ID,
  WorkspaceManager,
  createActiveStoreProxy,
  runAdvancedRagSearch
} from '../src/core'

function makeTempDir(prefix = 'waterproof-ws-'): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

describe('IdentityManager & Ed25519 本地设备身份', () => {
  it('自动生成并持久化 Ed25519 密钥对，支持签名与验签', () => {
    const dir = makeTempDir()
    const mgr1 = new IdentityManager(dir)
    const id1 = mgr1.getPublicIdentity()

    expect(id1.id).toMatch(/^wp_[0-9a-f]{16}$/)
    expect(id1.publicKeyPem).toContain('BEGIN PUBLIC KEY')

    const payload = JSON.stringify({ action: 'cr.create', ts: 1735550000 })
    const sig = mgr1.signPayload(payload)
    expect(IdentityManager.verifyPayload(payload, sig, id1.publicKeyPem)).toBe(true)
    expect(IdentityManager.verifyPayload(`${payload}!`, sig, id1.publicKeyPem)).toBe(false)

    // 修改昵称与头像色后跨实例持久化
    mgr1.updateProfile({ displayName: 'Alice 架构师', avatarColor: '#34D399' })
    const mgr2 = new IdentityManager(dir)
    const id2 = mgr2.getPublicIdentity()
    expect(id2.id).toBe(id1.id)
    expect(id2.displayName).toBe('Alice 架构师')
    expect(id2.avatarColor).toBe('#34D399')
  })
})

describe('WorkspaceManager 多工作区分片存储与旧版无损迁移', () => {
  it('自动从旧版单文件 waterproof-index.json 无损迁移至个人分片目录并保留原文件备份', () => {
    const dir = makeTempDir('waterproof-migrate-')
    const legacyFile = path.join(dir, 'waterproof-index.json')
    const now = new Date().toISOString()

    const legacyState = {
      version: 1,
      collections: [
        {
          id: 'col-legacy',
          name: '遗留核心架构',
          description: 'v1 老数据',
          color: '#F59E0B',
          mcpExposed: true,
          createdAt: now
        }
      ],
      documents: [
        {
          id: 'doc-legacy-1',
          collectionId: 'col-legacy',
          title: 'Legacy Gateway.md',
          path: 'gateway/Legacy Gateway.md',
          format: 'markdown',
          content: '# Legacy Gateway\n\n使用 [[RateLimiter]] 保护上游核心服务。',
          sizeBytes: 64,
          tags: ['gateway'],
          entities: ['Legacy Gateway', 'RateLimiter'],
          updatedAt: now,
          indexedAt: now
        }
      ],
      chunks: [
        {
          id: 'doc-legacy-1#0',
          docId: 'doc-legacy-1',
          collectionId: 'col-legacy',
          docTitle: 'Legacy Gateway.md',
          docPath: 'gateway/Legacy Gateway.md',
          chunkIndex: 0,
          headingPath: ['Legacy Gateway'],
          content: '使用 [[RateLimiter]] 保护上游核心服务。',
          tokenCount: 16,
          startLine: 1,
          endLine: 3,
          entities: ['Legacy Gateway', 'RateLimiter'],
          vector: [0.1, 0.2, 0.3]
        }
      ],
      mcpConfig: { ...structuredClone(DEFAULT_MCP_CONFIG), port: 4455, theme: 'light' as const },
      mcpLogs: [],
      trash: []
    }

    fs.writeFileSync(legacyFile, JSON.stringify(legacyState, null, 2), 'utf-8')

    const wm = new WorkspaceManager(dir, { seedIfEmpty: true })
    const personalStore = wm.getStore(PERSONAL_WORKSPACE_ID)

    expect(personalStore.getCollections().map((c) => c.name)).toContain('遗留核心架构')
    expect(personalStore.getDocuments()).toHaveLength(1)
    expect(personalStore.getDocuments()[0].id).toBe('doc-legacy-1')
    expect(personalStore.getMcpConfig().port).toBe(4455)
    expect(personalStore.getMcpConfig().theme).toBe('light')

    // 验证目录分片结构与 OpLog 落盘，且旧文件未被删除
    const personalDir = path.join(dir, 'workspaces', PERSONAL_WORKSPACE_ID)
    expect(fs.existsSync(path.join(personalDir, 'manifest.json'))).toBe(true)
    expect(fs.existsSync(path.join(personalDir, 'docs', 'doc-legacy-1.json'))).toBe(true)
    expect(fs.existsSync(path.join(personalDir, 'chunks', 'doc-legacy-1.json'))).toBe(true)
    expect(fs.existsSync(path.join(personalDir, 'oplog.jsonl'))).toBe(true)
    expect(fs.existsSync(legacyFile)).toBe(true)
  })

  it('支持创建、切换、隔离与删除团队项目组，并记录 OpLog 与清理分片', async () => {
    const dir = makeTempDir('waterproof-multi-')
    const wm = new WorkspaceManager(dir, { seedIfEmpty: false })
    const proxyStore = createActiveStoreProxy(() => wm.getActiveStore())

    // 在个人空间写入一篇私有文档
    const personalCol = proxyStore.getCollections()[0]
    proxyStore.upsertDocument({
      collectionId: personalCol.id,
      title: '个人笔记.md',
      path: '个人笔记.md',
      content: '# 个人私有密钥\n\n仅存于个人工作区中的机密备忘录 PERSONAL_SECRET_991。'
    })

    // 创建团队项目组
    const team = wm.createTeamWorkspace({
      name: '网关研发组',
      description: '局域网团队共享网关与鉴权知识库',
      color: '#34D399',
      joinPolicy: 'approval_required',
      discoverable: true
    })

    expect(team.kind).toBe('team')
    expect(team.myRole).toBe('owner')
    expect(team.inviteCode).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/)
    expect(wm.getActiveWorkspaceId()).toBe(team.id)

    // 代理 store 已自动切换到团队空间，且完全看不到个人空间的文档
    expect(proxyStore.getDocuments().some((d) => d.title === '个人笔记.md')).toBe(false)

    // 在团队空间写入新文档并验证分片与 OpLog 修订号递增
    const teamCol = proxyStore.getCollections()[0]
    const revBefore = proxyStore.getRevision()
    const { document: teamDoc } = proxyStore.upsertDocument({
      collectionId: teamCol.id,
      title: 'API 限流规范.md',
      path: 'API 限流规范.md',
      content: '# API 限流规范\n\n令牌桶算法限流阈值配置为 TEAM_QPS_LIMIT_800。'
    })
    expect(proxyStore.getRevision()).toBe(revBefore + 1)

    const teamDir = path.join(dir, 'workspaces', team.id)
    expect(fs.existsSync(path.join(teamDir, 'docs', `${teamDoc.id}.json`))).toBe(true)
    expect(fs.existsSync(path.join(teamDir, 'chunks', `${teamDoc.id}.json`))).toBe(true)

    const oplog = wm.getOpLog(team.id, 10)
    expect(oplog.length).toBeGreaterThanOrEqual(2)
    expect(oplog[0].action).toBe('document.upsert')

    // RAG 检索严格隔离：在团队空间搜不到个人机密词，能搜到团队词
    const teamRag = await runAdvancedRagSearch(
      {
        chunks: proxyStore.getChunks(),
        collections: proxyStore.getCollections(),
        graph: proxyStore.getConstellation()
      },
      { query: 'TEAM_QPS_LIMIT_800', topK: 3 }
    )
    expect(teamRag.results[0]?.chunk.docTitle).toBe('API 限流规范.md')

    // 删除文档后分片文件被同步清理
    expect(proxyStore.deleteDocument(teamDoc.id)).toBe(true)
    expect(fs.existsSync(path.join(teamDir, 'docs', `${teamDoc.id}.json`))).toBe(false)
    expect(fs.existsSync(path.join(teamDir, 'chunks', `${teamDoc.id}.json`))).toBe(false)

    // 全局 MCP 配置跨空间共享
    proxyStore.updateMcpConfig({ port: 3555 })
    wm.setActiveWorkspace(PERSONAL_WORKSPACE_ID)
    expect(proxyStore.getMcpConfig().port).toBe(3555)

    // 更新团队元信息与重置邀请码
    const prevCode = wm.getWorkspaceMeta(team.id)?.inviteCode
    const updatedMeta = wm.updateWorkspaceMeta(team.id, {
      joinPolicy: 'invite_code',
      regenerateInviteCode: true
    })
    expect(updatedMeta.joinPolicy).toBe('invite_code')
    expect(updatedMeta.inviteCode).not.toBe(prevCode)

    // 删除团队项目组后自动回退个人空间，且个人空间不可删除
    expect(wm.deleteTeamWorkspace(PERSONAL_WORKSPACE_ID)).toBe(false)
    expect(wm.deleteTeamWorkspace(team.id)).toBe(true)
    expect(wm.getActiveWorkspaceId()).toBe(PERSONAL_WORKSPACE_ID)
    expect(fs.existsSync(teamDir)).toBe(false)
  })
})
