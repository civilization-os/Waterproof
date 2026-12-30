import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import {
  PERSONAL_WORKSPACE_ID,
  WorkspaceManager,
  createActiveStoreProxy
} from '../src/core'
import { WaterproofMcpHttpServer } from '../src/mcp/httpServer'

const tempDirs: string[] = []
const runningServers: WaterproofMcpHttpServer[] = []

afterEach(async () => {
  while (runningServers.length > 0) {
    const s = runningServers.pop()!
    await s.stop()
  }
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!
    fs.rmSync(d, { recursive: true, force: true })
  }
})

function buildWorkspaceProviders(wm: WorkspaceManager) {
  return {
    workspaceProvider: () =>
      wm.getWorkspaceListSnapshot().workspaces.map((ws) => ({
        id: ws.id,
        name: ws.name,
        kind: ws.kind,
        role: ws.myRole,
        isSelfHosted: ws.isSelfHosted,
        store: wm.getStore(ws.id)
      })),
    activeWorkspaceProvider: () => {
      const active = wm.getActiveWorkspaceMeta()
      return {
        id: active.id,
        name: active.name,
        kind: active.kind,
        role: active.myRole,
        isSelfHosted: active.isSelfHosted,
        store: wm.getStore(active.id)
      }
    }
  }
}

