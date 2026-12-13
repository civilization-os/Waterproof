import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  KnowledgeStore,
  MODEL_CATALOG,
  MODEL_TIERS,
  detectSystemHardware,
  getModelSpecById,
  getTierPreset,
  resolveModelDownloadUrl,
  runAdvancedRagSearch
} from '../src/core'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('硬件探测与四档本地模型组合', () => {
  it('能探测本机硬件并输出合法推荐档位', async () => {
    const hw = await detectSystemHardware()
    expect(hw.cpuCores).toBeGreaterThan(0)
    expect(hw.totalRamGB).toBeGreaterThan(0)
    expect(['fallback', 'eco', 'balanced', 'pro']).toContain(hw.recommendedTier)
    expect(hw.reason.length).toBeGreaterThan(5)
  })

  it('四档模型目录引用的所有模型 ID 均存在且支持镜像解析', () => {
    for (const tier of MODEL_TIERS) {
      const preset = getTierPreset(tier.id)
      for (const id of [
        preset.embeddingModelId,
        preset.rerankModelId,
        preset.llmModelId
      ]) {
        if (!id) continue
        const spec = getModelSpecById(id)
        expect(spec).toBeDefined()
        expect(resolveModelDownloadUrl(spec!, 'hf-mirror')).toContain('hf-mirror.com')
        expect(resolveModelDownloadUrl(spec!, 'huggingface')).toContain('huggingface.co')
      }
    }
    expect(MODEL_CATALOG.length).toBeGreaterThanOrEqual(6)
  })

  it('当接入 llama.cpp 推理钩子时，RAG 流水线能使用 LLM 消歧与 Cross-Encoder 重排分数', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'waterproof-llama-rag-'))
    tempDirs.push(dir)
    const store = new KnowledgeStore(dir, { seedIfEmpty: true })

    // 验证 reindexAllVectors 使用统一维度重建
    const reindex = await store.reindexAllVectors(async (texts) => ({
      vectors: texts.map((_, idx) => [1, idx * 0.01, 0.5, 0.25]),
      modelId: 'mock-bge-m3'
    }))
    expect(reindex.usedModel).toBe('mock-bge-m3')
    expect(reindex.chunkCount).toBeGreaterThan(0)

    const res = await runAdvancedRagSearch(
      {
        chunks: store.getChunks(),
        collections: store.getCollections(),
        graph: store.getConstellation(),
        inference: {
          embedTexts: async () => ({
            vectors: [[1, 0.02, 0.5, 0.25]],
            modelId: 'mock-bge-m3'
          }),
          rerankDocuments: async (_query, docs) => ({
            scores: docs.map((d) => (d.includes('Single-Flight') ? 0.98 : 0.41)),
            modelId: 'mock-bge-reranker-v2-m3'
          }),
          disambiguateWithLlm: async () => ({
            selectedLabel: 'Refresh Token',
            rewrittenQueries: ['Single-Flight 401 刷新'],
            modelId: 'mock-qwen2.5-3b'
          })
        }
      },
      { query: 'token 刷新怎么处理？', topK: 4 }
    )

    expect(res.stats.rerankModel).toBe('mock-bge-reranker-v2-m3')
    expect(res.results[0].chunk.docId).toBe('doc-auth-spec')
    expect(res.results[0].rerankScore).toBeGreaterThanOrEqual(0.95)
    expect(res.disambiguation.rewrittenQueries).toContain('Single-Flight 401 刷新')
  })
})
