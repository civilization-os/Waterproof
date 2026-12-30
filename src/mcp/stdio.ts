import os from 'node:os'
import path from 'node:path'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { KnowledgeStore, LlamaInferenceHooks, WorkspaceManager } from '../core'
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
 * 自动读取共享多工作区当前活跃分片索引，并在桌面端运行时直连复用其常驻内存 GGUF 推理与缓存。
 */
async function main() {
  const defaultAppData =
    process.env.APPDATA ||
    (process.platform === 'darwin'
      ? path.join(os.homedir(), 'Library', 'Application Support')
      : path.join(os.homedir(), '.config'))

  const dataDir =
    process.env.WATERPROOF_DATA_DIR || path.join(defaultAppData, 'waterproof-kb')

  const workspaceManager = new WorkspaceManager(dataDir, { seedIfEmpty: true })
  const store = new Proxy({} as KnowledgeStore, {
    get(_target, prop) {
      if (prop === 'reload') {
        return () => {
          workspaceManager.reloadActiveFromDisk()
        }
      }
      const current = workspaceManager.getActiveStore()
      const value = Reflect.get(current, prop, current)
      return typeof value === 'function' ? value.bind(current) : value
    }
  })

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

  const buildWorkspaceEntries = () => {
    workspaceManager.reloadActiveFromDisk()
    return workspaceManager.getWorkspaceListSnapshot().workspaces.map((ws) => ({
      id: ws.id,
      name: ws.name,
      kind: ws.kind,
      role: ws.myRole,
      isSelfHosted: ws.isSelfHosted,
      store: workspaceManager.getStore(ws.id)
    }))
  }

  const server = createWaterproofMcpServer({
    store,
    workspaceProvider: buildWorkspaceEntries,
    activeWorkspaceProvider: () => {
      workspaceManager.reloadActiveFromDisk()
      const active = workspaceManager.getActiveWorkspaceMeta()
      return {
        id: active.id,
        name: active.name,
        kind: active.kind,
        role: active.myRole,
        isSelfHosted: active.isSelfHosted,
        store: workspaceManager.getStore(active.id)
      }
    },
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
