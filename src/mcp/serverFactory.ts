import fs from 'node:fs'
import path from 'node:path'
import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import {
  KnowledgeStore,
  LlamaInferenceHooks,
  McpCallLog,
  McpToolName,
  RagProfile,
  RecallEvalCase,
  UpsertDocumentInput,
  evaluateRagRecall,
  expandConstellationNeighborhood,
  runAdvancedRagSearch,
  searchOptimalRagProfile,
  slugEntityId
} from '../core'

export interface McpFactoryOptions {
  store: KnowledgeStore
  transportKind: 'http' | 'stdio'
  clientNameProvider?: () => string
  onLog?: (log: McpCallLog) => void
  reloadBeforeRead?: boolean
  inference?: LlamaInferenceHooks
}

/**
 * 构建绑定到指定 KnowledgeStore 的标准 MCP Server 实例。
 * 所有工具均校验桌面端设置的启用开关与知识集暴露白名单。
 */
export function createWaterproofMcpServer(options: McpFactoryOptions): McpServer {
  const { store, transportKind, onLog, reloadBeforeRead = false } = options

  const server = new McpServer(
    {
      name: 'waterproof-kb',
      version: '1.0.0'
    },
    {
      capabilities: {
        tools: {},
        resources: {}
      }
    }
  )

  const recordLog = (
    toolName: McpToolName,
    args: unknown,
    responsePayload: unknown,
    latencyMs: number,
    status: 'ok' | 'error',
    resultSummary: string
  ) => {
    const log: McpCallLog = {
      id: `log-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      clientName: options.clientNameProvider?.() || (transportKind === 'stdio' ? 'stdio Client' : 'MCP HTTP Client'),
      transport: transportKind,
      method: 'tools/call',
      toolName,
      paramsSummary: JSON.stringify(args).slice(0, 90),
      requestPayload: {
        jsonrpc: '2.0',
        method: 'tools/call',
        params: { name: toolName, arguments: args }
      },
      responsePayload,
      latencyMs,
      status,
      resultSummary
    }
    store.appendMcpLog(log)
    onLog?.(log)
  }

  const isToolEnabled = (name: McpToolName): boolean => {
    if (reloadBeforeRead) store.reload()
    const cfg = store.getMcpConfig()
    const found = cfg.tools.find((t) => t.name === name)
    return found ? found.enabled : false
  }

  // 1. search_knowledge — 高级 RAG（消歧 + 混合召回 + 重排序）
  server.registerTool(
    'search_knowledge',
    {
      title: '高级知识检索',
      description:
        '在本地知识库中执行包含意图消歧、BM25+语义向量+知识星图三路召回、RRF 融合与重排序的高级检索。仅检索对 MCP 暴露的知识集。',
      inputSchema: {
        query: z.string().min(1).describe('用户的自然语言检索问题或关键词'),
        top_k: z.number().int().min(1).max(15).optional().describe('返回切片数量上限，默认 5'),
        collection_ids: z.array(z.string()).optional().describe('可选：限定知识集 ID 列表'),
        focus_entity: z.string().optional().describe('可选：消歧聚焦的实体名称（如 "Refresh Token"）')
      }
    },
    async (args) => {
      const t0 = performance.now()
      if (!isToolEnabled('search_knowledge')) {
        const msg = 'Tool "search_knowledge" is currently disabled in Waterproof.'
        recordLog('search_knowledge', args, { error: msg }, 1, 'error', 'Disabled by user')
        return { isError: true, content: [{ type: 'text', text: msg }] }
      }

      const cfg = store.getMcpConfig()
      const selectedEntityId = args.focus_entity ? slugEntityId(args.focus_entity) : null
      const res = await runAdvancedRagSearch(
        {
          chunks: store.getChunks(),
          collections: store.getCollections(),
          graph: store.getConstellation(),
          externalRerankUrl: cfg.externalRerankUrl,
          externalRerankModel: cfg.externalRerankModel,
          inference: options.inference,
          ragProfile: store.getRagProfile()
        },
        {
          query: args.query,
          topK: args.top_k ?? 5,
          collectionIds: args.collection_ids,
          selectedEntityId,
          mcpExposedOnly: true
        }
      )

      const compact = {
        disambiguation: {
          ambiguousTerms: res.disambiguation.ambiguousTerms,
          selectedEntity:
            res.disambiguation.candidates.find(
              (c) => c.entityId === res.disambiguation.selectedEntityId
            )?.label ?? null,
          excludedTerms: res.disambiguation.excludedTerms,
          rewrittenQueries: res.disambiguation.rewrittenQueries
        },
        stats: res.stats,
        matches: res.results.map((r) => ({
          chunkId: r.chunk.id,
          docPath: r.chunk.docPath,
          headingPath: r.chunk.headingPath,
          rerankScore: r.rerankScore,
          rankDelta: r.rankDelta,
          reasons: r.rerankReasons,
          content: r.chunk.content
        }))
      }

      const latency = Math.max(1, Math.round(performance.now() - t0))
      recordLog(
        'search_knowledge',
        args,
        compact,
        latency,
        'ok',
        `${res.results.length} chunks · ${res.stats.rerankModel}`
      )

      return {
        content: [{ type: 'text', text: JSON.stringify(compact, null, 2) }]
      }
    }
  )

  // 2. read_document_chunk — 按切片 ID 或路径读取相邻上下文
  server.registerTool(
    'read_document_chunk',
    {
      title: '读取切片上下文',
      description: '读取指定切片 ID 或文档路径对应的正文内容及其前后相邻切片上下文。',
      inputSchema: {
        chunk_or_path: z.string().min(1).describe('切片 ID（如 doc-auth-spec#c1）或文档路径')
      }
    },
    async (args) => {
      const t0 = performance.now()
      if (!isToolEnabled('read_document_chunk')) {
        const msg = 'Tool "read_document_chunk" is disabled.'
        recordLog('read_document_chunk', args, { error: msg }, 1, 'error', 'Disabled')
        return { isError: true, content: [{ type: 'text', text: msg }] }
      }

      const found = store.getChunkWithNeighbors(args.chunk_or_path)
      if (!found.target || !found.document) {
        const msg = `Chunk or document not found: ${args.chunk_or_path}`
        recordLog('read_document_chunk', args, { error: msg }, 1, 'error', 'Not found')
        return { isError: true, content: [{ type: 'text', text: msg }] }
      }

      const col = store
        .getCollections()
        .find((c) => c.id === found.document!.collectionId)
      if (!col?.mcpExposed) {
        const msg = 'Access denied: this collection is marked private and excluded from MCP.'
        recordLog('read_document_chunk', args, { error: msg }, 1, 'error', 'Private collection')
        return { isError: true, content: [{ type: 'text', text: msg }] }
      }

      const payload = {
        docPath: found.document.path,
        target: {
          id: found.target.id,
          headingPath: found.target.headingPath,
          lines: `${found.target.startLine}-${found.target.endLine}`,
          content: found.target.content
        },
        previousChunk: found.previous
          ? { id: found.previous.id, content: found.previous.content }
          : null,
        nextChunk: found.next
          ? { id: found.next.id, content: found.next.content }
          : null
      }

      const latency = Math.max(1, Math.round(performance.now() - t0))
      recordLog(
        'read_document_chunk',
        args,
        { docPath: payload.docPath, chunkId: found.target.id },
        latency,
        'ok',
        `${found.target.id}`
      )

      return {
        content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }]
      }
    }
  )

  // 3. list_collections — 获取开放给 MCP 的知识集和文档清单
  server.registerTool(
    'list_collections',
    {
      title: '列出知识集与文档',
      description: '列出当前已向 MCP 开放的所有知识集及其中包含的文档清单。',
      inputSchema: {}
    },
    async (args) => {
      const t0 = performance.now()
      if (!isToolEnabled('list_collections')) {
        const msg = 'Tool "list_collections" is disabled.'
        recordLog('list_collections', args, { error: msg }, 1, 'error', 'Disabled')
        return { isError: true, content: [{ type: 'text', text: msg }] }
      }

      const cols = store.getCollections().filter((c) => c.mcpExposed)
      const docs = store.getDocuments()
      const payload = cols.map((col) => ({
        id: col.id,
        name: col.name,
        description: col.description,
        documents: docs
          .filter((d) => d.collectionId === col.id)
          .map((d) => ({
            id: d.id,
            title: d.title,
            path: d.path,
            entities: d.entities
          }))
      }))

      const latency = Math.max(1, Math.round(performance.now() - t0))
      recordLog(
        'list_collections',
        args,
        { collectionCount: payload.length },
        latency,
        'ok',
        `${payload.length} collections`
      )

      return {
        content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }]
      }
    }
  )

  // 4. explore_constellation — 查询实体在知识星图中的邻域关系与消歧别名
  server.registerTool(
    'explore_constellation',
    {
      title: '探索知识星图邻域',
      description: '在本地知识星图中查询实体的歧义别名、一跳邻接概念与强关联文档。',
      inputSchema: {
        entity: z.string().min(1).describe('实体名称或关键词（如 "Refresh Token" 或 "MCP 协议"）')
      }
    },
    async (args) => {
      const t0 = performance.now()
      if (!isToolEnabled('explore_constellation')) {
        const msg = 'Tool "explore_constellation" is disabled.'
        recordLog('explore_constellation', args, { error: msg }, 1, 'error', 'Disabled')
        return { isError: true, content: [{ type: 'text', text: msg }] }
      }

      const graph = store.getConstellation()
      const lower = args.entity.toLowerCase()
      const matched = graph.nodes.find(
        (n) =>
          n.label.toLowerCase() === lower ||
          n.label.toLowerCase().includes(lower) ||
          n.aliases.some((a) => a.toLowerCase().includes(lower))
      )

      if (!matched) {
        const msg = `No constellation node matched "${args.entity}"`
        recordLog('explore_constellation', args, { error: msg }, 1, 'error', 'Not found')
        return { isError: true, content: [{ type: 'text', text: msg }] }
      }

      const exposedIds = new Set(
        store
          .getCollections()
          .filter((c) => c.mcpExposed)
          .map((c) => c.id)
      )
      const exposedDocIds = new Set(
        store
          .getDocuments()
          .filter((d) => exposedIds.has(d.collectionId))
          .map((d) => d.id)
      )

      const neighborhood = expandConstellationNeighborhood(graph, [matched.id], 1)
      const neighbors = graph.nodes
        .filter((n) => {
          if (n.id === matched.id || !neighborhood.has(n.id)) return false
          // 过滤未对 MCP 开放的隐私文档节点
          if (n.kind === 'document' && !n.docIds.some((dId) => exposedDocIds.has(dId))) {
            return false
          }
          return true
        })
        .map((n) => ({
          id: n.id,
          label: n.label,
          kind: n.kind,
          score: Number((neighborhood.get(n.id) ?? 0).toFixed(2))
        }))
        .sort((a, b) => b.score - a.score)

      const payload = {
        node: {
          id: matched.id,
          label: matched.label,
          kind: matched.kind,
          aliases: matched.aliases,
          description: matched.description
        },
        relatedDocuments: matched.docIds
          .filter((dId) => exposedDocIds.has(dId))
          .map((dId) => {
            const d = store.getDocumentById(dId)
            return d ? { id: d.id, path: d.path, title: d.title } : null
          })
          .filter(Boolean),
        neighbors: neighbors.slice(0, 12)
      }

      const latency = Math.max(1, Math.round(performance.now() - t0))
      recordLog(
        'explore_constellation',
        args,
        { node: matched.label, neighborCount: payload.neighbors.length },
        latency,
        'ok',
        `${matched.label} · ${payload.neighbors.length} neighbors`
      )

      return {
        content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }]
      }
    }
  )

  // 5. upsert_memory_note — 写入知识笔记（受权限开关保护）
  server.registerTool(
    'upsert_memory_note',
    {
      title: '写入知识笔记',
      description: '向本地开放知识集中创建或更新一篇 Markdown 笔记并自动建立切片与星图索引。',
      inputSchema: {
        collection_id: z.string().min(1).describe('目标知识集 ID'),
        path: z.string().min(1).describe('笔记相对路径（如 notes/mcp-summary.md）'),
        content: z.string().min(1).describe('Markdown 正文内容')
      }
    },
    async (args) => {
      const t0 = performance.now()
      if (!isToolEnabled('upsert_memory_note')) {
        const msg =
          'Tool "upsert_memory_note" is disabled (write permission off). Enable it in Waterproof MCP Hub.'
        recordLog('upsert_memory_note', args, { error: msg }, 1, 'error', 'Write denied')
        return { isError: true, content: [{ type: 'text', text: msg }] }
      }

      const col = store.getCollections().find((c) => c.id === args.collection_id)
      if (!col || !col.mcpExposed) {
        const msg = `Target collection "${args.collection_id}" does not exist or is private.`
        recordLog('upsert_memory_note', args, { error: msg }, 1, 'error', 'Invalid collection')
        return { isError: true, content: [{ type: 'text', text: msg }] }
      }

      const title = args.path.split('/').pop() || 'untitled.md'
      const batch = await store.batchUpsertDocumentsAsync(
        [
          {
            collectionId: args.collection_id,
            title,
            path: args.path,
            content: args.content
          }
        ],
        options.inference?.embedTexts
      )
      const doc = batch.documents[0]
      const payload = {
        docId: doc.id,
        path: doc.path,
        chunkCount: batch.totalChunks,
        embeddingModel: batch.embeddingModel,
        extractedEntities: doc.entities,
        warnings: batch.warnings
      }
      const latency = Math.max(1, Math.round(performance.now() - t0))
      recordLog(
        'upsert_memory_note',
        { path: args.path, collection_id: args.collection_id },
        payload,
        latency,
        'ok',
        `Indexed ${batch.totalChunks} chunks (${batch.embeddingModel})`
      )

      return {
        content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }]
      }
    }
  )

  // 6. batch_import_documents — AI 批量导入文档或本地目录并实时向量化
  server.registerTool(
    'batch_import_documents',
    {
      title: '批量导入文档入库',
      description:
        '支持 AI 一次性传入多篇文档内容或指定本地目录路径进行批量切片、构建星图并使用当前活跃本地模型生成向量。仅限对 MCP 开放的知识集。',
      inputSchema: {
        collection_id: z.string().min(1).describe('目标知识集 ID（必须对 MCP 开放）'),
        documents: z
          .array(
            z.object({
              path: z.string().min(1).describe('文档相对路径，如 specs/api.md'),
              content: z.string().min(1).describe('文档完整内容'),
              title: z.string().optional().describe('可选标题，默认取文件名')
            })
          )
          .optional()
          .describe('直接提供的文档列表'),
        directory_path: z
          .string()
          .optional()
          .describe('可选：直接扫描导入本地文件夹中的 Markdown/TXT/JSON/代码文件')
      }
    },
    async (args) => {
      const t0 = performance.now()
      if (!isToolEnabled('batch_import_documents')) {
        const msg = 'Tool "batch_import_documents" is disabled in Waterproof MCP Hub.'
        recordLog('batch_import_documents', args, { error: msg }, 1, 'error', 'Disabled')
        return { isError: true, content: [{ type: 'text', text: msg }] }
      }

      const col = store.getCollections().find((c) => c.id === args.collection_id)
      if (!col || !col.mcpExposed) {
        const msg = `Target collection "${args.collection_id}" does not exist or is private.`
        recordLog('batch_import_documents', args, { error: msg }, 1, 'error', 'Invalid collection')
        return { isError: true, content: [{ type: 'text', text: msg }] }
      }

      const inputs: UpsertDocumentInput[] = []
      if (args.documents && args.documents.length > 0) {
        for (const d of args.documents) {
          inputs.push({
            collectionId: args.collection_id,
            title: d.title || d.path.split('/').pop() || 'untitled.md',
            path: d.path,
            content: d.content
          })
        }
      }

      if (args.directory_path) {
        if (!fs.existsSync(args.directory_path)) {
          const msg = `Directory not found: ${args.directory_path}`
          recordLog('batch_import_documents', args, { error: msg }, 1, 'error', 'Dir not found')
          return { isError: true, content: [{ type: 'text', text: msg }] }
        }
        const supportedExts = new Set(['.md', '.mdx', '.txt', '.json', '.ts', '.tsx', '.js', '.py', '.go'])
        const walk = (dir: string, base: string) => {
          for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            if (inputs.length >= 200) break
            if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === 'dist') {
              continue
            }
            const full = path.join(dir, entry.name)
            if (entry.isDirectory()) {
              walk(full, base)
            } else if (entry.isFile() && supportedExts.has(path.extname(entry.name).toLowerCase())) {
              const stat = fs.statSync(full)
              if (stat.size <= 2 * 1024 * 1024) {
                inputs.push({
                  collectionId: args.collection_id,
                  title: entry.name,
                  path: path.relative(base, full).replace(/\\/g, '/'),
                  content: fs.readFileSync(full, 'utf-8')
                })
              }
            }
          }
        }
        walk(args.directory_path, args.directory_path)
      }

      if (inputs.length === 0) {
        const msg = 'No valid documents provided or found in directory.'
        recordLog('batch_import_documents', args, { error: msg }, 1, 'error', 'Empty batch')
        return { isError: true, content: [{ type: 'text', text: msg }] }
      }

      const res = await store.batchUpsertDocumentsAsync(inputs, options.inference?.embedTexts)
      const payload = {
        importedCount: res.documents.length,
        totalChunks: res.totalChunks,
        embeddingModel: res.embeddingModel,
        warnings: res.warnings,
        documents: res.documents.map((d) => ({
          id: d.id,
          path: d.path,
          entities: d.entities
        }))
      }
      const latency = Math.max(1, Math.round(performance.now() - t0))
      recordLog(
        'batch_import_documents',
        { collection_id: args.collection_id, count: inputs.length },
        { importedCount: payload.importedCount, totalChunks: payload.totalChunks, embeddingModel: payload.embeddingModel },
        latency,
        'ok',
        `${payload.importedCount} docs · ${payload.totalChunks} chunks`
      )

      return { content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }] }
    }
  )

  // 7. manage_collection — 创建、查询或删除开放知识集
  server.registerTool(
    'manage_collection',
    {
      title: '管理知识集',
      description:
        '供 AI 创建、查询或删除对 MCP 开放的知识集（禁止通过 MCP 读取、开放或删除隐私知识集）。',
      inputSchema: {
        action: z.enum(['create', 'list', 'delete']).describe('操作类型：create、list 或 delete'),
        collection_id: z
          .string()
          .optional()
          .describe('目标知识集 ID（action=delete 时优先按此字段匹配）'),
        name: z.string().optional().describe('知识集名称（create 时必填，delete 时可按名称匹配）'),
        description: z.string().optional().describe('知识集描述')
      }
    },
    async (args) => {
      const t0 = performance.now()
      if (!isToolEnabled('manage_collection')) {
        const msg = 'Tool "manage_collection" is disabled.'
        recordLog('manage_collection', args, { error: msg }, 1, 'error', 'Disabled')
        return { isError: true, content: [{ type: 'text', text: msg }] }
      }

      if (args.action === 'list') {
        const list = store
          .getCollections()
          .filter((c) => c.mcpExposed)
          .map((c) => ({
            id: c.id,
            name: c.name,
            description: c.description,
            docCount: store.getDocuments(c.id).length
          }))
        const latency = Math.max(1, Math.round(performance.now() - t0))
        recordLog('manage_collection', args, { count: list.length }, latency, 'ok', `${list.length} collections`)
        return { content: [{ type: 'text', text: JSON.stringify(list, null, 2) }] }
      }

      if (args.action === 'delete') {
        const target = store.getCollections().find((c) => {
          if (args.collection_id?.trim()) return c.id === args.collection_id.trim()
          if (args.name?.trim()) return c.name.toLowerCase() === args.name.trim().toLowerCase()
          return false
        })
        if (!target) {
          const msg = `Collection not found: ${args.collection_id || args.name || '(missing id/name)'}`
          recordLog('manage_collection', args, { error: msg }, 1, 'error', 'Not found')
          return { isError: true, content: [{ type: 'text', text: msg }] }
        }
        if (!target.mcpExposed) {
          const msg = `Access denied: cannot delete private collection "${target.name}" via MCP.`
          recordLog('manage_collection', args, { error: msg }, 1, 'error', 'Private collection')
          return { isError: true, content: [{ type: 'text', text: msg }] }
        }
        const res = store.deleteCollection(target.id)
        const latency = Math.max(1, Math.round(performance.now() - t0))
        recordLog(
          'manage_collection',
          args,
          { id: target.id, name: target.name, ...res },
          latency,
          'ok',
          `Deleted ${target.name} (${res.deletedDocs} docs)`
        )
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({ id: target.id, name: target.name, ...res }, null, 2)
            }
          ]
        }
      }

      if (!args.name?.trim()) {
        const msg = 'Field "name" is required when action="create".'
        recordLog('manage_collection', args, { error: msg }, 1, 'error', 'Missing name')
        return { isError: true, content: [{ type: 'text', text: msg }] }
      }

      const existing = store
        .getCollections()
        .find((c) => c.name.toLowerCase() === args.name!.trim().toLowerCase())
      if (existing) {
        if (!existing.mcpExposed) {
          const msg = `Collection "${existing.name}" already exists and is marked private.`
          recordLog('manage_collection', args, { error: msg }, 1, 'error', 'Private collision')
          return { isError: true, content: [{ type: 'text', text: msg }] }
        }
        return { content: [{ type: 'text', text: JSON.stringify(existing, null, 2) }] }
      }

      const created = store.createCollection(args.name.trim(), args.description || '', true)
      const latency = Math.max(1, Math.round(performance.now() - t0))
      recordLog('manage_collection', args, created, latency, 'ok', `Created ${created.id}`)
      return { content: [{ type: 'text', text: JSON.stringify(created, null, 2) }] }
    }
  )

  // 8. delete_document — 删除开放知识集中的指定文档
  server.registerTool(
    'delete_document',
    {
      title: '删除文档',
      description: '从对 MCP 开放的知识集中删除指定文档及其切片索引（默认关闭，需在界面开启写权限）。',
      inputSchema: {
        doc_id_or_path: z.string().min(1).describe('文档 ID 或相对路径')
      }
    },
    async (args) => {
      const t0 = performance.now()
      if (!isToolEnabled('delete_document')) {
        const msg = 'Tool "delete_document" is disabled in Waterproof MCP Hub.'
        recordLog('delete_document', args, { error: msg }, 1, 'error', 'Disabled')
        return { isError: true, content: [{ type: 'text', text: msg }] }
      }

      const doc = store
        .getDocuments()
        .find((d) => d.id === args.doc_id_or_path || d.path === args.doc_id_or_path)
      if (!doc) {
        const msg = `Document not found: ${args.doc_id_or_path}`
        recordLog('delete_document', args, { error: msg }, 1, 'error', 'Not found')
        return { isError: true, content: [{ type: 'text', text: msg }] }
      }
      const col = store.getCollections().find((c) => c.id === doc.collectionId)
      if (!col?.mcpExposed) {
        const msg = 'Access denied: cannot delete document inside a private collection.'
        recordLog('delete_document', args, { error: msg }, 1, 'error', 'Private collection')
        return { isError: true, content: [{ type: 'text', text: msg }] }
      }

      const ok = store.deleteDocument(doc.id)
      const latency = Math.max(1, Math.round(performance.now() - t0))
      recordLog('delete_document', args, { deleted: ok, docId: doc.id }, latency, 'ok', `Deleted ${doc.path}`)
      return { content: [{ type: 'text', text: JSON.stringify({ deleted: ok, docId: doc.id, path: doc.path }, null, 2) }] }
    }
  )

  // 9. diagnose_kb_health — 诊断知识库切片、向量维度与实体质量
  server.registerTool(
    'diagnose_kb_health',
    {
      title: '诊断知识库与切片质量',
      description: '分析当前知识库切片大小分布、向量维度一致性（检测是否需要重建向量）、孤立文档以及当前 RAG 调优配置。',
      inputSchema: {}
    },
    async (args) => {
      const t0 = performance.now()
      if (!isToolEnabled('diagnose_kb_health')) {
        const msg = 'Tool "diagnose_kb_health" is disabled.'
        recordLog('diagnose_kb_health', args, { error: msg }, 1, 'error', 'Disabled')
        return { isError: true, content: [{ type: 'text', text: msg }] }
      }

      let activeDim: number | undefined
      let activeEmbeddingModel = 'local-cross-lingual-fallback'
      if (options.inference?.embedTexts) {
        const probe = await options.inference.embedTexts(['probe']).catch(() => null)
        if (probe?.vectors?.[0]?.length) {
          activeDim = probe.vectors[0].length
          activeEmbeddingModel = probe.modelId
        }
      }

      const health = store.diagnoseHealth(activeDim)
      const recommendations: string[] = []
      if (!health.dimensionAligned || health.mismatchedVectorCount > 0) {
        recommendations.push(
          `检测到 ${health.mismatchedVectorCount} 个切片向量维度与当前活跃模型 (${activeEmbeddingModel}, ${activeDim}d) 不一致，建议调用 reindex_knowledge_base 工具重建向量索引。`
        )
      }
      if (health.oversizedCount > 0) {
        recommendations.push(`存在 ${health.oversizedCount} 个过长切片，可调小 targetTokens。`)
      }
      if (health.orphanDocumentPaths.length > 0) {
        recommendations.push(
          `有 ${health.orphanDocumentPaths.length} 篇文档未抽取到实体，可为其补充标题或 [[双链]] 以提升星图扩展召回。`
        )
      }

      const payload = {
        activeEmbeddingModel,
        expectedVectorDim: activeDim ?? health.vectorDimensions[0] ?? 192,
        ...health,
        recommendations
      }
      const latency = Math.max(1, Math.round(performance.now() - t0))
      recordLog('diagnose_kb_health', args, { dimensionAligned: health.dimensionAligned, totalChunks: health.totalChunks }, latency, 'ok', `${health.totalChunks} chunks`)
      return { content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }] }
    }
  )

  // 10. evaluate_rag_recall — 测评 RAG 召回质量（Recall@K / MRR / NDCG@K）
  server.registerTool(
    'evaluate_rag_recall',
    {
      title: '测评 RAG 召回质量',
      description:
        '使用指定测试集（若未传则自动从文档生成基础评测集）运行完整 RAG 流水线，计算 Recall@K、MRR、NDCG@K 与错例诊断（missed_all vs demoted_below_k）。',
      inputSchema: {
        top_k: z.number().int().min(1).max(15).optional().describe('评测截断 K，默认 5'),
        cases: z
          .array(
            z.object({
              query: z.string().min(1),
              expected_doc_paths: z.array(z.string().min(1)).min(1),
              expected_keywords: z.array(z.string()).optional(),
              focus_entity: z.string().optional()
            })
          )
          .optional()
          .describe('自定义测评用例列表；留空则自动抽取当前知识库生成自检用例')
      }
    },
    async (args) => {
      const t0 = performance.now()
      if (!isToolEnabled('evaluate_rag_recall')) {
        const msg = 'Tool "evaluate_rag_recall" is disabled.'
        recordLog('evaluate_rag_recall', args, { error: msg }, 1, 'error', 'Disabled')
        return { isError: true, content: [{ type: 'text', text: msg }] }
      }

      const cfg = store.getMcpConfig()
      const evalCases: RecallEvalCase[] | undefined = args.cases?.map((c) => ({
        query: c.query,
        expectedDocPaths: c.expected_doc_paths,
        expectedKeywords: c.expected_keywords,
        focusEntity: c.focus_entity
      }))

      const summary = await evaluateRagRecall(
        {
          chunks: store.getChunks(),
          collections: store.getCollections(),
          graph: store.getConstellation(),
          documents: store.getDocuments(),
          ragProfile: store.getRagProfile(),
          inference: options.inference,
          externalRerankUrl: cfg.externalRerankUrl,
          externalRerankModel: cfg.externalRerankModel
        },
        evalCases,
        { topK: args.top_k ?? 5, mcpExposedOnly: true }
      )

      const latency = Math.max(1, Math.round(performance.now() - t0))
      recordLog(
        'evaluate_rag_recall',
        { caseCount: summary.totalCases, top_k: summary.topK },
        {
          recallAtK: summary.recallAtK,
          mrr: summary.mrr,
          ndcgAtK: summary.ndcgAtK,
          compositeScore: summary.compositeScore
        },
        latency,
        'ok',
        `Recall@${summary.topK}=${(summary.recallAtK * 100).toFixed(0)}% MRR=${summary.mrr}`
      )

      return { content: [{ type: 'text', text: JSON.stringify(summary, null, 2) }] }
    }
  )

  // 11. get_rag_profile — 查看当前生效的 RAG 调优参数
  server.registerTool(
    'get_rag_profile',
    {
      title: '读取 RAG 检索调优参数',
      description: '查看当前生效的切片大小、重叠行数、BM25/向量/星图融合权重、RRF k 值与重排序融合比例。',
      inputSchema: {}
    },
    async (args) => {
      const t0 = performance.now()
      if (!isToolEnabled('get_rag_profile')) {
        const msg = 'Tool "get_rag_profile" is disabled.'
        recordLog('get_rag_profile', args, { error: msg }, 1, 'error', 'Disabled')
        return { isError: true, content: [{ type: 'text', text: msg }] }
      }
      const profile = store.getRagProfile()
      const latency = Math.max(1, Math.round(performance.now() - t0))
      recordLog('get_rag_profile', args, profile, latency, 'ok', `tokens=${profile.targetTokens}`)
      return { content: [{ type: 'text', text: JSON.stringify(profile, null, 2) }] }
    }
  )

  // 12. optimize_rag_profile — 基于测评指标自动寻优或应用指定参数策略
  server.registerTool(
    'optimize_rag_profile',
    {
      title: '按测评质量优化 RAG 参数',
      description:
        '支持两种模式：auto_search（在测评集上对比多组融合/重排策略并择优应用）或 manual（手动调整融合权重、RRF k、切片 target_tokens 并可选立即重切重建向量索引）。',
      inputSchema: {
        mode: z.enum(['auto_search', 'manual']).default('auto_search').describe('调优模式'),
        top_k: z.number().int().min(1).max(15).optional().describe('寻优评估 K 值，默认 5'),
        apply: z.boolean().optional().describe('auto_search 模式下是否将更优配置持久化生效，默认 true'),
        cases: z
          .array(
            z.object({
              query: z.string().min(1),
              expected_doc_paths: z.array(z.string().min(1)).min(1),
              expected_keywords: z.array(z.string()).optional(),
              focus_entity: z.string().optional()
            })
          )
          .optional()
          .describe('auto_search 使用的评测集（留空自动生成）'),
        bm25_weight: z.number().min(0).max(3).optional(),
        vector_weight: z.number().min(0).max(3).optional(),
        graph_weight: z.number().min(0).max(3).optional(),
        rrf_k: z.number().int().min(5).max(120).optional(),
        rerank_weight: z.number().min(0).max(1).optional(),
        target_tokens: z.number().int().min(80).max(1024).optional(),
        overlap_lines: z.number().int().min(0).max(12).optional(),
        rechunk_and_reindex: z
          .boolean()
          .optional()
          .describe('当修改了 target_tokens 或需要统一向量维度时，是否立即重切片并重建全部向量索引'),
        note: z.string().optional()
      }
    },
    async (args) => {
      const t0 = performance.now()
      if (!isToolEnabled('optimize_rag_profile')) {
        const msg = 'Tool "optimize_rag_profile" is disabled.'
        recordLog('optimize_rag_profile', args, { error: msg }, 1, 'error', 'Disabled')
        return { isError: true, content: [{ type: 'text', text: msg }] }
      }

      const cfg = store.getMcpConfig()
      if (args.mode === 'manual') {
        const patch: Partial<RagProfile> = {}
        if (args.bm25_weight !== undefined) patch.bm25Weight = args.bm25_weight
        if (args.vector_weight !== undefined) patch.vectorWeight = args.vector_weight
        if (args.graph_weight !== undefined) patch.graphWeight = args.graph_weight
        if (args.rrf_k !== undefined) patch.rrfK = args.rrf_k
        if (args.rerank_weight !== undefined) patch.rerankWeight = args.rerank_weight
        if (args.target_tokens !== undefined) patch.targetTokens = args.target_tokens
        if (args.overlap_lines !== undefined) patch.overlapLines = args.overlap_lines
        if (args.note !== undefined) patch.note = args.note

        const updated = store.updateRagProfile(patch)
        let reindexResult: { docCount: number; chunkCount: number; usedModel: string } | null = null
        if (args.rechunk_and_reindex) {
          reindexResult = await store.rechunkAndReindexAll(options.inference?.embedTexts)
        }

        const payload = { mode: 'manual', profile: updated, reindexResult }
        const latency = Math.max(1, Math.round(performance.now() - t0))
        recordLog('optimize_rag_profile', args, payload, latency, 'ok', 'Manual profile applied')
        return { content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }] }
      }

      // auto_search 模式
      const evalCases: RecallEvalCase[] =
        args.cases?.map((c) => ({
          query: c.query,
          expectedDocPaths: c.expected_doc_paths,
          expectedKeywords: c.expected_keywords,
          focusEntity: c.focus_entity
        })) ?? []

      const opt = await searchOptimalRagProfile(
        {
          chunks: store.getChunks(),
          collections: store.getCollections(),
          graph: store.getConstellation(),
          documents: store.getDocuments(),
          ragProfile: store.getRagProfile(),
          inference: options.inference,
          externalRerankUrl: cfg.externalRerankUrl,
          externalRerankModel: cfg.externalRerankModel
        },
        evalCases,
        { topK: args.top_k ?? 5 }
      )

      const shouldApply = args.apply !== false
      let appliedProfile = store.getRagProfile()
      if (shouldApply && opt.improved) {
        appliedProfile = store.updateRagProfile(opt.best.profileUsed)
      }

      const payload = {
        mode: 'auto_search',
        improved: opt.improved,
        scoreDelta: opt.scoreDelta,
        applied: shouldApply && opt.improved,
        baselineMetrics: {
          recallAtK: opt.baseline.recallAtK,
          mrr: opt.baseline.mrr,
          ndcgAtK: opt.baseline.ndcgAtK,
          compositeScore: opt.baseline.compositeScore
        },
        bestMetrics: {
          recallAtK: opt.best.recallAtK,
          mrr: opt.best.mrr,
          ndcgAtK: opt.best.ndcgAtK,
          compositeScore: opt.best.compositeScore
        },
        triedProfiles: opt.triedProfiles,
        activeProfile: appliedProfile
      }

      const latency = Math.max(1, Math.round(performance.now() - t0))
      recordLog(
        'optimize_rag_profile',
        { mode: 'auto_search', cases: evalCases.length || 'auto' },
        { improved: opt.improved, scoreDelta: opt.scoreDelta },
        latency,
        'ok',
        opt.improved ? `+${opt.scoreDelta} score` : 'Baseline optimal'
      )

      return { content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }] }
    }
  )

  // 13. reindex_knowledge_base — 使用当前活跃模型全量重建向量索引
  server.registerTool(
    'reindex_knowledge_base',
    {
      title: '重建知识库向量索引',
      description:
        '使用当前活跃的本地 Embedding 模型（如 bge-small-zh / bge-m3）全量重建全部切片向量以对齐向量维度；可选同时按当前 RagProfile 重切分文档。',
      inputSchema: {
        rechunk: z
          .boolean()
          .optional()
          .describe('是否按当前 targetTokens / overlapLines 重新切分文档后再算向量，默认 false')
      }
    },
    async (args) => {
      const t0 = performance.now()
      if (!isToolEnabled('reindex_knowledge_base')) {
        const msg = 'Tool "reindex_knowledge_base" is disabled.'
        recordLog('reindex_knowledge_base', args, { error: msg }, 1, 'error', 'Disabled')
        return { isError: true, content: [{ type: 'text', text: msg }] }
      }

      const result = args.rechunk
        ? await store.rechunkAndReindexAll(options.inference?.embedTexts)
        : await store.reindexAllVectors(options.inference?.embedTexts)

      const health = store.diagnoseHealth()
      const payload = {
        ...result,
        vectorDimensions: health.vectorDimensions,
        dimensionAligned: health.dimensionAligned
      }
      const latency = Math.max(1, Math.round(performance.now() - t0))
      recordLog(
        'reindex_knowledge_base',
        args,
        payload,
        latency,
        'ok',
        `${result.chunkCount} chunks (${result.usedModel})`
      )

      return { content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }] }
    }
  )

  // 注册 MCP Resource 模板：按文档路径读取原文
  server.registerResource(
    'waterproof-document',
    new ResourceTemplate('waterproof://doc/{+path}', {
      list: async () => {
        if (reloadBeforeRead) store.reload()
        const exposed = new Set(
          store
            .getCollections()
            .filter((c) => c.mcpExposed)
            .map((c) => c.id)
        )
        return {
          resources: store
            .getDocuments()
            .filter((d) => exposed.has(d.collectionId))
            .map((d) => ({
              uri: `waterproof://doc/${d.path}`,
              name: d.title,
              mimeType: 'text/markdown'
            }))
        }
      }
    }),
    {
      title: 'Waterproof 本地知识文档',
      description: '读取已向 MCP 开放的本地知识库 Markdown 文档原文',
      mimeType: 'text/markdown'
    },
    async (uri, variables) => {
      if (reloadBeforeRead) store.reload()
      const docPath = String(variables.path ?? '')
      const exposed = new Set(
        store
          .getCollections()
          .filter((c) => c.mcpExposed)
          .map((c) => c.id)
      )
      const doc = store
        .getDocuments()
        .find((d) => d.path === docPath && exposed.has(d.collectionId))
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'text/markdown',
            text: doc ? doc.content : `Document not accessible: ${docPath}`
          }
        ]
      }
    }
  )

  return server
}
