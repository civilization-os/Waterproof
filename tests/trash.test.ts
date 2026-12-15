import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { KnowledgeStore } from '../src/core'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('KnowledgeStore 废纸篓还原与清理', () => {
  it('删除知识集与文档后会暂存至废纸篓，并支持完整还原或彻底清理', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'waterproof-trash-test-'))
    tempDirs.push(dir)

    const store = new KnowledgeStore(dir, { seedIfEmpty: true })
    const col = store.createCollection('临时归档知识集', '废纸篓测试', true)
    const { document } = store.upsertDocument({
      collectionId: col.id,
      title: 'trash-note.md',
      path: 'trash/trash-note.md',
      content: '# 废纸篓测试\n\n支持 [[TrashRestoreEntity]] 的完整还原与清理。'
    })

    // 1. 删除文档 -> 进入废纸篓
    expect(store.deleteDocument(document.id)).toBe(true)
    expect(store.getDocuments(col.id).length).toBe(0)
    expect(store.getTrash().length).toBe(1)
    const docTrashId = store.getTrash()[0].id

    // 2. 删除所属知识集 -> 一并进入废纸篓
    const colDel = store.deleteCollection(col.id)
    expect(colDel.deleted).toBe(true)
    expect(store.getCollections().some((c) => c.id === col.id)).toBe(false)
    expect(store.getTrash().length).toBe(2)

    // 3. 即使所属知识集不在了，单独还原文档也能自动重建所属知识集并恢复切片
    const restoredDocRes = store.restoreTrashItem(docTrashId)
    expect(restoredDocRes.restored).toBe(true)
    expect(restoredDocRes.kind).toBe('document')
    expect(restoredDocRes.restoredDocs).toBe(1)
    expect(store.getCollections().some((c) => c.id === col.id)).toBe(true)
    expect(store.getDocuments(col.id).some((d) => d.id === document.id)).toBe(true)
    expect(store.getChunks(document.id).length).toBeGreaterThan(0)
    expect(store.getTrash().length).toBe(1)

    // 4. 再次删除整个知识集，然后测试持久化重启后仍可从废纸篓还原
    const del2 = store.deleteCollection(col.id)
    expect(del2.deleted).toBe(true)
    expect(del2.deletedDocs).toBe(1)
    expect(store.getDocuments(col.id).length).toBe(0)

    const reloaded = new KnowledgeStore(dir, { seedIfEmpty: false })
    expect(reloaded.getTrash().length).toBe(2)
    const latestColTrash = reloaded.getTrash().find((t) => t.kind === 'collection')!
    const restoredColRes = reloaded.restoreTrashItem(latestColTrash.id)
    expect(restoredColRes.restored).toBe(true)
    expect(restoredColRes.restoredDocs).toBe(1)
    expect(reloaded.getCollections().some((c) => c.id === col.id)).toBe(true)
    expect(reloaded.getDocuments(col.id).length).toBe(1)

    // 5. 测试单条彻底清理与清空废纸篓
    const leftoverId = reloaded.getTrash()[0].id
    expect(reloaded.purgeTrashItem(leftoverId)).toBe(true)
    expect(reloaded.getTrash().length).toBe(0)

    reloaded.deleteDocument(document.id)
    expect(reloaded.getTrash().length).toBe(1)
    expect(reloaded.emptyTrash()).toBe(1)
    expect(reloaded.getTrash().length).toBe(0)
  })
})
