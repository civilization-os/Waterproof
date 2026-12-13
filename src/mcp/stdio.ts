import os from 'node:os'
import path from 'node:path'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { KnowledgeStore } from '../core'
import { createWaterproofMcpServer } from './serverFactory'

/**
 * 独立 stdio 模式 MCP Server 入口：
 * 可直接配置到 Claude Desktop / Cursor / Antigravity 的 command 中，
 * 自动读取与 Electron 桌面端共享的本地知识库索引目录。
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
  const server = createWaterproofMcpServer({
    store,
    transportKind: 'stdio',
    clientNameProvider: () => 'stdio Client',
    reloadBeforeRead: true
  })

  const transport = new StdioServerTransport()
  await server.connect(transport)
}

main().catch((err) => {
  console.error('[Waterproof MCP stdio] Fatal error:', err)
  process.exit(1)
})
