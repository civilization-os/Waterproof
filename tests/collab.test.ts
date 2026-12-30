import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { WorkspaceManager } from '../src/core'
import {
  CollabHostServer,
  CollabSyncClient,
  buildSignedHeaders,
  canChangeMemberRole,
  canDirectWrite,
  canRemoveMember,
  parseDirectConnectTarget,
  verifySignedRequest
} from '../src/collab'

function makeTempDir(prefix = 'waterproof-collab-'): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

async function waitFor(
  predicate: () => boolean,
  timeoutMs = 3000,
  intervalMs = 40
): Promise<void> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return
    await new Promise((r) => setTimeout(r, intervalMs))
  }
  throw new Error(`waitFor timed out after ${timeoutMs}ms`)
}

const cleanups: Array<() => Promise<unknown> | void> = []

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop()!
    await fn()
  }
})

describe('Ed25519 协同鉴权与 RBAC 权限矩阵', () => {
  it('校验合法签名头并拒绝篡改请求体或伪造身份', () => {
    const wm = new WorkspaceManager(makeTempDir(), { seedIfEmpty: false })
    const body = JSON.stringify({ title: 'gateway.md' })
    const headers = buildSignedHeaders(
      wm.getIdentityManager(),
      'POST',
      '/collab/v1/projects/proj_1/join',
      body
    )

    const ok = verifySignedRequest(headers, 'POST', '/collab/v1/projects/proj_1/join', body)
    expect(ok.ok).toBe(true)

    const tamperedBody = verifySignedRequest(
      headers,
      'POST',
      '/collab/v1/projects/proj_1/join',
      `${body} `
    )
    expect(tamperedBody.ok).toBe(false)

    const spoofedId = verifySignedRequest(
      { ...headers, 'x-wp-member-id': 'wp_0000000000000000' },
      'POST',
      '/collab/v1/projects/proj_1/join',
      body
    )
    expect(spoofedId.ok).toBe(false)
  })

  it('严格执行四级 RBAC 权限边界', () => {
    expect(canDirectWrite('owner')).toBe(true)
    expect(canDirectWrite('admin')).toBe(true)
    expect(canDirectWrite('member')).toBe(false)
    expect(canDirectWrite('viewer')).toBe(false)

    expect(canChangeMemberRole('owner', 'member', 'admin')).toBe(true)
    expect(canChangeMemberRole('owner', 'admin', 'member')).toBe(true)
    expect(canChangeMemberRole('admin', 'member', 'admin')).toBe(false)
    expect(canChangeMemberRole('admin', 'member', 'viewer')).toBe(true)
    expect(canChangeMemberRole('owner', 'owner', 'admin')).toBe(false)

    expect(canRemoveMember('owner', 'admin')).toBe(true)
    expect(canRemoveMember('admin', 'admin')).toBe(false)
    expect(canRemoveMember('admin', 'member')).toBe(true)
    expect(canRemoveMember('owner', 'owner')).toBe(false)
  })

  it('正确解析 wp:// 邀请链接与跨网段主机地址', () => {
    const p1 = parseDirectConnectTarget('wp://100.64.0.8:3345/proj_abc?code=ABCD-1234')
    expect(p1).toEqual({
      hostUrl: 'http://100.64.0.8:3345',
      workspaceId: 'proj_abc',
      inviteCode: 'ABCD-1234'
    })

    const p2 = parseDirectConnectTarget('192.168.1.99:3345')
    expect(p2).toEqual({
      hostUrl: 'http://192.168.1.99:3345',
      workspaceId: undefined,
      inviteCode: undefined
    })
  })
})