describe('Waterproof v2 多工作区 MCP 聚合路由与 RBAC 写保护', () => {
  it('聚合检索个人空间与项目组文档，支持 workspace_ids 筛选、跨区 read_document_chunk 及暴露开关拦截', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'waterproof-mcp-multiws-'))
    tempDirs.push(dir)

    const wm = new WorkspaceManager(dir, { seedIfEmpty: true })
    const team = wm.createTeamWorkspace({
      name: '平台架构组',
      description: '微服务与网关规范',
      joinPolicy: 'open'
    })
    const teamStore = wm.getStore(team.id)
    const teamColId = teamStore.getCollections()[0].id
    const teamDoc = teamStore.upsertDocument({
      collectionId: teamColId,
      title: '零信任网关配置',
      path: 'gateway/zero-trust-mesh.md',
      content:
        '# 零信任网关配置\n\n所有跨网段服务间调用必须启用 **mTLS 双向证书校验** 与 **Envoy SPIFFE 身份轮换**，默认证书 TTL 为 24 小时。'
    })

    // 切回个人空间，确保跨区聚合不依赖当前激活的工作区
    wm.setActiveWorkspace(PERSONAL_WORKSPACE_ID)
    const storeProxy = createActiveStoreProxy(() => wm.getActiveStore())
    const port = 36500 + Math.floor(Math.random() * 1000)
    storeProxy.updateMcpConfig({ port, host: '127.0.0.1', enabled: true })

    const mcpHttp = new WaterproofMcpHttpServer(storeProxy, buildWorkspaceProviders(wm))
    runningServers.push(mcpHttp)
    const status = await mcpHttp.start()

    const client = new Client(
      { name: 'vitest-multiws-client', version: '2.0.0' },
      { capabilities: {} }
    )
    const transport = new StreamableHTTPClientTransport(new URL(status.url))
    await client.connect(transport)

    // 1. list_collections 聚合返回个人与团队空间
    const listRes = await client.callTool({
      name: 'list_collections',
      arguments: { include_documents: false }
    })
    const cols = JSON.parse((listRes.content as Array<{ text: string }>)[0].text) as Array<{
      workspaceId: string
      workspaceName: string
      id: string
    }>
    expect(cols.some((c) => c.workspaceId === PERSONAL_WORKSPACE_ID)).toBe(true)
    expect(cols.some((c) => c.workspaceId === team.id && c.workspaceName === '平台架构组')).toBe(
      true
    )

    // 2. search_knowledge 在未切换工作区情况下命中团队空间文档并携带 workspaceId/workspaceName
    const searchRes = await client.callTool({
      name: 'search_knowledge',
      arguments: { query: 'mTLS 双向证书校验 Envoy SPIFFE 轮换', top_k: 4, min_score: 0.1 }
    })
    const searchJson = JSON.parse((searchRes.content as Array<{ text: string }>)[0].text)
    expect(searchJson.searchedWorkspaces.length).toBe(2)
    const teamHit = searchJson.matches.find(
      (m: { workspaceId: string; docPath: string }) =>
        m.workspaceId === team.id && m.docPath === 'gateway/zero-trust-mesh.md'
    )
    expect(teamHit).toBeTruthy()
    expect(teamHit.workspaceName).toBe('平台架构组')

    // 3. 按 workspace_ids 限定只检索个人空间时，不应返回团队文档
    const scopedRes = await client.callTool({
      name: 'search_knowledge',
      arguments: {
        query: 'mTLS 双向证书校验 Envoy SPIFFE 轮换',
        workspace_ids: [PERSONAL_WORKSPACE_ID],
        top_k: 4,
        min_score: 0.1
      }
    })
    const scopedJson = JSON.parse((scopedRes.content as Array<{ text: string }>)[0].text)
    expect(scopedJson.searchedWorkspaces.map((w: { id: string }) => w.id)).toEqual([
      PERSONAL_WORKSPACE_ID
    ])
    expect(
      scopedJson.matches.some((m: { workspaceId: string }) => m.workspaceId === team.id)
    ).toBe(false)

    // 4. read_document_chunk 可跨工作区直接读取团队空间的文档切片
    const readRes = await client.callTool({
      name: 'read_document_chunk',
      arguments: { chunk_or_path: teamDoc.document.path }
    })
    expect(readRes.isError).toBeFalsy()
    const readJson = JSON.parse((readRes.content as Array<{ text: string }>)[0].text)
    expect(readJson.workspaceId).toBe(team.id)
    expect(readJson.workspaceName).toBe('平台架构组')
    expect(readJson.target.content).toContain('SPIFFE')

    // 5. 关闭该团队空间的 MCP 暴露开关后，列表/检索/切片读取均被严格隔离
    storeProxy.updateMcpConfig({ mcpExcludedWorkspaceIds: [team.id] })

    const listAfterHide = await client.callTool({
      name: 'list_collections',
      arguments: { include_documents: false }
    })
    const colsAfterHide = JSON.parse(
      (listAfterHide.content as Array<{ text: string }>)[0].text
    ) as Array<{ workspaceId: string }>
    expect(colsAfterHide.some((c) => c.workspaceId === team.id)).toBe(false)

    const readAfterHide = await client.callTool({
      name: 'read_document_chunk',
      arguments: { chunk_or_path: teamDoc.document.path }
    })
    expect(readAfterHide.isError).toBe(true)

    await transport.close()
    await client.close()
  })

  it('当活跃工作区为远端项目组且角色为 member 时，拦截 MCP 写工具保护远端镜像边界', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'waterproof-mcp-rbac-'))
    tempDirs.push(dir)

    const wm = new WorkspaceManager(dir, { seedIfEmpty: true })
    const now = new Date().toISOString()
    const remoteSummary = await wm.attachRemoteWorkspace({
      workspace: {
        id: 'proj_remote_readonly',
        name: '远端算法项目组',
        description: '由另一台 Host 托管',
        color: '#34D399',
        createdAt: now,
        updatedAt: now,
        hostEndpoint: 'http://192.168.1.99:3345',
        joinPolicy: 'open',
        discoverable: true
      },
      myRole: 'member',
      revision: 1,
      members: [],
      collections: [
        {
          id: 'col-remote-open',
          name: '远端公开集',
          description: '同步镜像',
          color: '#34D399',
          mcpExposed: true,
          createdAt: now
        }
      ],
      documents: [],
      ragProfile: wm.getActiveStore().getRagProfile(),
      oplog: []
    })
    const remoteStore = wm.getStore(remoteSummary.id)
    const remoteCol = remoteStore.getCollections()[0]
    wm.setActiveWorkspace(remoteSummary.id)

    const storeProxy = createActiveStoreProxy(() => wm.getActiveStore())
    storeProxy.toggleMcpTool('upsert_memory_note', true)
    storeProxy.toggleMcpTool('manage_collection', true)
    const port = 37500 + Math.floor(Math.random() * 1000)
    storeProxy.updateMcpConfig({ port, host: '127.0.0.1', enabled: true })

    const mcpHttp = new WaterproofMcpHttpServer(storeProxy, buildWorkspaceProviders(wm))
    runningServers.push(mcpHttp)
    const status = await mcpHttp.start()

    const client = new Client(
      { name: 'vitest-rbac-client', version: '2.0.0' },
      { capabilities: {} }
    )
    const transport = new StreamableHTTPClientTransport(new URL(status.url))
    await client.connect(transport)

    // 1. member 角色在远端工作区调用 upsert_memory_note 必须被 RBAC 拦截
    const writeRes = await client.callTool({
      name: 'upsert_memory_note',
      arguments: {
        collection_id: remoteCol.id,
        path: 'notes/illegal.md',
        content: '# Should be blocked'
      }
    })
    expect(writeRes.isError).toBe(true)
    const writeText = (writeRes.content as Array<{ text: string }>)[0].text
    expect(writeText).toContain('Access denied')
    expect(remoteStore.getDocuments().length).toBe(0)

    // 2. member 角色调用 manage_collection(create) 也被拦截，但 list 仍允许
    const createColRes = await client.callTool({
      name: 'manage_collection',
      arguments: { action: 'create', name: '非法新建知识集' }
    })
    expect(createColRes.isError).toBe(true)

    const listColRes = await client.callTool({
      name: 'manage_collection',
      arguments: { action: 'list' }
    })
    expect(listColRes.isError).toBeFalsy()

    await transport.close()
    await client.close()
  })
})
