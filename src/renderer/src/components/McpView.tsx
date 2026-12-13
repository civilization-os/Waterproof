import React, { useMemo, useState } from 'react'
import { Copy, Check, Trash2, Play, Lock, Globe } from 'lucide-react'
import type {
  Collection,
  McpCallLog,
  McpServerConfig,
  McpServerStatus,
  McpToolName
} from '@core/types'

interface McpViewProps {
  config: McpServerConfig
  status: McpServerStatus
  logs: McpCallLog[]
  collections: Collection[]
  stdioCommandExample: string
  onToggleServer: (enabled: boolean) => Promise<void>
  onToggleTool: (name: McpToolName, enabled: boolean) => Promise<void>
  onToggleCollectionMcp: (collectionId: string, exposed: boolean) => Promise<void>
  onClearLogs: () => Promise<void>
  onRunSelfTest: () => Promise<void>
}

export const McpView: React.FC<McpViewProps> = ({
  config,
  status,
  logs,
  collections,
  stdioCommandExample,
  onToggleServer,
  onToggleTool,
  onToggleCollectionMcp,
  onClearLogs,
  onRunSelfTest
}) => {
  const [transportTab, setTransportTab] = useState<'http' | 'stdio'>('http')
  const [copiedTarget, setCopiedTarget] = useState<string | null>(null)
  const [selectedLogId, setSelectedLogId] = useState<string | null>(logs[0]?.id ?? null)

  const selectedLog = useMemo(
    () => logs.find((l) => l.id === selectedLogId) ?? logs[0] ?? null,
    [logs, selectedLogId]
  )

  const copyConfigSnippet = async (client: 'cursor' | 'claude' | 'antigravity') => {
    const httpSnippet = JSON.stringify(
      {
        mcpServers: {
          waterproof: {
            url: status.url
          }
        }
      },
      null,
      2
    )
    const trimmedStdio = stdioCommandExample.trim()
    const isPackagedExe =
      trimmedStdio.toLowerCase().includes('.cmd') ||
      trimmedStdio.toLowerCase().includes('.exe')
    const stdioServerEntry = isPackagedExe
      ? {
          command: trimmedStdio.replace(/^"|"$/g, ''),
          args: []
        }
      : {
          command: 'pnpm',
          args: [
            '--dir',
            trimmedStdio.replace(/^pnpm --dir "([^"]+)" mcp:stdio$/, '$1'),
            'mcp:stdio'
          ]
        }

    const stdioSnippet = JSON.stringify(
      {
        mcpServers: {
          waterproof: stdioServerEntry
        }
      },
      null,
      2
    )
    const payload =
      transportTab === 'http' && client !== 'claude' ? httpSnippet : stdioSnippet
    await navigator.clipboard.writeText(payload)
    setCopiedTarget(client)
    setTimeout(() => setCopiedTarget(null), 1800)
  }

  return (
    <div className="flex h-full min-h-0 bg-[var(--wp-canvas)]">
      {/* 次级主列表栏 */}
      <div className="flex w-[265px] shrink-0 flex-col border-r border-[var(--wp-border)] bg-[var(--wp-sub)]">
        <div className="flex items-center justify-between border-b border-[var(--wp-border)] px-4 py-3">
          <div className="flex items-center gap-2">
            <span
              className="h-2 w-2 rounded-full"
              style={{
                backgroundColor: status.running
                  ? 'var(--wp-emerald)'
                  : 'var(--wp-text-faint)'
              }}
            />
            <span className="text-[12.5px] font-medium text-[var(--wp-text-strong)]">
              {status.running ? 'MCP 服务运行中' : 'MCP 服务已暂停'}
            </span>
          </div>
          <button
            onClick={() => onToggleServer(!status.running)}
            className="relative h-5 w-9 rounded-full transition"
            style={{
              backgroundColor: status.running
                ? 'var(--wp-emerald)'
                : 'var(--wp-border-strong)'
            }}
          >
            <span
              className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow-xs transition ${
                status.running ? 'left-[18px]' : 'left-0.5'
              }`}
            />
          </button>
        </div>

        {/* 暴露的 MCP 工具列表 */}
        <div className="border-b border-[var(--wp-border)] px-4 py-3">
          <div className="mb-2 text-[11px] font-medium text-[var(--wp-text-muted)]">
            暴露的 MCP Tools ({config.tools.filter((t) => t.enabled).length}/
            {config.tools.length})
          </div>
          <div className="space-y-1.5">
            {config.tools.map((tool) => (
              <div
                key={tool.name}
                title={tool.description}
                className="flex items-center justify-between py-1"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{
                      backgroundColor: tool.enabled
                        ? 'var(--wp-emerald)'
                        : 'var(--wp-text-faint)'
                    }}
                  />
                  <span
                    className={`truncate font-mono text-[12px] ${
                      tool.enabled
                        ? 'text-[var(--wp-text-strong)]'
                        : 'text-[var(--wp-text-faint)]'
                    }`}
                  >
                    {tool.name}
                  </span>
                  {tool.permission === 'write' && (
                    <span className="rounded bg-amber-500/15 px-1 text-[9.5px] text-amber-500">
                      Write
                    </span>
                  )}
                </div>
                <button
                  onClick={() => onToggleTool(tool.name, !tool.enabled)}
                  className="relative h-4 w-7 shrink-0 rounded-full transition"
                  style={{
                    backgroundColor: tool.enabled
                      ? 'var(--wp-accent)'
                      : 'var(--wp-border-strong)'
                  }}
                >
                  <span
                    className={`absolute top-0.5 h-3 w-3 rounded-full bg-white shadow-xs transition ${
                      tool.enabled ? 'left-[14px]' : 'left-0.5'
                    }`}
                  />
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* 知识集隐私暴露边界 */}
        <div className="flex-1 overflow-y-auto px-4 py-3">
          <div className="mb-2 text-[11px] font-medium text-[var(--wp-text-muted)]">
            MCP 知识集可见性
          </div>
          <div className="space-y-1.5">
            {collections.map((col) => (
              <label
                key={col.id}
                className="flex cursor-pointer items-center justify-between rounded px-1 py-1 text-[12px] text-[var(--wp-text-secondary)] hover:bg-[var(--wp-hover)]"
              >
                <span className="flex min-w-0 items-center gap-2">
                  {col.mcpExposed ? (
                    <Globe className="h-3 w-3 shrink-0 text-[var(--wp-emerald)]" />
                  ) : (
                    <Lock className="h-3 w-3 shrink-0 text-[var(--wp-text-muted)]" />
                  )}
                  <span className="truncate">{col.name}</span>
                </span>
                <input
                  type="checkbox"
                  checked={col.mcpExposed}
                  onChange={(e) => onToggleCollectionMcp(col.id, e.target.checked)}
                  className="accent-[var(--wp-accent)]"
                />
              </label>
            ))}
          </div>

          <div className="mt-5 border-t border-[var(--wp-border)] pt-3">
            <div className="mb-1.5 text-[11px] font-medium text-[var(--wp-text-muted)]">
              活跃 HTTP 会话 ({status.activeSessions})
            </div>
            {status.connectedClients.length > 0 ? (
              status.connectedClients.map((c, idx) => (
                <div
                  key={`${c}-${idx}`}
                  className="flex items-center gap-2 py-0.5 text-[12px] text-[var(--wp-text)]"
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-[var(--wp-emerald)]" />
                  {c}
                </div>
              ))
            ) : (
              <div className="text-[11.5px] text-[var(--wp-text-faint)]">
                等待外部客户端接入
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 右侧精密协议条 + 实时调用流 + Payload 检查器 */}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--wp-border)] px-5 py-2.5">
          <div className="flex items-center gap-3">
            <div className="flex rounded-md border border-[var(--wp-border)] bg-[var(--wp-sub)] p-0.5 text-[11.5px]">
              <button
                onClick={() => setTransportTab('http')}
                className={`rounded px-2.5 py-0.5 transition ${
                  transportTab === 'http'
                    ? 'bg-[var(--wp-active)] font-medium text-[var(--wp-text-strong)]'
                    : 'text-[var(--wp-text-muted)] hover:text-[var(--wp-text-strong)]'
                }`}
              >
                Streamable HTTP
              </button>
              <button
                onClick={() => setTransportTab('stdio')}
                className={`rounded px-2.5 py-0.5 transition ${
                  transportTab === 'stdio'
                    ? 'bg-[var(--wp-active)] font-medium text-[var(--wp-text-strong)]'
                    : 'text-[var(--wp-text-muted)] hover:text-[var(--wp-text-strong)]'
                }`}
              >
                stdio
              </button>
            </div>

            <div className="flex items-center gap-1.5 font-mono text-[12px] text-[var(--wp-text-secondary)]">
              <span className="max-w-[360px] truncate">
                {transportTab === 'http' ? status.url : stdioCommandExample}
              </span>
              <button
                onClick={async () => {
                  await navigator.clipboard.writeText(
                    transportTab === 'http' ? status.url : stdioCommandExample
                  )
                  setCopiedTarget('endpoint')
                  setTimeout(() => setCopiedTarget(null), 1500)
                }}
                className="rounded p-1 text-[var(--wp-text-muted)] hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
                title="复制地址/命令"
              >
                {copiedTarget === 'endpoint' ? (
                  <Check className="h-3.5 w-3.5 text-[var(--wp-emerald)]" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
          </div>

          <div className="flex items-center gap-1.5 text-[11.5px]">
            <span className="mr-1 text-[var(--wp-text-muted)]">复制配置:</span>
            {(['cursor', 'claude', 'antigravity'] as const).map((client) => (
              <button
                key={client}
                onClick={() => copyConfigSnippet(client)}
                className="rounded border border-[var(--wp-border)] bg-[var(--wp-hover)] px-2 py-1 capitalize text-[var(--wp-text-secondary)] transition hover:border-[var(--wp-border-strong)] hover:text-[var(--wp-text-strong)]"
              >
                {copiedTarget === client ? '已复制 ✓' : client}
              </button>
            ))}
            <button
              onClick={onRunSelfTest}
              className="ml-2 flex items-center gap-1 rounded bg-[var(--wp-accent-soft)] px-2.5 py-1 text-[var(--wp-accent-text)] transition hover:opacity-90"
            >
              <Play className="h-3 w-3" />
              触发自检调用
            </button>
          </div>
        </div>

        {/* 上半部分：实时 JSON-RPC 调用流 */}
        <div className="flex min-h-0 flex-1 flex-col border-b border-[var(--wp-border)]">
          <div className="flex items-center justify-between px-5 py-2 text-[11.5px] text-[var(--wp-text-muted)]">
            <span className="font-medium text-[var(--wp-text-secondary)]">
              实时调用流 ({logs.length})
            </span>
            <button
              onClick={onClearLogs}
              className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[var(--wp-text-muted)] hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
            >
              <Trash2 className="h-3 w-3" />
              清空
            </button>
          </div>

          <div className="flex-1 overflow-y-auto px-5 pb-2">
            <table className="w-full border-collapse text-left font-mono text-[12px] tabular-nums">
              <thead>
                <tr className="border-b border-[var(--wp-border)] text-[11px] text-[var(--wp-text-muted)]">
                  <th className="py-1.5 font-normal">时间</th>
                  <th className="py-1.5 font-normal">客户端</th>
                  <th className="py-1.5 font-normal">Tool</th>
                  <th className="py-1.5 font-normal">参数摘要</th>
                  <th className="py-1.5 font-normal text-right">耗时</th>
                  <th className="py-1.5 font-normal text-right">结果</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((log) => {
                  const isSel = selectedLog?.id === log.id
                  return (
                    <tr
                      key={log.id}
                      onClick={() => setSelectedLogId(log.id)}
                      className={`cursor-pointer border-b border-[var(--wp-border-soft)] transition ${
                        isSel ? 'bg-[var(--wp-active)]' : 'hover:bg-[var(--wp-hover)]'
                      }`}
                    >
                      <td className="py-2 pr-3 text-[var(--wp-text-muted)]">
                        {new Date(log.timestamp).toLocaleTimeString('zh-CN', {
                          hour12: false
                        })}
                      </td>
                      <td className="py-2 pr-3 font-sans text-[var(--wp-text)]">
                        {log.clientName}
                      </td>
                      <td className="py-2 pr-3 text-[var(--wp-accent-text)]">
                        {log.toolName ?? log.method}
                      </td>
                      <td className="max-w-[240px] truncate py-2 pr-3 text-[var(--wp-text-muted)]">
                        {log.paramsSummary}
                      </td>
                      <td className="py-2 pr-3 text-right text-[var(--wp-emerald)]">
                        {log.latencyMs}ms
                      </td>
                      <td
                        className={`py-2 text-right ${
                          log.status === 'ok'
                            ? 'text-[var(--wp-text-secondary)]'
                            : 'text-rose-500'
                        }`}
                      >
                        {log.resultSummary}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* 下半部分：Payload 检查器 */}
        <div className="flex h-[245px] shrink-0 flex-col bg-[var(--wp-code-bg)]">
          <div className="border-b border-[var(--wp-border)] px-5 py-2 text-[11.5px] font-medium text-[var(--wp-text-secondary)]">
            Payload 检查器
          </div>
          {selectedLog ? (
            <div className="grid min-h-0 flex-1 grid-cols-2 divide-x divide-[var(--wp-border)]">
              <div className="flex min-h-0 flex-col p-4">
                <div className="mb-1.5 text-[11px] text-[var(--wp-text-muted)]">
                  Request Params
                </div>
                <pre className="flex-1 overflow-auto font-mono text-[11.5px] leading-relaxed text-[var(--wp-text)]">
                  {JSON.stringify(selectedLog.requestPayload, null, 2)}
                </pre>
              </div>
              <div className="flex min-h-0 flex-col p-4">
                <div className="mb-1.5 text-[11px] text-[var(--wp-text-muted)]">
                  MCP Response
                </div>
                <pre className="flex-1 overflow-auto font-mono text-[11.5px] leading-relaxed text-[var(--wp-emerald-text)]">
                  {JSON.stringify(selectedLog.responsePayload, null, 2)}
                </pre>
              </div>
            </div>
          ) : (
            <div className="flex flex-1 items-center justify-center text-[12px] text-[var(--wp-text-muted)]">
              暂无调用记录，点击右上角“触发自检调用”或从外部 AI 客户端发起请求
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
