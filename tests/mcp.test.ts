import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { KnowledgeStore } from '../src/core'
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

describe('Waterproof 标准 MCP HTTP 服务端', () => {
  it('可通过标准 MCP SDK Client 连接并调用 list_collections、search_knowledge 与 explore_constellation', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'waterproof-mcp-test-'))
    tempDirs.push(dir)

    const store = new KnowledgeStore(dir, { seedIfEmpty: true })
    // 使用随机高端口避免测试冲突
    const port = 34500 + Math.floor(Math.random() * 1000)
    store.updateMcpConfig({ port, host: '127.0.0.1', enabled: true })

    const mcpHttp = new WaterproofMcpHttpServer(store)
    runningServers.push(mcpHttp)
    const status = await mcpHttp.start()
    expect(status.running).toBe(true)

    const client = new Client(
      { name: 'vitest-mcp-client', version: '1.0.0' },
      { capabilities: {} }
    )
    const transport = new StreamableHTTPClientTransport(new URL(status.url))
    await client.connect(transport)

    // 1. 列出工具
    const toolsList = await client.listTools()
    const toolNames = toolsList.tools.map((t) => t.name)
    expect(toolNames).toContain('search_knowledge')
    expect(toolNames).toContain('explore_constellation')
    expect(toolNames).toContain('upsert_memory_note')

    // 2. 调用 search_knowledge（走消歧 + 混合召回 + 重排）
    const searchRes = await client.callTool({
      name: 'search_knowledge',
      arguments: { query: 'token 刷新怎么处理？', top_k: 3 }
    })
    const textContent = (searchRes.content as Array<{ type: string; text: string }>)[0].text
    const parsed = JSON.parse(textContent)
    expect(parsed.disambiguation.selectedEntity).toBe('Refresh Token')
    expect(parsed.matches[0].docPath).toBe('core-auth/auth-spec.md')

    // 3. 调用 explore_constellation
    const graphRes = await client.callTool({
      name: 'explore_constellation',
      arguments: { entity: 'Refresh Token' }
    })
    const graphJson = JSON.parse(
      (graphRes.content as Array<{ type: string; text: string }>)[0].text
    )
    expect(graphJson.node.label).toBe('Refresh Token')
    expect(graphJson.neighbors.length).toBeGreaterThan(0)
    expect(
      graphJson.neighbors.some((n: { id: string }) => n.id === 'doc:doc-private-scratch')
    ).toBe(false)

    // 4. 默认关闭的写工具应拒绝写入
    const writeRes = await client.callTool({
      name: 'upsert_memory_note',
      arguments: {
        collection_id: 'col-auth',
        path: 'notes/test.md',
        content: '# Test'
      }
    })
    expect(writeRes.isError).toBe(true)

    // 5. 日志应已自动记录
    expect(store.getMcpLogs().length).toBeGreaterThanOrEqual(4)

    await transport.close()
    await client.close()
  })

  it('支持通过 manage_collection 删除公开知识集并级联清理文档与切片，同时拦截删除隐私知识集', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'waterproof-mcp-col-del-'))
    tempDirs.push(dir)

    const store = new KnowledgeStore(dir, { seedIfEmpty: true })
    store.toggleMcpTool('manage_collection', true)
    store.toggleMcpTool('upsert_memory_note', true)
    const port = 35500 + Math.floor(Math.random() * 1000)
    store.updateMcpConfig({ port, host: '127.0.0.1', enabled: true })

    const mcpHttp = new WaterproofMcpHttpServer(store)
    runningServers.push(mcpHttp)
    const status = await mcpHttp.start()

    const client = new Client(
      { name: 'vitest-col-del', version: '1.0.0' },
      { capabilities: {} }
    )
    const transport = new StreamableHTTPClientTransport(new URL(status.url))
    await client.connect(transport)

    // 1. 创建公开知识集并写入笔记
    const createRes = await client.callTool({
      name: 'manage_collection',
      arguments: { action: 'create', name: '临时演练知识集', description: '待删除' }
    })
    const created = JSON.parse((createRes.content as Array<{ text: string }>)[0].text)
    await client.callTool({
      name: 'upsert_memory_note',
      arguments: {
        collection_id: created.id,
        path: 'temp/note.md',
        content: '# Temp\n[[TempEntity]]'
      }
    })
    expect(store.getDocuments(created.id).length).toBe(1)

    // 2. 删除该公开知识集并确认级联清理
    const delRes = await client.callTool({
      name: 'manage_collection',
      arguments: { action: 'delete', collection_id: created.id }
    })
    const delJson = JSON.parse((delRes.content as Array<{ text: string }>)[0].text)
    expect(delJson.deleted).toBe(true)
    expect(delJson.deletedDocs).toBe(1)
    expect(delJson.deletedChunks).toBeGreaterThanOrEqual(1)
    expect(store.getCollections().some((c) => c.id === created.id)).toBe(false)
    expect(store.getDocuments(created.id).length).toBe(0)

    // 3. 禁止通过 MCP 删除隐私知识集
    const privRes = await client.callTool({
      name: 'manage_collection',
      arguments: { action: 'delete', collection_id: 'col-private' }
    })
    expect(privRes.isError).toBe(true)
    expect(store.getCollections().some((c) => c.id === 'col-private')).toBe(true)

    await transport.close()
    await client.close()
  })

  it('支持渐进式披露、紧凑摘要、按需上下文与多候选星图探索', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'waterproof-mcp-progressive-'))
    tempDirs.push(dir)

    const store = new KnowledgeStore(dir, { seedIfEmpty: true })
    const port = 36500 + Math.floor(Math.random() * 1000)
    store.updateMcpConfig({ port, host: '127.0.0.1', enabled: true })

    const mcpHttp = new WaterproofMcpHttpServer(store)
    runningServers.push(mcpHttp)
    const status = await mcpHttp.start()

    const client = new Client(
      { name: 'vitest-progressive', version: '1.0.0' },
      { capabilities: {} }
    )
    const transport = new StreamableHTTPClientTransport(new URL(status.url))
    await client.connect(transport)

    // 1. compact 模式返回截断摘要且省略冗余调试数组
    const compactRes = await client.callTool({
      name: 'search_knowledge',
      arguments: {
        query: 'token 刷新怎么处理？',
        top_k: 3,
        response_mode: 'compact',
        include_debug: false
      }
    })
    const compactJson = JSON.parse((compactRes.content as Array<{ text: string }>)[0].text)
    expect(compactJson.disambiguation.excludedTerms).toBeUndefined()
    expect(compactJson.matches[0].snippet).toBeTruthy()
    expect(compactJson.matches[0].content).toBeUndefined()

    // 2. read_document_chunk 默认 neighbor_window=0 不返回前后切片；支持 start_line/end_line 精确行读取
    const firstChunkId = compactJson.matches[0].chunkId
    const targetOnly = JSON.parse(
      ((await client.callTool({
        name: 'read_document_chunk',
        arguments: { chunk_or_path: firstChunkId }
      })).content as Array<{ text: string }>)[0].text
    )
    expect(targetOnly.previousChunk).toBeUndefined()
    expect(targetOnly.nextChunk).toBeUndefined()
    expect(targetOnly.target.content).toBeTruthy()

    const linesOnly = JSON.parse(
      ((await client.callTool({
        name: 'read_document_chunk',
        arguments: { chunk_or_path: 'core-auth/auth-spec.md', start_line: 1, end_line: 3 }
      })).content as Array<{ text: string }>)[0].text
    )
    expect(linesOnly.lines).toBe('1-3')

    // 3. list_collections 默认不包含 entities 且支持仅看统计概览
    const colSummary = JSON.parse(
      ((await client.callTool({
        name: 'list_collections',
        arguments: { include_documents: false }
      })).content as Array<{ text: string }>)[0].text
    )
    expect(colSummary[0].docCount).toBeGreaterThan(0)
    expect(colSummary[0].documents).toBeUndefined()

    // 4. explore_constellation 模糊词返回 otherCandidates
    const starRes = JSON.parse(
      ((await client.callTool({
        name: 'explore_constellation',
        arguments: { entity: 'Token', hops: 1, limit: 5 }
      })).content as Array<{ text: string }>)[0].text
    )
    expect(starRes.neighbors.length).toBeLessThanOrEqual(5)
    expect(starRes.otherCandidates.length).toBeGreaterThan(0)

    await transport.close()
    await client.close()
  })
})
