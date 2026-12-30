import http from 'node:http'
import { randomUUID } from 'node:crypto'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { KnowledgeStore, LlamaInferenceHooks, McpCallLog, McpServerStatus } from '../core'
import { createWaterproofMcpServer, McpWorkspaceEntry } from './serverFactory'

interface SessionEntry {
  server: McpServer
  transport: StreamableHTTPServerTransport
  clientLabel: string
}

/**
 * Electron 主进程内嵌的本地 Streamable HTTP / SSE MCP Server。
 * 默认仅绑定 127.0.0.1 回环地址，支持多会话管理、多工作区聚合路由与实时调用日志回调。
 */
export class WaterproofMcpHttpServer {
  private httpServer: http.Server | null = null
  private sessions = new Map<string, SessionEntry>()
  private status: McpServerStatus
  private onLogCallback?: (log: McpCallLog) => void
  private onStatusChange?: (status: McpServerStatus) => void
  private inference?: LlamaInferenceHooks
  private workspaceProvider?: () => McpWorkspaceEntry[]
  private activeWorkspaceProvider?: () => McpWorkspaceEntry | undefined

  constructor(
    private readonly store: KnowledgeStore,
    callbacks?: {
      onLog?: (log: McpCallLog) => void
      onStatusChange?: (status: McpServerStatus) => void
      inference?: LlamaInferenceHooks
      workspaceProvider?: () => McpWorkspaceEntry[]
      activeWorkspaceProvider?: () => McpWorkspaceEntry | undefined
    }
  ) {
    this.onLogCallback = callbacks?.onLog
    this.onStatusChange = callbacks?.onStatusChange
    this.inference = callbacks?.inference
    this.workspaceProvider = callbacks?.workspaceProvider
    this.activeWorkspaceProvider = callbacks?.activeWorkspaceProvider
    const cfg = this.store.getMcpConfig()
    this.status = {
      running: false,
      url: `http://${cfg.host}:${cfg.port}/mcp`,
      port: cfg.port,
      activeSessions: 0,
      connectedClients: []
    }
  }

  public getStatus(): McpServerStatus {
    return {
      ...this.status,
      activeSessions: this.sessions.size,
      connectedClients: Array.from(this.sessions.values()).map((s) => s.clientLabel)
    }
  }

  private emitStatus() {
    this.onStatusChange?.(this.getStatus())
  }

  public async start(): Promise<McpServerStatus> {
    if (this.httpServer) return this.getStatus()
    const cfg = this.store.getMcpConfig()

    this.httpServer = http.createServer(async (req, res) => {
      // 允许本地桌面/浏览器调试端跨域预检
      res.setHeader('Access-Control-Allow-Origin', '*')
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS')
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, mcp-session-id, Accept')
      res.setHeader('Access-Control-Expose-Headers', 'mcp-session-id')

      if (req.method === 'OPTIONS') {
        res.writeHead(204)
        res.end()
        return
      }

      const urlPath = (req.url || '/').split('?')[0]
      if (urlPath === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ ok: true, ...this.getStatus() }))
        return
      }

