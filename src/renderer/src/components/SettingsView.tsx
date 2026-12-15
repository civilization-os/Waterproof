import React, { useState } from 'react'
import {
  RotateCcw,
  Save,
  Moon,
  Sun,
  Monitor,
  Trash2,
  RefreshCw,
  Download,
  ExternalLink,
  ArrowUpCircle,
  Globe,
  Wifi
} from 'lucide-react'
import type {
  AppUpdateState,
  McpServerConfig,
  ProxyMode,
  ThemePreference
} from '@core/types'
import { InlineConfirmButton } from './InlineConfirmButton'

interface SettingsViewProps {
  config: McpServerConfig
  themePreference: ThemePreference
  onChangeTheme: (pref: ThemePreference) => void
  dataDir: string
  totalDocs: number
  totalChunks: number
  updateState: AppUpdateState | null
  onCheckUpdates: () => Promise<void>
  onDownloadUpdate: () => Promise<void>
  onQuitAndInstall: () => Promise<void>
  onOpenExternal: (url: string) => Promise<void>
  onSaveConfig: (partial: Partial<McpServerConfig>) => Promise<void>
  onResetDemoData: () => Promise<void>
  onClearAllData: () => Promise<void>
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  config,
  themePreference,
  onChangeTheme,
  dataDir,
  totalDocs,
  totalChunks,
  updateState,
  onCheckUpdates,
  onDownloadUpdate,
  onQuitAndInstall,
  onOpenExternal,
  onSaveConfig,
  onResetDemoData,
  onClearAllData
}) => {
  const [port, setPort] = useState(String(config.port))
  const [proxyMode, setProxyMode] = useState<ProxyMode>(config.proxyMode ?? 'system')
  const [customProxyUrl, setCustomProxyUrl] = useState(config.customProxyUrl ?? '')
  const [testingProxy, setTestingProxy] = useState(false)
  const [proxyTestResult, setProxyTestResult] = useState<{
    ok: boolean
    resolvedProxy: string
    latencyMs: number
    message: string
  } | null>(null)
  const [extEmbedUrl, setExtEmbedUrl] = useState(config.externalEmbeddingUrl ?? '')
  const [extEmbedModel, setExtEmbedModel] = useState(config.externalEmbeddingModel ?? '')
  const [extRerankUrl, setExtRerankUrl] = useState(config.externalRerankUrl ?? '')
  const [extRerankModel, setExtRerankModel] = useState(config.externalRerankModel ?? '')
  const [savedNotice, setSavedNotice] = useState(false)
  const [dataActionNotice, setDataActionNotice] = useState<string | null>(null)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const numPort = Math.max(1024, Math.min(65535, Number(port) || 3344))
    await onSaveConfig({
      port: numPort,
      proxyMode,
      customProxyUrl: customProxyUrl.trim() || undefined,
      externalEmbeddingUrl: extEmbedUrl.trim() || undefined,
      externalEmbeddingModel: extEmbedModel.trim() || undefined,
      externalRerankUrl: extRerankUrl.trim() || undefined,
      externalRerankModel: extRerankModel.trim() || undefined
    })
    setSavedNotice(true)
    setTimeout(() => setSavedNotice(false), 1800)
  }

  const handleTestProxy = async () => {
    setTestingProxy(true)
    try {
      await onSaveConfig({
        proxyMode,
        customProxyUrl: customProxyUrl.trim() || undefined
      })
      const res = await window.waterproof.app.testNetworkProxy()
      setProxyTestResult(res)
    } finally {
      setTestingProxy(false)
    }
  }

  return (
    <div className="wp-tactile-well h-full overflow-y-auto px-8 py-8">
      <div className="mx-auto max-w-2xl space-y-5">
        <div className="wp-tactile-card rounded-xl px-6 py-5">
          <h1 className="text-[16px] font-semibold text-[var(--wp-text-strong)]">
            外观与引擎设置
          </h1>
          <p className="mt-1 text-[12.5px] text-[var(--wp-text-muted)]">
            支持 Linear 深色与 Craft/Arc 温润浅色双主题切换，以及可选外部 Ollama / TEI 模型接入。
          </p>
        </div>

        {/* 软件版本与 GitHub Release 自动更新 */}
        <div className="wp-tactile-card space-y-3 rounded-xl px-6 py-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span
                className={`h-2 w-2 rounded-full ${
                  updateState?.status === 'available' ||
                  updateState?.status === 'downloaded'
                    ? 'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.75)]'
                    : updateState?.status === 'error'
                      ? 'bg-rose-500'
                      : 'wp-led-online'
                }`}
              />
              <span className="text-[13px] font-medium text-[var(--wp-text-strong)]">
                版本与 GitHub Release 更新
              </span>
              <span className="rounded border border-[var(--wp-border)] bg-[var(--wp-sub)] px-2 py-0.5 font-mono text-[11px] text-[var(--wp-accent-text)] tabular-nums">
                v{updateState?.currentVersion ?? '1.0.0'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  onOpenExternal(
                    updateState?.releaseUrl ??
                      'https://github.com/civilization-os/Waterproof/releases'
                  )
                }
                className="flex items-center gap-1 rounded-md border border-[var(--wp-border)] bg-[var(--wp-sub)] px-2.5 py-1 text-[11.5px] text-[var(--wp-text-secondary)] transition hover:border-[var(--wp-border-strong)] hover:text-[var(--wp-text-strong)]"
              >
                <ExternalLink className="h-3 w-3" />
                Releases
              </button>

              {updateState?.status === 'downloaded' ? (
                <button
                  type="button"
                  onClick={onQuitAndInstall}
                  className="flex items-center gap-1.5 rounded-md bg-[var(--wp-emerald)] px-3 py-1 text-[11.5px] font-medium text-white transition hover:opacity-90"
                >
                  <ArrowUpCircle className="h-3.5 w-3.5" />
                  重启并安装 v{updateState.latestVersion}
                </button>
              ) : updateState?.status === 'available' ? (
                <button
                  type="button"
                  onClick={onDownloadUpdate}
                  className="flex items-center gap-1.5 rounded-md bg-[var(--wp-accent)] px-3 py-1 text-[11.5px] font-medium text-[var(--wp-accent-ink)] transition hover:opacity-90"
                >
                  <Download className="h-3.5 w-3.5" />
                  下载更新 v{updateState.latestVersion}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={
                    updateState?.status === 'checking' ||
                    updateState?.status === 'downloading'
                  }
                  onClick={onCheckUpdates}
                  className="flex items-center gap-1.5 rounded-md border border-[var(--wp-border-strong)] bg-[var(--wp-elevated)] px-3 py-1 text-[11.5px] font-medium text-[var(--wp-text-strong)] transition hover:border-[var(--wp-accent)] disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3 w-3 ${
                      updateState?.status === 'checking' ? 'animate-spin' : ''
                    }`}
                  />
                  {updateState?.status === 'checking' ? '检查中...' : '检查更新'}
                </button>
              )}
            </div>
          </div>

          {updateState?.status === 'downloading' && (
            <div className="space-y-1">
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--wp-sub)]">
                <div
                  className="h-full bg-[var(--wp-accent)] transition-all"
                  style={{ width: `${updateState.downloadProgress ?? 0}%` }}
                />
              </div>
              <div className="flex justify-between font-mono text-[10.5px] text-[var(--wp-text-muted)] tabular-nums">
                <span>正在从 GitHub Release 拉取更新包...</span>
                <span>
                  {updateState.downloadProgress ?? 0}%
                  {updateState.totalMB
                    ? ` · ${updateState.transferredMB ?? 0} / ${updateState.totalMB} MB`
                    : ''}
                </span>
              </div>
            </div>
          )}

          {updateState?.error && (
            <div className="rounded-md border border-rose-500/25 bg-rose-500/10 px-3 py-2 text-[11.5px] text-rose-400">
              {updateState.error}
            </div>
          )}

          {updateState?.message && !updateState.error && (
            <div className="font-mono text-[11.5px] text-[var(--wp-text-muted)]">
              {updateState.message}
            </div>
          )}

          {updateState?.releaseNotes && (
            <pre className="max-h-28 overflow-y-auto rounded-md border border-[var(--wp-border)] bg-[var(--wp-sub)] p-2.5 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-[var(--wp-text-secondary)]">
              {updateState.releaseNotes}
            </pre>
          )}
        </div>

        {/* 外观主题选择 */}
        <div className="wp-tactile-card space-y-3 rounded-xl px-6 py-5">
          <div className="text-[13px] font-medium text-[var(--wp-text-strong)]">
            界面主题外观
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            {(
              [
                {
                  key: 'dark',
                  label: '深色极简 (Linear)',
                  desc: '深邃石墨色暗房',
                  icon: <Moon className="h-4 w-4" />
                },
                {
                  key: 'light',
                  label: '浅色纸感 (Craft / Arc)',
                  desc: '暖石侧栏 + 宣纸画布',
                  icon: <Sun className="h-4 w-4" />
                },
                {
                  key: 'system',
                  label: '跟随系统',
                  desc: '自动同步 Windows 明暗',
                  icon: <Monitor className="h-4 w-4" />
                }
              ] as const
            ).map((opt) => {
              const active = themePreference === opt.key
              return (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => onChangeTheme(opt.key)}
                  className={`flex flex-col items-start gap-1 rounded-lg border p-3 text-left transition ${
                    active
                      ? 'border-[var(--wp-accent)] bg-[var(--wp-accent-soft)] text-[var(--wp-text-strong)] ring-1 ring-[var(--wp-accent)]/30'
                      : 'border-[var(--wp-border)] bg-[var(--wp-sub)] text-[var(--wp-text-secondary)] hover:border-[var(--wp-border-strong)]'
                  }`}
                >
                  <div className="flex w-full items-center justify-between text-[12.5px] font-medium">
                    <span className="flex items-center gap-2">
                      <span className={active ? 'text-[var(--wp-accent)]' : ''}>
                        {opt.icon}
                      </span>
                      <span>{opt.label}</span>
                    </span>
                    <span
                      className={`h-2 w-2 rounded-full ${
                        active ? 'wp-led-online' : 'bg-[var(--wp-border-strong)]'
                      }`}
                    />
                  </div>
                  <div className="text-[11px] text-[var(--wp-text-muted)]">{opt.desc}</div>
                </button>
              )
            })}
          </div>
        </div>

        {/* 存储概览 */}
        <div className="wp-tactile-card space-y-2 rounded-xl px-6 py-5 text-[12.5px]">
          <div className="font-mono text-[11px] uppercase tracking-wider text-[var(--wp-text-muted)]">
            LOCAL INDEX STORAGE
          </div>
          <div className="rounded-md border border-[var(--wp-border)] bg-[var(--wp-sub)] px-3 py-2 font-mono text-[12px] text-[var(--wp-text)]">
            {dataDir}
          </div>
          <div className="text-[var(--wp-text-muted)] tabular-nums">
            已索引 {totalDocs} 篇文档 · 共 {totalChunks} 个结构化切片
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5">
          {/* 网络与代理设置（模型下载与 GitHub Release 检查更新共用） */}
          <div className="wp-tactile-card space-y-3 rounded-xl px-6 py-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Globe className="h-4 w-4 text-[var(--wp-accent)]" />
                <div>
                  <div className="text-[13px] font-medium text-[var(--wp-text-strong)]">
                    网络与下载代理设置
                  </div>
                  <div className="text-[11.5px] text-[var(--wp-text-muted)]">
                    作用于本地 GGUF 模型权重下载与 GitHub Release 检查更新
                  </div>
                </div>
              </div>
              <button
                type="button"
                disabled={testingProxy}
                onClick={handleTestProxy}
                className="flex items-center gap-1.5 rounded-md border border-[var(--wp-border-strong)] bg-[var(--wp-elevated)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--wp-text-strong)] transition hover:border-[var(--wp-accent)] disabled:opacity-50"
              >
                <Wifi className={`h-3 w-3 ${testingProxy ? 'animate-pulse text-[var(--wp-accent)]' : ''}`} />
                {testingProxy ? '探测中...' : '测试网络连通'}
              </button>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {(
                [
                  {
                    key: 'system',
                    label: '跟随系统代理',
                    desc: '自动继承 Windows / 浏览器代理'
                  },
                  {
                    key: 'custom',
                    label: '自定义代理',
                    desc: '指定 HTTP / SOCKS5 代理地址'
                  },
                  {
                    key: 'direct',
                    label: '直连网络',
                    desc: '忽略系统代理直接发起连接'
                  }
                ] as const
              ).map((opt) => {
                const active = proxyMode === opt.key
                return (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={async () => {
                      setProxyMode(opt.key)
                      await onSaveConfig({
                        proxyMode: opt.key,
                        customProxyUrl: customProxyUrl.trim() || undefined
                      })
                    }}
                    className={`flex flex-col items-start gap-1 rounded-lg border p-2.5 text-left transition ${
                      active
                        ? 'border-[var(--wp-accent)] bg-[var(--wp-accent-soft)] text-[var(--wp-text-strong)] ring-1 ring-[var(--wp-accent)]/30'
                        : 'border-[var(--wp-border)] bg-[var(--wp-sub)] text-[var(--wp-text-secondary)] hover:border-[var(--wp-border-strong)]'
                    }`}
                  >
                    <div className="flex w-full items-center justify-between text-[12px] font-medium">
                      <span>{opt.label}</span>
                      <span
                        className={`h-2 w-2 rounded-full ${
                          active ? 'wp-led-online' : 'bg-[var(--wp-border-strong)]'
                        }`}
                      />
                    </div>
                    <div className="text-[11px] text-[var(--wp-text-muted)]">{opt.desc}</div>
                  </button>
                )
              })}
            </div>

            {proxyMode === 'custom' && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <input
                  type="text"
                  value={customProxyUrl}
                  onChange={(e) => setCustomProxyUrl(e.target.value)}
                  placeholder="http://127.0.0.1:7897 或 socks5://127.0.0.1:7890"
                  className="min-w-[240px] flex-1 rounded-md border border-[var(--wp-border-strong)] bg-[var(--wp-sub)] px-3 py-1.5 font-mono text-[12px] text-[var(--wp-text-strong)] placeholder-[var(--wp-text-faint)] outline-none focus:border-[var(--wp-accent)]"
                />
                <button
                  type="button"
                  onClick={async () => {
                    await onSaveConfig({
                      proxyMode: 'custom',
                      customProxyUrl: customProxyUrl.trim() || undefined
                    })
                    setSavedNotice(true)
                    setTimeout(() => setSavedNotice(false), 1800)
                  }}
                  className="rounded-md border border-[var(--wp-border-strong)] bg-[var(--wp-elevated)] px-3 py-1.5 text-[11.5px] font-medium text-[var(--wp-text-strong)] transition hover:border-[var(--wp-accent)]"
                >
                  应用代理
                </button>
              </div>
            )}

            {proxyTestResult && (
              <div
                className={`rounded-md border px-3 py-2 font-mono text-[11px] ${
                  proxyTestResult.ok
                    ? 'border-[var(--wp-emerald)]/30 bg-[var(--wp-emerald-soft)] text-[var(--wp-emerald-text)]'
                    : 'border-rose-500/30 bg-rose-500/10 text-rose-400'
                }`}
              >
                <div>解析路由: {proxyTestResult.resolvedProxy}</div>
                <div className="mt-0.5">{proxyTestResult.message}</div>
              </div>
            )}
          </div>

          <div className="wp-tactile-card space-y-3 rounded-xl px-6 py-5">
            <div className="text-[13px] font-medium text-[var(--wp-text-strong)]">
              MCP HTTP 监听端口
            </div>
            <div className="flex items-center gap-3">
              <span className="font-mono text-[12.5px] text-[var(--wp-text-muted)]">
                http://127.0.0.1:
              </span>
              <input
                type="number"
                value={port}
                onChange={(e) => setPort(e.target.value)}
                className="w-28 rounded-md border border-[var(--wp-border-strong)] bg-[var(--wp-sub)] px-3 py-1.5 font-mono text-[12.5px] text-[var(--wp-text-strong)] outline-none focus:border-[var(--wp-accent)]"
              />
              <span className="font-mono text-[12.5px] text-[var(--wp-text-muted)]">
                /mcp
              </span>
            </div>
          </div>

          <div className="wp-tactile-card space-y-4 rounded-xl px-6 py-5">
            <div>
              <div className="text-[13px] font-medium text-[var(--wp-text-strong)]">
                可选：外部 Rerank / Embedding 模型
              </div>
              <div className="mt-0.5 text-[12px] text-[var(--wp-text-muted)]">
                留空则使用内置零依赖跨语言语义向量与 Cross-Feature 精排；填写后优先请求外部端点，超时自动回退。
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11.5px] text-[var(--wp-text-muted)]">
                  Rerank API URL
                </label>
                <input
                  type="text"
                  value={extRerankUrl}
                  onChange={(e) => setExtRerankUrl(e.target.value)}
                  placeholder="http://127.0.0.1:8080/rerank"
                  className="w-full rounded-md border border-[var(--wp-border-strong)] bg-[var(--wp-sub)] px-3 py-1.5 font-mono text-[12px] text-[var(--wp-text-strong)] placeholder-[var(--wp-text-faint)] outline-none focus:border-[var(--wp-accent)]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11.5px] text-[var(--wp-text-muted)]">
                  Rerank 模型名
                </label>
                <input
                  type="text"
                  value={extRerankModel}
                  onChange={(e) => setExtRerankModel(e.target.value)}
                  placeholder="bge-reranker-v2-m3"
                  className="w-full rounded-md border border-[var(--wp-border-strong)] bg-[var(--wp-sub)] px-3 py-1.5 font-mono text-[12px] text-[var(--wp-text-strong)] placeholder-[var(--wp-text-faint)] outline-none focus:border-[var(--wp-accent)]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11.5px] text-[var(--wp-text-muted)]">
                  Embedding API URL
                </label>
                <input
                  type="text"
                  value={extEmbedUrl}
                  onChange={(e) => setExtEmbedUrl(e.target.value)}
                  placeholder="http://127.0.0.1:11434/api/embeddings"
                  className="w-full rounded-md border border-[var(--wp-border-strong)] bg-[var(--wp-sub)] px-3 py-1.5 font-mono text-[12px] text-[var(--wp-text-strong)] placeholder-[var(--wp-text-faint)] outline-none focus:border-[var(--wp-accent)]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11.5px] text-[var(--wp-text-muted)]">
                  Embedding 模型名
                </label>
                <input
                  type="text"
                  value={extEmbedModel}
                  onChange={(e) => setExtEmbedModel(e.target.value)}
                  placeholder="bge-m3"
                  className="w-full rounded-md border border-[var(--wp-border-strong)] bg-[var(--wp-sub)] px-3 py-1.5 font-mono text-[12px] text-[var(--wp-text-strong)] placeholder-[var(--wp-text-faint)] outline-none focus:border-[var(--wp-accent)]"
                />
              </div>
            </div>
          </div>

          <div className="wp-tactile-card flex flex-wrap items-center justify-between gap-3 rounded-xl px-6 py-4">
            <div className="flex flex-wrap items-center gap-2">
              <InlineConfirmButton
                label="恢复内置示例知识库"
                confirmLabel="确认恢复示例"
                variant="warning"
                icon={<RotateCcw className="h-3.5 w-3.5" />}
                onConfirm={async () => {
                  await onResetDemoData()
                  setDataActionNotice('已恢复内置示例知识库 ✓')
                  setTimeout(() => setDataActionNotice(null), 2200)
                }}
              />

              <InlineConfirmButton
                label="清空全部文档与索引"
                confirmLabel="确认清空全部"
                variant="danger"
                icon={<Trash2 className="h-3.5 w-3.5" />}
                onConfirm={async () => {
                  await onClearAllData()
                  setDataActionNotice('已清空全部本地文档与索引 ✓')
                  setTimeout(() => setDataActionNotice(null), 2200)
                }}
              />

              {dataActionNotice && (
                <span className="text-[12px] text-[var(--wp-emerald-text)]">
                  {dataActionNotice}
                </span>
              )}
            </div>

            <button
              type="submit"
              className="flex items-center gap-1.5 rounded-md bg-[var(--wp-accent)] px-4 py-1.5 text-[12.5px] font-medium text-[var(--wp-accent-ink)] transition hover:opacity-90"
            >
              <Save className="h-3.5 w-3.5" />
              {savedNotice ? '已保存 ✓' : '保存配置'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
