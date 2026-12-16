import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { KnowledgeStore, runAdvancedRagSearch } from '../src/core'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('知识库多级目录层级与混合维度兼容检索', () => {
  it('支持多级文件夹创建、文档移动归档及按目录移入废纸篓', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'waterproof-hierarchy-test-'))
    tempDirs.push(dir)

    const store = new KnowledgeStore(dir, { seedIfEmpty: true })
    const col = store.createCollection('架构手册', '分层测试', true)

    // 1. 创建多级子文件夹并校验父级祖先链补齐
    store.createFolder(col.id, 'backend/gateway/rate-limit')
    const folders = store.getCollectionFolders(col.id)
    expect(folders).toContain('backend')
    expect(folders).toContain('backend/gateway')
    expect(folders).toContain('backend/gateway/rate-limit')

    // 2. 在根目录写入文档并移动到二级目录
    const { document } = store.upsertDocument({
      collectionId: col.id,
      title: 'limiter.md',
      path: 'limiter.md',
      content: '# 限流器\n\n[[TokenBucket]] 算法说明'
    })
    const moved = store.moveDocument(document.id, 'backend/gateway/rate-limit')
    expect(moved).not.toBeNull()
    expect(moved!.document.path).toBe('backend/gateway/rate-limit/limiter.md')
    expect(moved!.chunks.every((c) => c.docPath === 'backend/gateway/rate-limit/limiter.md')).toBe(
      true
    )

    // 3. 按文件夹删除 -> 文档进废纸篓，文件夹清理干净，还原后文档回位
    const del = store.deleteFolder(col.id, 'backend/gateway')
    expect(del.deletedDocs).toBe(1)
    expect(store.getDocuments(col.id).length).toBe(0)
    expect(store.getCollectionFolders(col.id)).toEqual(['backend'])
    expect(store.getTrash().length).toBe(1)

    const restored = store.restoreTrashItem(store.getTrash()[0].id)
    expect(restored.restored).toBe(true)
    expect(store.getDocuments(col.id)[0].path).toBe('backend/gateway/rate-limit/limiter.md')
  })

  it('当库内存在混合维度切片或自定义 GGUF 维度时仍能正确使用高维向量命中目标', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'waterproof-mixed-dim-'))
    tempDirs.push(dir)

    const store = new KnowledgeStore(dir, { seedIfEmpty: false })
    const col = store.createCollection('向量测试', '混合维度', true)

    // 先写入一篇 512d 兜底向量的旧文档（排在首位）
    store.upsertDocument({
      collectionId: col.id,
      title: 'legacy.md',
      path: 'legacy/legacy.md',
      content: '# 历史文档\n\n旧版 512 维切片'
    })

    // 再写入一篇 1024d 模型向量的文档
    const targetVec = new Array(1024).fill(0)
    targetVec[0] = 1
    await store.batchUpsertDocumentsAsync(
      [
        {
          collectionId: col.id,
          title: 'modern.md',
          path: 'modern/modern.md',
          content: '# 新版架构\n\n纯语义向量命中测试文档'
        }
      ],
      async (texts) => ({
        modelId: 'bge-m3-q4',
        vectors: texts.map(() => [...targetVec])
      })
    )

    const res = await runAdvancedRagSearch(
      {
        chunks: store.getChunks(),
        collections: store.getCollections(),
        graph: store.getConstellation(),
        inference: {
          embedTexts: async () => ({
            modelId: 'bge-m3-q4',
            vectors: [[...targetVec]]
          }),
          rerankDocuments: async (_q, docs) => ({
            modelId: 'bge-reranker-v2-m3-q4',
            scores: docs.map((d) => (d.includes('新版架构') ? 0.96 : 0.12))
          })
        }
      },
      {
        query: '测试查询',
        topK: 3
      }
    )

    expect(res.stats.rerankModel).toBe('bge-reranker-v2-m3-q4')
    expect(res.stats.vectorHits).toBeGreaterThan(0)
    expect(res.results[0].chunk.docPath).toBe('modern/modern.md')
    expect(res.results[0].vectorScore).toBeGreaterThan(0.9)
  })
})
