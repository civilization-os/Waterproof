import React, { useMemo, useState } from 'react'
import { Copy, Check, Trash2, Play, Lock, Globe } from 'lucide-react'
import type {
  Collection,
  McpCallLog,
  McpServerConfig,
  McpServerStatus,
  McpToolName,
  WorkspaceSummary
} from '@core/types'
import { InlineConfirmButton } from './InlineConfirmButton'

interface McpViewProps {
  config: McpServerConfig
  status: McpServerStatus
  logs: McpCallLog[]
  collections: Collection[]
  workspaces: WorkspaceSummary[]
  activeWorkspaceId: string
  stdioCommandExample: string
  onToggleServer: (enabled: boolean) => Promise<void>
  onToggleTool: (name: McpToolName, enabled: boolean) => Promise<void>
  onToggleCollectionMcp: (collectionId: string, exposed: boolean) => Promise<void>
  onToggleWorkspaceMcp: (workspaceId: string, exposed: boolean) => Promise<void>
  onClearLogs: () => Promise<void>
  onRunSelfTest: () => Promise<void>
}

export const McpView: React.FC<McpViewProps> = ({
  config,
  status,
  logs,
  collections,
  workspaces,
  activeWorkspaceId,
  stdioCommandExample,
  onToggleServer,
  onToggleTool,
  onToggleCollectionMcp,
  onToggleWorkspaceMcp,
  onClearLogs,
  onRunSelfTest
}) => {
  const [transportTab, setTransportTab] = useState<'http' | 'stdio'>('http')
  const [copiedTarget, setCopiedTarget] = useState<string | null>(null)
  const [selectedLogId, setSelectedLogId] = useState<string | null>(logs[0]?.id ?? null)

  const excludedWsSet = useMemo(
    () => new Set(config.mcpExcludedWorkspaceIds ?? []),
    [config.mcpExcludedWorkspaceIds]
  )
  const activeWsName = useMemo(
    () => workspaces.find((w) => w.id === activeWorkspaceId)?.name ?? '当前工作区',
    [workspaces, activeWorkspaceId]
  )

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
      {/* 左侧机架式接线台与安全拨片面板 */}
      <div className="wp-tactile-well flex w-[285px] shrink-0 flex-col border-r border-[var(--wp-border)]">
        {/* 主电源开关 */}
        <div className="flex items-center justify-between border-b border-[var(--wp-border)] bg-[var(--wp-elevated)] px-4 py-3">
          <div className="flex items-center gap-2.5">
            <span
              className={`h-2.5 w-2.5 rounded-full transition ${
                status.running ? 'wp-led-online' : 'bg-[var(--wp-text-faint)]'
              }`}
            />
            <div>
              <div className="text-[12.5px] font-medium text-[var(--wp-text-strong)]">
                {status.running ? 'MCP 总线已接通' : 'MCP 总线已断开'}
              </div>
              <div className="font-mono text-[10px] text-[var(--wp-text-faint)] tabular-nums">
                PORT :{status.port} · PATCHBAY
              </div>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={status.running}
            aria-label={status.running ? '关闭 MCP 服务' : '开启 MCP 服务'}
            onClick={() => onToggleServer(!status.running)}
            className="relative inline-flex h-5 w-10 shrink-0 cursor-pointer items-center rounded-full border border-[var(--wp-border-strong)] transition"
            style={{
              backgroundColor: status.running
                ? 'var(--wp-emerald)'
                : 'var(--wp-input)',
              boxShadow: 'var(--wp-shadow-recessed)'
            }}
          >
            <span
              className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition ${
                status.running ? 'translate-x-[21px]' : 'translate-x-0.5'
              }`}
            />
          </button>
        </div>

        {/* 暴露的 MCP 工具通道拨片列表 */}
        <div className="max-h-[48%] overflow-y-auto border-b border-[var(--wp-border)] px-4 py-3">
          <div className="mb-2 flex items-center justify-between text-[11px] font-medium text-[var(--wp-text-muted)]">
            <span>TOOL CHANNELS</span>
            <span className="font-mono tabular-nums">
              {config.tools.filter((t) => t.enabled).length}/{config.tools.length} ON
            </span>
          </div>
          <div className="space-y-1">
            {config.tools.map((tool) => (
              <div
                key={tool.name}
                title={tool.description}
                className="flex items-center justify-between rounded-md border border-transparent px-1.5 py-1 transition hover:border-[var(--wp-border)] hover:bg-[var(--wp-elevated)]"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                      tool.enabled
                        ? tool.permission === 'write'
                          ? 'bg-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.65)]'
                          : 'wp-led-online'
                        : 'bg-[var(--wp-text-faint)]'
                    }`}
                  />
                  <span
                    className={`truncate font-mono text-[11.5px] ${
                      tool.enabled
                        ? 'text-[var(--wp-text-strong)]'
                        : 'text-[var(--wp-text-faint)]'
                    }`}
                  >
                    {tool.name}
                  </span>
                  {tool.permission === 'write' && (
                    <span className="shrink-0 rounded border border-amber-500/30 bg-amber-500/10 px-1 font-mono text-[9px] uppercase text-amber-500">
                      WR
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={tool.enabled}
                  aria-label={`切换 MCP 工具 ${tool.name}`}
                  onClick={() => onToggleTool(tool.name, !tool.enabled)}
                  className="relative inline-flex h-4 w-8 shrink-0 cursor-pointer items-center rounded-full border border-[var(--wp-border-strong)] transition"
                  style={{
                    backgroundColor: tool.enabled
                      ? 'var(--wp-accent)'
                      : 'var(--wp-input)',
                    boxShadow: 'var(--wp-shadow-recessed)'
                  }}
                >
                  <span
                    className={`inline-block h-2.5 w-2.5 rounded-full bg-white shadow transition ${
                      tool.enabled ? 'translate-x-[17px]' : 'translate-x-0.5'
                    }`}
                  />
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* 多工作区路由门控 + 知识集隐私暴露边界与物理连接插孔 */}
        <div className="flex-1 overflow-y-auto px-4 py-3">
          <div className="mb-2 flex items-center justify-between text-[11px] font-medium text-[var(--wp-text-muted)]">
            <span>WORKSPACE ROUTING</span>
            <span className="font-mono tabular-nums">
              {workspaces.filter((w) => !excludedWsSet.has(w.id)).length}/{workspaces.length} ON
            </span>
          </div>
          <div className="mb-4 space-y-1.5">
            {workspaces.map((ws) => {
              const exposed = !excludedWsSet.has(ws.id)
              const isReadOnlyRemote =
                ws.kind === 'team' &&
                !ws.isSelfHosted &&
                ws.myRole !== 'owner' &&
                ws.myRole !== 'admin'
              return (
                <label
                  key={ws.id}
                  title={
                    isReadOnlyRemote
                      ? `${ws.name}（远端项目组 · 仅开放检索读取，MCP 写入受 RBAC 保护）`
                      : `${ws.name}（${ws.kind === 'personal' ? '个人空间' : '项目组'} · ${ws.docCount} 篇文档）`
                  }
                  className="flex cursor-pointer items-center justify-between gap-2 rounded-md border border-[var(--wp-border-soft)] bg-[var(--wp-elevated)] px-2.5 py-1.5 text-[12px] text-[var(--wp-text-secondary)] shadow-2xs transition hover:border-[var(--wp-border-strong)]"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{
                        backgroundColor: exposed ? ws.color : 'var(--wp-text-faint)'
                      }}
                    />
                    <span className="truncate font-medium text-[var(--wp-text-strong)]">
                      {ws.name}
                    </span>
                    {ws.id === activeWorkspaceId && (
                      <span className="shrink-0 rounded bg-[var(--wp-accent-soft)] px-1 py-0.5 font-mono text-[9px] text-[var(--wp-accent-text)]">
                        当前
                      </span>
                    )}
                    {isReadOnlyRemote && (
                      <span className="shrink-0 rounded border border-[var(--wp-border)] px-1 py-0.5 font-mono text-[9px] text-[var(--wp-text-faint)]">
                        RO
                      </span>
                    )}
                  </span>
                  <span className="flex shrink-0 items-center gap-1.5">
                    <span className="font-mono text-[10px] text-[var(--wp-text-faint)] tabular-nums">
                      {ws.docCount}
                    </span>
                    <input
                      type="checkbox"
                      checked={exposed}
                      onChange={(e) => onToggleWorkspaceMcp(ws.id, e.target.checked)}
                      className="accent-[var(--wp-accent)]"
                    />
                  </span>
                </label>
              )
            })}
          </div>

          <div className="mb-2 flex items-center justify-between border-t border-[var(--wp-border)] pt-3 text-[11px] font-medium text-[var(--wp-text-muted)]">
            <span>COLLECTION ACCESS GATES</span>
            <span className="max-w-[110px] truncate font-mono text-[10px] text-[var(--wp-text-faint)]">
              {activeWsName}
            </span>
          </div>
          <div className="space-y-1.5">
            {collections.map((col) => (
              <label
                key={col.id}
                className="flex cursor-pointer items-center justify-between rounded-md border border-[var(--wp-border-soft)] bg-[var(--wp-elevated)] px-2.5 py-1.5 text-[12px] text-[var(--wp-text-secondary)] shadow-2xs transition hover:border-[var(--wp-border-strong)]"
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

          <div className="mt-4 border-t border-[var(--wp-border)] pt-3">
            <div className="mb-2 flex items-center justify-between text-[11px] font-medium text-[var(--wp-text-muted)]">
              <span>ACTIVE PATCH JACKS</span>
              <span className="font-mono tabular-nums">{status.activeSessions}</span>
            </div>
            {status.connectedClients.length > 0 ? (
              <div className="space-y-1.5">
                {status.connectedClients.map((c, idx) => (
                  <div
                    key={`${c}-${idx}`}
                    className="flex items-center justify-between rounded-md border border-[var(--wp-emerald)]/30 bg-[var(--wp-emerald-soft)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--wp-emerald-text)]"
                  >
                    <span className="flex items-center gap-2 truncate">
                      <span className="wp-led-online h-2 w-2 shrink-0 rounded-full" />
                      <span className="truncate">{c}</span>
                    </span>
                    <span className="text-[9.5px] opacity-80">LINKED</span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded-md border border-dashed border-[var(--wp-border-strong)] px-3 py-2 text-center font-mono text-[11px] text-[var(--wp-text-faint)]">
                空接口 · 等待外部 AI 客户端接入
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
            <InlineConfirmButton
              compact
              variant="muted"
              label="清空"
              confirmLabel="确认清空"
              title="清空 MCP 实时调用日志"
              disabled={logs.length === 0}
              icon={<Trash2 className="h-3 w-3" />}
              onConfirm={onClearLogs}
            />
          </div>

          <div className="flex-1 overflow-y-auto px-5 pb-2">
            <table className="w-full border-collapse text-left font-mono text-[12px] tabular-nums">
              <thead>
                <tr className="border-b border-[var(--wp-border)] text-[11px] text-[var(--wp-text-muted)]">
                  <th scope="col" className="py-1.5 font-normal">时间</th>
                  <th scope="col" className="py-1.5 font-normal">客户端</th>
                  <th scope="col" className="py-1.5 font-normal">Tool</th>
                  <th scope="col" className="py-1.5 font-normal">参数摘要</th>
                  <th scope="col" className="py-1.5 font-normal text-right">耗时</th>
                  <th scope="col" className="py-1.5 font-normal text-right">结果</th>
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

        {/* 下半部分：协议示波 / Payload 检查器 */}
        <div className="wp-oled-panel m-3 flex h-[238px] shrink-0 flex-col rounded-xl">
          <div className="flex items-center justify-between border-b border-white/10 px-4 py-2 font-mono text-[11px] text-slate-300">
            <span className="flex items-center gap-2">
              <span className="h-1.5 w-1.5 rounded-full bg-indigo-400" />
              <span>SIGNAL INSPECTOR · JSON-RPC PAYLOAD</span>
            </span>
            {selectedLog && (
              <span className="text-[10.5px] text-slate-400">
                {selectedLog.toolName ?? selectedLog.method} · {selectedLog.latencyMs}ms
              </span>
            )}
          </div>
          {selectedLog ? (
            <div className="grid min-h-0 flex-1 grid-cols-2 divide-x divide-white/10">
              <div className="flex min-h-0 flex-col p-3.5">
                <div className="mb-1.5 font-mono text-[10.5px] uppercase tracking-wider text-slate-400">
                  Request Params
                </div>
                <pre className="flex-1 overflow-auto font-mono text-[11.5px] leading-relaxed text-slate-200">
                  {JSON.stringify(selectedLog.requestPayload, null, 2)}
                </pre>
              </div>
              <div className="flex min-h-0 flex-col p-3.5">
                <div className="mb-1.5 font-mono text-[10.5px] uppercase tracking-wider text-slate-400">
                  MCP Response
                </div>
                <pre className="flex-1 overflow-auto font-mono text-[11.5px] leading-relaxed text-emerald-300">
                  {JSON.stringify(selectedLog.responsePayload, null, 2)}
                </pre>
              </div>
            </div>
          ) : (
            <div className="flex flex-1 items-center justify-center font-mono text-[12px] text-slate-400">
              等待信号流入 · 点击右上角“触发自检调用”或从外部 AI 客户端发起请求
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
