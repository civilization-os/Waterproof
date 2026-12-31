import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { KnowledgeStore, WorkspaceManager } from '../src/core'
import { CollabHostServer, CollabSyncClient } from '../src/collab'

const tempDirs: string[] = []
const cleanups: Array<() => Promise<unknown> | void> = []

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop()!
    await fn()
  }
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!
    fs.rmSync(d, { recursive: true, force: true })
  }
})

describe('文档工作台：单文档版本管理、层级重命名/跨集移动与本地资源', () => {
  it('支持单文档版本留痕、去重、里程碑打标签与一键回滚', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'waterproof-doc-ver-'))
    tempDirs.push(dir)

    const store = new KnowledgeStore(dir, { seedIfEmpty: false })
    const col = store.createCollection('核心文档', '测试集', true)

    // 1. 首次写入生成 v1
    const v1Res = store.upsertDocument({
      collectionId: col.id,
      title: '架构规范',
      path: 'arch/spec.md',
      content: '# 架构规范\n\n第一版正文内容\n第二行'
    })
    const docId = v1Res.document.id
    let versions = store.getDocumentVersions(docId)
    expect(versions.length).toBe(1)
    expect(versions[0].versionNumber).toBe(1)
    expect(versions[0].source).toBe('initial')

    // 2. 相同内容重复保存应自动去重，不产生垃圾版本
    store.upsertDocument({
      id: docId,
      collectionId: col.id,
      title: '架构规范',
      path: 'arch/spec.md',
      content: '# 架构规范\n\n第一版正文内容\n第二行'
    })
    expect(store.getDocumentVersions(docId).length).toBe(1)

    // 3. 修改内容并附带变更说明 -> 生成 v2，带行级增删统计
    store.upsertDocument({
      id: docId,
      collectionId: col.id,
      title: '架构规范',
      path: 'arch/spec.md',
      content: '# 架构规范\n\n第二版更新内容\n第二行\n新增监控章节',
      versionSummary: '补充可观测性章节'
    })
    versions = store.getDocumentVersions(docId)
    expect(versions.length).toBe(2)
    expect(versions[0].versionNumber).toBe(2)
    expect(versions[0].summary).toBe('补充可观测性章节')
    expect(versions[0].addedLines).toBeGreaterThan(0)
    expect(versions[0].removedLines).toBeGreaterThan(0)

    // 4. 给 v1 打里程碑标签
    const v1 = versions.find((v) => v.versionNumber === 1)!
    const tagged = store.tagDocumentVersion(docId, v1.id, '评审定稿')
    expect(tagged?.tag).toBe('评审定稿')

    // 5. 回滚至 v1 -> 内容恢复且追加 v3 (rollback)，不丢失 v2 历史
    const restored = await store.restoreDocumentVersion(docId, v1.id)
    expect(restored).not.toBeNull()
    expect(restored!.document.content).toContain('第一版正文内容')
    expect(restored!.version.versionNumber).toBe(3)
    expect(restored!.version.source).toBe('rollback')
    expect(restored!.version.restoredFromVersion).toBe(1)

    versions = store.getDocumentVersions(docId)
    expect(versions.length).toBe(3)
    expect(versions.find((v) => v.versionNumber === 1)?.tag).toBe('评审定稿')
  })

  it('支持文档重命名、文件夹级联重命名（防循环嵌套）以及跨知识集+跨目录移动', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'waterproof-doc-hier-'))
    tempDirs.push(dir)

    const store = new KnowledgeStore(dir, { seedIfEmpty: false })
    const colA = store.createCollection('知识集 A', '', true)
    const colB = store.createCollection('知识集 B', '', true)

    store.createFolder(colA.id, 'backend/auth/oauth2')
    const { document: doc } = store.upsertDocument({
      collectionId: colA.id,
      title: 'Token 指南',
      path: 'backend/auth/oauth2/token.md',
      content: '# Token 指南\n\n[[Refresh Token]] 说明'
    })

    // 1. 重命名文档标题与文件名，切片 docTitle/docPath 同步更新并记录 rename 版本
    const renamed = store.renameDocument(doc.id, 'OAuth2 刷新规范', 'refresh-guide.md')
    expect(renamed?.document.title).toBe('OAuth2 刷新规范')
    expect(renamed?.document.path).toBe('backend/auth/oauth2/refresh-guide.md')
    expect(store.getChunks(doc.id).every((c) => c.docPath === 'backend/auth/oauth2/refresh-guide.md')).toBe(true)
    expect(store.getDocumentVersions(doc.id)[0].source).toBe('rename')

    // 2. 文件夹级联重命名：backend/auth -> services/identity
    const folderRes = store.renameFolder(colA.id, 'backend/auth', 'services/identity')
    expect(folderRes.movedDocs).toBe(1)
    expect(store.getDocumentById(doc.id)?.path).toBe('services/identity/oauth2/refresh-guide.md')
    expect(store.getCollectionFolders(colA.id)).toContain('services/identity/oauth2')
    expect(store.getCollectionFolders(colA.id)).not.toContain('backend/auth/oauth2')

    // 3. 阻止把文件夹移动到自身子目录
    expect(() =>
      store.renameFolder(colA.id, 'services/identity', 'services/identity/sub')
    ).toThrow()

    // 4. 跨知识集 + 跨目录移动：colA -> colB/archive/2026
    const moved = store.moveDocumentTo(doc.id, colB.id, 'archive/2026')
    expect(moved?.document.collectionId).toBe(colB.id)
    expect(moved?.document.path).toBe('archive/2026/refresh-guide.md')
    expect(store.getChunks(doc.id).every((c) => c.collectionId === colB.id)).toBe(true)
    expect(store.getCollectionFolders(colB.id)).toContain('archive/2026')
  })

  it('支持工作区图片资源保存/读取并拦截路径穿越，以及双节点协同拉取版本历史与图片', async () => {
    const hostDir = fs.mkdtempSync(path.join(os.tmpdir(), 'waterproof-host-wb-'))
    const memberDir = fs.mkdtempSync(path.join(os.tmpdir(), 'waterproof-member-wb-'))
    tempDirs.push(hostDir, memberDir)

    const hostWm = new WorkspaceManager(hostDir, { seedIfEmpty: false })
    const team = hostWm.createTeamWorkspace({
      name: '文档协同验证组',
      joinPolicy: 'open'
    })
    const hostStore = hostWm.getStore(team.id)
    const colId = hostStore.getCollections()[0].id

    // 保存 1x1 透明 PNG 资源并校验读取 + 路径穿越拦截
    const tinyPngBase64 =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='
    const saved = hostStore.saveAsset('arch.png', tinyPngBase64)
    expect(saved.relativePath).toMatch(/^assets\/img_.*\.png$/)
    const loaded = hostStore.readAsset(saved.relativePath)
    expect(loaded?.mimeType).toBe('image/png')
    expect(loaded?.dataUrl.startsWith('data:image/png;base64,')).toBe(true)
    expect(hostStore.readAsset('../manifest.json')).toBeNull()
    expect(hostStore.readAsset('sub/evil.png')).toBeNull()

    const { document: doc } = hostStore.upsertDocument({
      collectionId: colId,
      title: '带图设计稿',
      path: 'design.md',
      content: `# 带图设计稿\n\n![arch](${saved.relativePath})`
    })
    hostStore.upsertDocument({
      id: doc.id,
      collectionId: colId,
      title: '带图设计稿',
      path: 'design.md',
      content: `# 带图设计稿\n\n![arch](${saved.relativePath})\n\n补充压测数据`,
      versionSummary: '补充压测结论'
    })

    // 启动 Host 服务，成员加入后可远端读取文档版本历史与工作区图片资源
    const port = 38500 + Math.floor(Math.random() * 500)
    const hostServer = new CollabHostServer(hostWm, { port, bindHost: '127.0.0.1' })
    await hostServer.start()
    cleanups.push(() => hostServer.stop())

    const memberWm = new WorkspaceManager(memberDir, { seedIfEmpty: false })
    const syncClient = new CollabSyncClient(memberWm)
    cleanups.push(() => syncClient.dispose())

    const joined = await syncClient.joinProject({
      hostUrl: `http://127.0.0.1:${port}`,
      workspaceId: team.id
    })
    expect(joined.status).toBe('joined')

    const remoteVersions = await syncClient.remoteGetDocumentVersions(team.id, doc.id)
    expect(remoteVersions.length).toBe(2)
    expect(remoteVersions[0].versionNumber).toBe(2)
    expect(remoteVersions[0].summary).toBe('补充压测结论')

    const remoteImg = await syncClient.remoteFetchAsset(team.id, saved.relativePath)
    expect(remoteImg?.mimeType).toBe('image/png')
    expect(remoteImg?.dataUrl).toBe(loaded?.dataUrl)
  })
})
