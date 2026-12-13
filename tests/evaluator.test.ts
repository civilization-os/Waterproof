import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { KnowledgeStore, evaluateRagRecall, searchOptimalRagProfile } from '../src/core'
import { WaterproofMcpHttpServer } from '../src/mcp/httpServer'

const tempDirs: string[] = []
const runningServers: WaterproofMcpHttpServer[] = []

afterEach(async () => {
  while (runningServers.length > 0) {
    await runningServers.pop()!.stop()
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('MCP 间接 AI 导入、健康诊断、召回测评与自动优化', () => {
  it('能计算 Recall@K / MRR / NDCG@K 并支持多组权重寻优', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'waterproof-eval-'))
    tempDirs.push(dir)
    const store = new KnowledgeStore(dir, { seedIfEmpty: true })

    const cases = [
      {
        query: 'token 刷新怎么处理？',
        expectedDocPaths: ['core-auth/auth-spec.md'],
        expectedKeywords: ['Single-Flight', 'Rotation']
      },
      {
        query: '网关令牌桶 429 限流',
        expectedDocPaths: ['core-auth/api-gateway.md'],
        expectedKeywords: ['429']
      }
    ]

    const evalSummary = await evaluateRagRecall(
      {
        chunks: store.getChunks(),
        collections: store.getCollections(),
        graph: store.getConstellation(),
        documents: store.getDocuments(),
        ragProfile: store.getRagProfile()
      },
      cases,
      { topK: 5 }
    )

    expect(evalSummary.totalCases).toBe(2)
    expect(evalSummary.recallAtK).toBe(1)
    expect(evalSummary.mrr).toBeGreaterThanOrEqual(0.5)
    expect(evalSummary.ndcgAtK).toBeGreaterThan(0.5)

    const opt = await searchOptimalRagProfile(
      {
        chunks: store.getChunks(),
        collections: store.getCollections(),
        graph: store.getConstellation(),
        documents: store.getDocuments(),
        ragProfile: store.getRagProfile()
      },
      cases,
      { topK: 5 }
    )
    expect(opt.triedProfiles.length).toBeGreaterThanOrEqual(5)
    expect(opt.best.compositeScore).toBeGreaterThanOrEqual(opt.baseline.compositeScore)
  })

  it('外部 AI 客户端可通过 MCP 完成创建知识集、批量向量化入库、诊断、测评与调优全闭环', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'waterproof-mcp-loop-'))
    tempDirs.push(dir)
    const store = new KnowledgeStore(dir, { seedIfEmpty: true })
    const port = 35500 + Math.floor(Math.random() * 1000)
    store.updateMcpConfig({ port, host: '127.0.0.1', enabled: true })

    // 模拟已加载的 4 维三档向量模型
    const mockEmbedTexts = async (texts: string[]) => ({
      vectors: texts.map((t) => [
        t.includes('Kubernetes') ? 0.95 : 0.1,
        t.includes('HPA') ? 0.92 : 0.1,
        0.3,
        0.2
      ]),
      modelId: 'mock-bge-m3-q8'
    })

    // 统一先重建现有切片向量，模拟三档模型就绪状态
    await store.reindexAllVectors(mockEmbedTexts)

    const server = new WaterproofMcpHttpServer(store, {
      inference: {
        embedTexts: mockEmbedTexts
      }
    })
    runningServers.push(server)
    const status = await server.start()

    const client = new Client({ name: 'ai-agent-e2e', version: '1.0.0' }, { capabilities: {} })
    const transport = new StreamableHTTPClientTransport(new URL(status.url))
    await client.connect(transport)

    // 1. AI 创建专属知识集
    const colRes = await client.callTool({
      name: 'manage_collection',
      arguments: { action: 'create', name: 'K8s 运维规范', description: 'AI 自动导入的云原生知识' }
    })
    const createdCol = JSON.parse((colRes.content as Array<{ text: string }>)[0].text)
    expect(createdCol.id).toBeTruthy()

    // 2. AI 批量导入文档并自动按当前三档向量模型编码
    const importRes = await client.callTool({
      name: 'batch_import_documents',
      arguments: {
        collection_id: createdCol.id,
        documents: [
          {
            path: 'k8s/hpa-autoscaling.md',
            content: '# Kubernetes HPA 弹性伸缩策略\n\n当 Pod CPU 利用率连续 3 分钟超过 75% 时触发 [[HPA]] 水平扩容。'
          }
        ]
      }
    })
    const importJson = JSON.parse((importRes.content as Array<{ text: string }>)[0].text)
    expect(importJson.importedCount).toBe(1)
    expect(importJson.embeddingModel).toBe('mock-bge-m3-q8')

    // 3. AI 诊断知识库健康状态（确认向量维度全部对齐 4 维）
    const diagRes = await client.callTool({
      name: 'diagnose_kb_health',
      arguments: {}
    })
    const diagJson = JSON.parse((diagRes.content as Array<{ text: string }>)[0].text)
    expect(diagJson.dimensionAligned).toBe(true)
    expect(diagJson.expectedVectorDim).toBe(4)

    // 4. AI 测评召回质量
    const evalRes = await client.callTool({
      name: 'evaluate_rag_recall',
      arguments: {
        top_k: 3,
        cases: [
          {
            query: 'Kubernetes HPA 什么时候触发扩容？',
            expected_doc_paths: ['k8s/hpa-autoscaling.md'],
            expected_keywords: ['75%']
          }
        ]
      }
    })
    const evalJson = JSON.parse((evalRes.content as Array<{ text: string }>)[0].text)
    expect(evalJson.recallAtK).toBe(1)
    expect(evalJson.cases[0].diagnosis).toBe('ok')

    // 5. AI 执行按质量优化与手动重切片重建
    const optRes = await client.callTool({
      name: 'optimize_rag_profile',
      arguments: {
        mode: 'manual',
        target_tokens: 220,
        bm25_weight: 1.15,
        rechunk_and_reindex: true,
        note: '针对技术文档调优'
      }
    })
    const optJson = JSON.parse((optRes.content as Array<{ text: string }>)[0].text)
    expect(optJson.profile.targetTokens).toBe(220)
    expect(optJson.profile.bm25Weight).toBe(1.15)
    expect(optJson.reindexResult.usedModel).toBe('mock-bge-m3-q8')

    // 6. AI 通过 MCP 单独触发向量重建与维度对齐
    const reindexRes = await client.callTool({
      name: 'reindex_knowledge_base',
      arguments: { rechunk: false }
    })
    const reindexJson = JSON.parse((reindexRes.content as Array<{ text: string }>)[0].text)
    expect(reindexJson.dimensionAligned).toBe(true)
    expect(reindexJson.usedModel).toBe('mock-bge-m3-q8')

    await transport.close()
    await client.close()
  })
})
