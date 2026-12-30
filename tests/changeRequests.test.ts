import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  WorkspaceManager,
  computeLineDiff,
  summarizeDiffStats
} from '../src/core'
import { CollabHostServer, CollabSyncClient } from '../src/collab'

function makeTempDir(prefix = 'waterproof-cr-'): string {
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

describe('行级 LCS Diff 引擎', () => {
  it('准确计算新增、删除与上下文行及统计计数', () => {
    const before = ['# 标题', '第一行不变', '旧限流阈值: 500 QPS', '结尾'].join('\n')
    const after = ['# 标题', '第一行不变', '新限流阈值: 2000 QPS', '补充熔断规则', '结尾'].join('\n')
    const diff = computeLineDiff(before, after)
    const stats = summarizeDiffStats(diff)

    expect(stats.added).toBe(2)
    expect(stats.removed).toBe(1)
    expect(diff.some((d) => d.kind === 'del' && d.text.includes('500 QPS'))).toBe(true)
    expect(diff.some((d) => d.kind === 'add' && d.text.includes('2000 QPS'))).toBe(true)
  })
})

describe('Phase 4 多节点变更请求 PR 与 RAG 效果不佳反馈闭环', () => {
  it('普通成员提交内容 PR -> 越权自审被拒 -> 评论互动 -> Owner 合并后经 SSE 自动同步至全员', async () => {
    const hostWm = new WorkspaceManager(makeTempDir('host-cr-'), { seedIfEmpty: false })
    hostWm.updateIdentity({ displayName: 'Owner 王五' })
    const team = hostWm.createTeamWorkspace({
      name: '核心网关知识库',
      joinPolicy: 'open',
      discoverable: true
    })

    const hostStore = hostWm.getStore(team.id)
    const colId = hostStore.getCollections()[0].id
    const { document: baseDoc } = hostStore.upsertDocument({
      collectionId: colId,
      title: '限流策略.md',
      path: 'gateway/限流策略.md',
      content: '# 限流策略\n\n默认阈值 500 QPS。'
    })

    const hostServer = new CollabHostServer(hostWm, { port: 0, bindHost: '127.0.0.1' })
    await hostServer.start()
    cleanups.push(() => hostServer.stop())

    const peerWm = new WorkspaceManager(makeTempDir('peer-cr-'), { seedIfEmpty: false })
    peerWm.updateIdentity({ displayName: '成员 赵六' })
    const peerSync = new CollabSyncClient(peerWm)
    cleanups.push(() => peerSync.dispose())

    const joined = await peerSync.joinProject({
      hostUrl: hostServer.getHostUrl(),
      workspaceId: team.id
    })
    expect(joined.status).toBe('joined')

    // 1. 普通成员提交修改现有文档 + 新增文档的内容 PR
    const { cr } = await peerSync.remoteCreateChangeRequest(team.id, {
      kind: 'content_change',
      title: '将限流阈值提升至 2000 QPS 并补充降级手册',
      description: '压测后发现 500 QPS 过低，建议同步更新文档。',
      operations: [
        {
          type: 'upsert_document',
          docId: baseDoc.id,
          collectionId: colId,
          title: baseDoc.title,
          path: baseDoc.path,
          afterContent: '# 限流策略\n\n默认阈值已升级为 2000 QPS，并启用二级熔断。'
        },
        {
          type: 'upsert_document',
          collectionId: colId,
          title: '熔断降级手册.md',
          path: 'gateway/熔断降级手册.md',
          afterContent: '# 熔断降级手册\n\n连续 5xx 超 5% 触发半开熔断。'
        }
      ]
    })

    expect(cr.status).toBe('open')
    expect(cr.operations?.[0].beforeContent).toContain('500 QPS')

    // 验证分片存储与 pendingCrCount
    const hostSummary = hostWm
      .getWorkspaceListSnapshot()
      .workspaces.find((w) => w.id === team.id)
    expect(hostSummary?.pendingCrCount).toBe(1)

    // 2. 普通成员尝试自己批准合并 -> 被 Host RBAC 拒绝
    await expect(
      peerSync.remoteReviewChangeRequest(team.id, cr.id, { action: 'merge' })
    ).rejects.toThrow(/仅 Owner 或 Admin/)

    // 3. 成员发表评审补充评论
    const commented = await peerSync.remoteCommentChangeRequest(
      team.id,
      cr.id,
      '已附带压测结论，请审核。'
    )
    expect(commented.cr.comments).toHaveLength(1)

    // 4. Owner 批准并合并 PR -> Host 落盘主库 + SSE 广播同步到成员端
    const merged = await hostWm.reviewHostChangeRequest(
      team.id,
      cr.id,
      { action: 'merge', note: 'LGTM，感谢补充！' },
      { id: hostWm.getIdentity().id, name: hostWm.getIdentity().displayName, role: 'owner' }
    )
    hostServer.broadcastChangeRequests(team.id)
    expect(merged.status).toBe('merged')

    await waitFor(() =>
      peerWm
        .getStore(team.id)
        .getDocuments()
        .some((d) => d.title === '熔断降级手册.md')
    )

    const updatedOnPeer = peerWm.getStore(team.id).getDocumentById(baseDoc.id)
    expect(updatedOnPeer?.content).toContain('2000 QPS')

    await waitFor(
      () => peerWm.getChangeRequest(team.id, cr.id)?.status === 'merged'
    )
  })

  it('Viewer 只读成员可提交 RAG 效果不佳现场反馈（不可提内容 PR），管理员标记解决后实时同步', async () => {
    const hostWm = new WorkspaceManager(makeTempDir('host-fb-'), { seedIfEmpty: false })
    hostWm.updateIdentity({ displayName: 'Owner 架构师' })
    const team = hostWm.createTeamWorkspace({
      name: 'RAG 评测项目组',
      joinPolicy: 'open',
      discoverable: true
    })

    const hostServer = new CollabHostServer(hostWm, { port: 0, bindHost: '127.0.0.1' })
    await hostServer.start()
    cleanups.push(() => hostServer.stop())

    const viewerWm = new WorkspaceManager(makeTempDir('viewer-fb-'), { seedIfEmpty: false })
    viewerWm.updateIdentity({ displayName: '只读测试员' })
    const viewerSync = new CollabSyncClient(viewerWm)
    cleanups.push(() => viewerSync.dispose())

    await viewerSync.joinProject({ hostUrl: hostServer.getHostUrl(), workspaceId: team.id })
    // 将其降级为 viewer 只读成员
    hostWm.setHostMemberRole(team.id, viewerWm.getIdentity().id, 'viewer')
    hostServer.broadcastMembers(team.id)
    await waitFor(() => viewerWm.getWorkspaceMeta(team.id)?.myRole === 'viewer')

    // Viewer 提交内容变更 PR 应被拒绝
    await expect(
      viewerSync.remoteCreateChangeRequest(team.id, {
        kind: 'content_change',
        title: '试图修改文档',
        operations: []
      })
    ).rejects.toThrow(/无权提交/)

    // Viewer 提交 RAG 效果不佳反馈应成功
    const { cr: fb } = await viewerSync.remoteCreateChangeRequest(team.id, {
      kind: 'quality_feedback',
      title: '[RAG 召回偏题] token 刷新失败排查',
      description: '排第一的是 API Key 文档，没有命中 Refresh Token 旋转机制',
      qualitySnapshot: {
        query: 'token 刷新失败排查',
        category: 'irrelevant_recall',
        expectedDocHint: 'auth/oauth2-refresh.md',
        selectedEntityLabel: 'API Key',
        ambiguousTerms: ['token'],
        rerankModel: 'local-cross-feature-v1',
        latencyMs: 18,
        topResults: [
          {
            docId: 'doc-1',
            docTitle: 'API Key 管理.md',
            docPath: 'auth/api-key.md',
            headingPath: ['API Key'],
            snippet: 'API Key 用于服务端调用鉴权...',
            bm25Score: 0.61,
            vectorScore: 0.72,
            graphScore: 0.2,
            rerankScore: 0.78,
            rankDelta: 1
          }
        ]
      }
    })
    expect(fb.kind).toBe('quality_feedback')
    expect(fb.qualitySnapshot?.query).toBe('token 刷新失败排查')

    // Owner 标记该质量反馈已解决并广播
    await hostWm.reviewHostChangeRequest(
      team.id,
      fb.id,
      { action: 'resolve', note: '已补充双链与别名词典，复测 Recall@3 提升至 100%' },
      { id: hostWm.getIdentity().id, name: hostWm.getIdentity().displayName, role: 'owner' }
    )
    hostServer.broadcastChangeRequests(team.id)

    await waitFor(
      () => viewerWm.getChangeRequest(team.id, fb.id)?.status === 'merged'
    )
    expect(
      hostWm.getWorkspaceListSnapshot().workspaces.find((w) => w.id === team.id)?.pendingCrCount
    ).toBe(0)
  })
})
