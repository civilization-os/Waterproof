import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  KnowledgeStore,
  chunkDocument,
  disambiguateQuery,
  runAdvancedRagSearch,
  slugEntityId
} from '../src/core'

const tempDirs: string[] = []

function makeTempStore(): KnowledgeStore {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'waterproof-rag-test-'))
  tempDirs.push(dir)
  return new KnowledgeStore(dir, { seedIfEmpty: true })
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('Waterproof 本地知识库与高级 RAG 引擎', () => {
  it('能按 Markdown 标题层级与代码块安全边界切分文档', () => {
    const store = makeTempStore()
    const authDoc = store.getDocumentById('doc-auth-spec')!
    const chunks = chunkDocument(authDoc)

    expect(chunks.length).toBeGreaterThanOrEqual(2)
    // 确保包含代码块的切片未把 ``` 截断
    for (const c of chunks) {
      const fenceCount = (c.content.match(/```/g) ?? []).length
      expect(fenceCount % 2).toBe(0)
      expect(c.tokenCount).toBeGreaterThan(0)
    }
  })

  it('能自动从文档构建知识星图并保留实体别名表', () => {
    const store = makeTempStore()
    const graph = store.getConstellation()

    const refreshNode = graph.nodes.find(
      (n) => n.kind === 'entity' && n.label === 'Refresh Token'
    )
    expect(refreshNode).toBeDefined()
    expect(refreshNode!.aliases).toContain('刷新令牌')
    expect(refreshNode!.docIds).toContain('doc-auth-spec')
    expect(graph.edges.length).toBeGreaterThan(5)
  })

  it('对歧义词 "token 刷新怎么处理？" 能够消歧锁定 Refresh Token 并排除 API 限流令牌', () => {
    const store = makeTempStore()
    const report = disambiguateQuery('token 刷新怎么处理？', store.getConstellation())

    expect(report.ambiguousTerms).toContain('token')
    expect(report.selectedEntityId).toBe(slugEntityId('Refresh Token'))
    expect(report.excludedTerms.some((t) => t.includes('API Token'))).toBe(true)
    expect(report.rewrittenQueries.length).toBeGreaterThan(1)
  })

  it('多阶段 RAG 检索应通过 Rerank 将真正的 Refresh Token 文档排在第一，同时尊重 MCP 隐私边界', async () => {
    const store = makeTempStore()

    // 1. 身份刷新语义检索
    const res = await runAdvancedRagSearch(
      {
        chunks: store.getChunks(),
        collections: store.getCollections(),
        graph: store.getConstellation()
      },
      { query: 'token 刷新怎么处理？', topK: 5, mcpExposedOnly: true }
    )

    expect(res.results.length).toBeGreaterThan(0)
    expect(res.results[0].chunk.docId).toBe('doc-auth-spec')
    expect(res.stats.bm25Hits).toBeGreaterThan(0)
    expect(res.stats.vectorHits).toBeGreaterThan(0)
    expect(res.stats.graphHits).toBeGreaterThan(0)
    // 隐私知识集文档不得出现在 mcpExposedOnly=true 结果中
    expect(res.results.some((r) => r.chunk.collectionId === 'col-private')).toBe(false)

    // 2. 切换消歧语义为网关限流令牌桶
    const rateRes = await runAdvancedRagSearch(
      {
        chunks: store.getChunks(),
        collections: store.getCollections(),
        graph: store.getConstellation()
      },
      { query: '网关令牌桶 429 限流怎么设计？', topK: 5, mcpExposedOnly: true }
    )

    expect(rateRes.results[0].chunk.docId).toBe('doc-api-gateway')
  })

  it('会合并纯标题空壳前置小节，并通过 minScore 与 maxChunksPerDoc 过滤低相关垃圾片段', async () => {
    const store = makeTempStore()
    const { documents } = await store.batchUpsertDocumentsAsync([
      {
        collectionId: 'col-auth',
        path: 'notes/heading-only-test.md',
        title: 'heading-only-test.md',
        content: '# 孤立大标题\n\n## 第一节\n真正有意义的正文内容，讲解 Refresh Token 的无感续期。'
      }
    ])

    const chunks = store.getChunks(documents[0].id)
    expect(chunks.length).toBe(1)
    expect(chunks[0].content).toContain('孤立大标题')
    expect(chunks[0].content).toContain('真正有意义的正文内容')

    // 完全无关的查询在较高 minScore 门槛下应过滤掉垃圾上下文
    const unrelatedRes = await runAdvancedRagSearch(
      {
        chunks: store.getChunks(),
        collections: store.getCollections(),
        graph: store.getConstellation()
      },
      { query: '今天中午食堂吃红烧肉还是麻辣烫', topK: 5, minScore: 0.45, mcpExposedOnly: true }
    )
    expect(unrelatedRes.results.length).toBe(0)
    expect(unrelatedRes.stats.filteredLowScore).toBeGreaterThanOrEqual(0)

    // 单文档切片上限 maxChunksPerDoc=1 不得让同一文档占据多条名额
    const cappedRes = await runAdvancedRagSearch(
      {
        chunks: store.getChunks(),
        collections: store.getCollections(),
        graph: store.getConstellation()
      },
      { query: 'token', topK: 5, maxChunksPerDoc: 1, mcpExposedOnly: true }
    )
    const docIds = cappedRes.results.map((r) => r.chunk.docId)
    expect(new Set(docIds).size).toBe(docIds.length)
  })
})