describe('双节点局域网协同：探测、邀请加入、审批、RBAC 与 SSE 实时同步', () => {
  it('支持凭邀请码直连加入，并在 Host 更新文档时通过 SSE 自动实时增量同步', async () => {
    const hostWm = new WorkspaceManager(makeTempDir('host-'), { seedIfEmpty: false })
    hostWm.updateIdentity({ displayName: '房主 Alice' })
    const team = hostWm.createTeamWorkspace({
      name: '核心架构组',
      description: '跨网段测试项目组',
      joinPolicy: 'invite_code',
      discoverable: true
    })

    const hostServer = new CollabHostServer(hostWm, { port: 0, bindHost: '127.0.0.1' })
    await hostServer.start()
    cleanups.push(() => hostServer.stop())

    const peerWm = new WorkspaceManager(makeTempDir('peer-'), { seedIfEmpty: false })
    peerWm.updateIdentity({ displayName: '成员 Bob' })
    const peerSync = new CollabSyncClient(peerWm)
    cleanups.push(() => peerSync.dispose())

    // 1. 通过 wp:// 邀请链接探测项目卡片
    const inviteLink = `${hostServer.getHostUrl().replace(/^http/, 'wp')}/${team.id}?code=${team.inviteCode}`
    const probed = await peerSync.probeEndpoint(inviteLink)
    expect(probed.error).toBeUndefined()
    expect(probed.beacons).toHaveLength(1)
    expect(probed.beacons[0].name).toBe('核心架构组')
    expect(probed.inviteCode).toBe(team.inviteCode)

    // 2. 错误邀请码被拒绝
    const badJoin = await peerSync.joinProject({
      hostUrl: hostServer.getHostUrl(),
      workspaceId: team.id,
      inviteCode: 'WRONG-CODE'
    })
    expect(badJoin.status).toBe('rejected')

    // 3. 正确邀请码加入并落盘镜像分片
    const okJoin = await peerSync.joinProject({
      hostUrl: hostServer.getHostUrl(),
      workspaceId: team.id,
      inviteCode: team.inviteCode
    })
    expect(okJoin.status).toBe('joined')
    expect(okJoin.role).toBe('member')
    expect(peerWm.getStore(team.id).getDocuments().length).toBeGreaterThanOrEqual(1)

    // 4. Host 写入新文档，Peer 经 SSE 长连接自动拉取最新修订
    const hostStore = hostWm.getStore(team.id)
    const hostCol = hostStore.getCollections()[0]
    hostStore.upsertDocument({
      collectionId: hostCol.id,
      title: 'SSE 实时同步验证.md',
      path: 'sync/SSE 实时同步验证.md',
      content: '# 实时同步\n\n通过 [[SSE]] 推送修订号实现毫秒级同步。'
    })

    await waitFor(() =>
      peerWm.getStore(team.id).getDocuments().some((d) => d.title === 'SSE 实时同步验证.md')
    )
    expect(peerWm.getStore(team.id).getRevision()).toBe(hostStore.getRevision())

    // 5. Host 离线后 Peer 优雅降级为离线只读镜像，数据仍可完整访问
    await hostServer.stop()
    const offlineSync = await peerSync.syncWorkspace(team.id)
    expect(offlineSync.synced).toBe(false)
    expect(peerWm.getWorkspaceMeta(team.id)?.connectionState).toBe('offline')
    expect(
      peerWm.getStore(team.id).getDocuments().some((d) => d.title === 'SSE 实时同步验证.md')
    ).toBe(true)
  })

  it('支持需审批入组队列、Owner 指派 Admin 角色后实时解锁远端直写权限', async () => {
    const hostWm = new WorkspaceManager(makeTempDir('host-rbac-'), { seedIfEmpty: false })
    hostWm.updateIdentity({ displayName: 'Owner 张三' })
    const team = hostWm.createTeamWorkspace({
      name: '风控治理组',
      joinPolicy: 'approval_required',
      discoverable: true
    })

    const hostServer = new CollabHostServer(hostWm, { port: 0, bindHost: '127.0.0.1' })
    await hostServer.start()
    cleanups.push(() => hostServer.stop())

    const peerWm = new WorkspaceManager(makeTempDir('peer-rbac-'), { seedIfEmpty: false })
    peerWm.updateIdentity({ displayName: '李四' })
    const peerId = peerWm.getIdentity().id
    const peerSync = new CollabSyncClient(peerWm)
    cleanups.push(() => peerSync.dispose())

    // 1. 李四提交入组申请 -> 进入 Host pending 队列
    const reqRes = await peerSync.joinProject({
      hostUrl: hostServer.getHostUrl(),
      workspaceId: team.id,
      message: '后端研发申请加入'
    })
    expect(reqRes.status).toBe('pending')

    const summaryBefore = hostWm
      .getWorkspaceListSnapshot()
      .workspaces.find((w) => w.id === team.id)
    expect(summaryBefore?.pendingMemberCount).toBe(1)

    // 2. Owner 批准入组为 member -> 李四重新拉取即可完成入组
    hostWm.approveHostMember(team.id, peerId, 'member')
    hostServer.broadcastMembers(team.id)

    const joined = await peerSync.joinProject({
      hostUrl: hostServer.getHostUrl(),
      workspaceId: team.id
    })
    expect(joined.status).toBe('joined')
    expect(joined.role).toBe('member')

    // 3. 作为普通 member 尝试远端直写 -> 被 Host RBAC 拒绝
    const colId = peerWm.getStore(team.id).getCollections()[0].id
    await expect(
      peerSync.remoteUpsertDocument(team.id, {
        collectionId: colId,
        title: '越权写入.md',
        path: '越权写入.md',
        content: '# 越权测试'
      })
    ).rejects.toThrow(/普通成员不可直接覆盖主库/)

    // 4. Owner 将李四提拔为 admin -> SSE 实时推送角色更新至李四端
    hostWm.setHostMemberRole(team.id, peerId, 'admin')
    hostServer.broadcastMembers(team.id)

    await waitFor(() => peerWm.getWorkspaceMeta(team.id)?.myRole === 'admin')

    // 5. 升级为 admin 后可正常经 Ed25519 签名远端写入 Host 主库
    const written = await peerSync.remoteUpsertDocument(team.id, {
      collectionId: colId,
      title: '管理员风控规范.md',
      path: 'rules/管理员风控规范.md',
      content: '# 管理员风控规范\n\n由远端 Admin 成员直接提交生效。'
    })
    expect(written.document.title).toBe('管理员风控规范.md')
    expect(
      hostWm.getStore(team.id).getDocuments().some((d) => d.title === '管理员风控规范.md')
    ).toBe(true)
  })
})