      // 仅供本机 stdio MCP 进程复用桌面端常驻内存的 GGUF 模型与 LRU 缓存
      if (urlPath === '/internal/inference' && req.method === 'POST') {
        const remote = req.socket.remoteAddress ?? ''
        const isLoopback =
          remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1'
        if (!isLoopback) {
          res.writeHead(403, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ error: 'Loopback only' }))
          return
        }
        try {
          const body = (await readJsonBody(req)) as {
            action?: string
            texts?: string[]
            query?: string
            documents?: string[]
            candidates?: string[]
          }
          let result: unknown = null
          if (body?.action === 'embed' && Array.isArray(body.texts) && this.inference?.embedTexts) {
            result = await this.inference.embedTexts(body.texts)
          } else if (
            body?.action === 'rerank' &&
            typeof body.query === 'string' &&
            Array.isArray(body.documents) &&
            this.inference?.rerankDocuments
          ) {
            result = await this.inference.rerankDocuments(body.query, body.documents)
          } else if (
            body?.action === 'disambiguate' &&
            typeof body.query === 'string' &&
            Array.isArray(body.candidates) &&
            this.inference?.disambiguateWithLlm
          ) {
            result = await this.inference.disambiguateWithLlm(body.query, body.candidates)
          }
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ ok: true, result }))
        } catch (err) {
          res.writeHead(500, { 'Content-Type': 'application/json' })
          res.end(
            JSON.stringify({
              ok: false,
              error: err instanceof Error ? err.message : String(err)
            })
          )
        }
        return
      }

      if (urlPath !== '/mcp') {
        res.writeHead(404, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: 'Not found. Use /mcp endpoint.' }))
        return
      }

      try {
        const parsedBody = req.method === 'POST' ? await readJsonBody(req) : undefined
        const sessionId = req.headers['mcp-session-id'] as string | undefined

        if (sessionId && this.sessions.has(sessionId)) {
          const entry = this.sessions.get(sessionId)!
          await entry.transport.handleRequest(req, res, parsedBody)
          return
        }

        // 新建 MCP 会话 (initialize 请求)
        const isInit =
          parsedBody &&
          typeof parsedBody === 'object' &&
          (parsedBody as { method?: string }).method === 'initialize'

        if (!sessionId && req.method === 'POST' && isInit) {
          const clientInfo = (
            parsedBody as {
              params?: { clientInfo?: { name?: string; version?: string } }
            }
          )?.params?.clientInfo
          const clientLabel = clientInfo?.name
            ? `${clientInfo.name}${clientInfo.version ? ` v${clientInfo.version}` : ''}`
            : req.headers['user-agent']?.slice(0, 28) || 'MCP Client'

          let transport!: StreamableHTTPServerTransport
          const mcpServer = createWaterproofMcpServer({
            store: this.store,
            workspaceProvider: this.workspaceProvider,
            activeWorkspaceProvider: this.activeWorkspaceProvider,
            transportKind: 'http',
            clientNameProvider: () => clientLabel,
            onLog: this.onLogCallback,
            inference: this.inference
          })

          transport = new StreamableHTTPServerTransport({
            sessionIdGenerator: () => randomUUID(),
            onsessioninitialized: (sid) => {
              this.sessions.set(sid, { server: mcpServer, transport, clientLabel })
              this.emitStatus()
            },
            onsessionclosed: (sid) => {
              this.sessions.delete(sid)
              this.emitStatus()
            }
          })

          transport.onclose = () => {
            if (transport.sessionId) {
              this.sessions.delete(transport.sessionId)
              this.emitStatus()
            }
          }

          await mcpServer.connect(transport)
          await transport.handleRequest(req, res, parsedBody)
          return
        }

        // 若客户端未传 sessionId 但发了非 initialize 请求，返回规范 400
        res.writeHead(400, { 'Content-Type': 'application/json' })
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            error: {
              code: -32000,
              message: 'Bad Request: Missing or invalid mcp-session-id. Send initialize first.'
            },
            id: null
          })
        )
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        if (!res.headersSent) {
          res.writeHead(500, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ error: message }))
        }
      }
    })

    await new Promise<void>((resolve, reject) => {
      const srv = this.httpServer!
      const onErr = (e: Error) => {
        this.status = {
          ...this.status,
          running: false,
          lastError: e.message
        }
        this.httpServer = null
        reject(e)
      }
      srv.once('error', onErr)
      srv.listen(cfg.port, cfg.host, () => {
        srv.removeListener('error', onErr)
        this.status = {
          running: true,
          url: `http://${cfg.host}:${cfg.port}/mcp`,
          port: cfg.port,
          activeSessions: 0,
          connectedClients: [],
          lastError: undefined
        }
        resolve()
      })
    })

    this.emitStatus()
    return this.getStatus()
  }

  public async stop(): Promise<McpServerStatus> {
    for (const entry of this.sessions.values()) {
      await entry.transport.close().catch(() => {})
      await entry.server.close().catch(() => {})
    }
    this.sessions.clear()

    if (this.httpServer) {
      await new Promise<void>((resolve) => {
        this.httpServer!.close(() => resolve())
      })
      this.httpServer = null
    }

    this.status = {
      ...this.status,
      running: false,
      activeSessions: 0,
      connectedClients: []
    }
    this.emitStatus()
    return this.getStatus()
  }
}

function readJsonBody(req: http.IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf-8').trim()
      if (!raw) {
        resolve(undefined)
        return
      }
      try {
        resolve(JSON.parse(raw))
      } catch (e) {
        reject(e)
      }
    })
    req.on('error', reject)
  })
}
