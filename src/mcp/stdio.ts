import os from 'node:os'
import path from 'node:path'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { KnowledgeStore, LlamaInferenceHooks } from '../core'
import { createWaterproofMcpServer } from './serverFactory'

async function callDesktopInference<T>(
  store: KnowledgeStore,
  payload: Record<string, unknown>
): Promise<T | null> {
  try {
    const cfg = store.getMcpConfig()
    const host = cfg.host || '127.0.0.1'
    const port = cfg.port || 3344
    const res = await fetch(`http://${host}:${port}/internal/inference`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(45_000)
    })
    if (!res.ok) return null
    const json = (await res.json()) as { ok?: boolean; result?: T | null }
    return json.ok ? (json.result ?? null) : null
  } catch {
    return null
  }
}

/**
 * 独立 stdio 模式 MCP Server 入口：
 * 可直接配置到 Claude Desktop / Cursor / Antigravity 的 command 中，
 * 自动读取共享本地知识库索引，并在桌面端运行时直连复用其常驻内存 GGUF 推理与缓存。
 */
async function main() {
  const defaultAppData =
    process.env.APPDATA ||
    (process.platform === 'darwin'
      ? path.join(os.homedir(), 'Library', 'Application Support')
      : path.join(os.homedir(), '.config'))

  const dataDir =
    process.env.WATERPROOF_DATA_DIR || path.join(defaultAppData, 'waterproof-kb')

  const store = new KnowledgeStore(dataDir, { seedIfEmpty: true })
  const inference: LlamaInferenceHooks = {
    embedTexts: (texts) =>
      callDesktopInference<{ vectors: number[][]; modelId: string }>(store, {
        action: 'embed',
        texts
      }),
    rerankDocuments: (query, documents) =>
      callDesktopInference<{ scores: number[]; modelId: string }>(store, {
        action: 'rerank',
        query,
        documents
      }),
    disambiguateWithLlm: (query, candidates) =>
      callDesktopInference<{
        selectedLabel: string
        rewrittenQueries: string[]
        modelId: string
      }>(store, {
        action: 'disambiguate',
        query,
        candidates
      })
  }

  const server = createWaterproofMcpServer({
    store,
    transportKind: 'stdio',
    clientNameProvider: () => 'stdio Client',
    reloadBeforeRead: true,
    inference
  })

  const transport = new StdioServerTransport()
  await server.connect(transport)
}

main().catch((err) => {
  console.error('[Waterproof MCP stdio] Fatal error:', err)
  process.exit(1)
})
