import React, { useCallback, useEffect, useState } from 'react'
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
  Wifi,
  SlidersHorizontal,
  Database,
  Cpu,
  Folder,
  FileText,
  Copy,
  Check
} from 'lucide-react'
import type {
  AppUpdateState,
  CloseBehavior,
  McpServerConfig,
  ProxyMode,
  ThemePreference,
  TrashItem
} from '@core/types'
import { InlineConfirmButton } from './InlineConfirmButton'

type SettingsGroup = 'general' | 'network' | 'storage' | 'advanced'

interface SettingsViewProps {
  config: McpServerConfig
  themePreference: ThemePreference
  onChangeTheme: (pref: ThemePreference) => void
  dataDir: string
  totalDocs: number
  totalChunks: number
  trashCount: number
  updateState: AppUpdateState | null
  onRefreshSnapshot: () => Promise<void>
  onCheckUpdates: () => Promise<void>
  onDownloadUpdate: () => Promise<void>
  onQuitAndInstall: () => Promise<void>
  onOpenExternal: (url: string) => Promise<void>
  onSaveConfig: (partial: Partial<McpServerConfig>) => Promise<void>
  onResetDemoData: () => Promise<void>
  onClearAllData: () => Promise<void>
}

function formatTrashTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  })
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  config,
  themePreference,
  onChangeTheme,
  dataDir,
  totalDocs,
  totalChunks,
  trashCount,
  updateState,
  onRefreshSnapshot,
  onCheckUpdates,
  onDownloadUpdate,
  onQuitAndInstall,
  onOpenExternal,
  onSaveConfig,
  onResetDemoData,
  onClearAllData
}) => {
  const [activeGroup, setActiveGroup] = useState<SettingsGroup>('general')
  const [port, setPort] = useState(String(config.port))
  const [closeBehavior, setCloseBehavior] = useState<CloseBehavior>(
    config.closeBehavior ?? 'tray'
  )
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
  const [copiedPath, setCopiedPath] = useState(false)
  const [dataActionNotice, setDataActionNotice] = useState<string | null>(null)
  const [trashItems, setTrashItems] = useState<TrashItem[]>([])
  const [trashNotice, setTrashNotice] = useState<string | null>(null)

  const loadTrash = useCallback(async () => {
    const items = await window.waterproof.kb.getTrash()
    setTrashItems(items)
  }, [])

  useEffect(() => {
    loadTrash()
    const unsub = window.waterproof.kb.onChanged(() => {
      loadTrash()
    })
    return () => unsub()
  }, [loadTrash, trashCount])

  const showTrashFeedback = (msg: string) => {
    setTrashNotice(msg)
    setTimeout(() => setTrashNotice(null), 2400)
  }

  const handleSaveSettings = async (e?: React.FormEvent) => {
    e?.preventDefault()
    const numPort = Math.max(1024, Math.min(65535, Number(port) || 3344))
    await onSaveConfig({
      port: numPort,
      closeBehavior,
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

  const handleRestoreTrashItem = async (item: TrashItem) => {
    const res = await window.waterproof.kb.restoreTrashItem(item.id)
    if (res.restored) {
      await loadTrash()
      await onRefreshSnapshot()
      const label = item.kind === 'collection' ? item.collection.name : item.document.title
      showTrashFeedback(`已还原「${label}」（${res.restoredDocs} 篇文档）✓`)
    }
  }

  const handlePurgeTrashItem = async (item: TrashItem) => {
    const ok = await window.waterproof.kb.purgeTrashItem(item.id)
    if (ok) {
      await loadTrash()
      await onRefreshSnapshot()
      const label = item.kind === 'collection' ? item.collection.name : item.document.title
      showTrashFeedback(`已彻底清理「${label}」`)
    }
  }

  const handleEmptyTrash = async () => {
    const removed = await window.waterproof.kb.emptyTrash()
    await loadTrash()
    await onRefreshSnapshot()
    showTrashFeedback(`已清空废纸篓（共 ${removed} 项）`)
  }

  const hasUpdateBadge =
    updateState?.status === 'available' || updateState?.status === 'downloaded'

  const groups: Array<{
    key: SettingsGroup
    label: string
    desc: string
    icon: React.ReactNode
    badge?: React.ReactNode
  }> = [
    {
      key: 'general',
      label: '常规与外观',
      desc: '主题与窗口行为',
      icon: <SlidersHorizontal className="h-3.5 w-3.5" />
    },
    {
      key: 'network',
      label: '网络与服务',
      desc: '代理与 MCP 端口',
      icon: <Globe className="h-3.5 w-3.5" />
    },
    {
      key: 'storage',
      label: '存储与废纸篓',
      desc: '索引还原与清理',
      icon: <Database className="h-3.5 w-3.5" />,
      badge:
        trashItems.length > 0 ? (
          <span className="rounded bg-[var(--wp-hover)] px-1.5 py-0.2 font-mono text-[10px] text-[var(--wp-text-secondary)] tabular-nums">
            {trashItems.length}
          </span>
        ) : null
    },
    {
      key: 'advanced',
      label: '模型扩展与更新',
      desc: '外部推理与版本',
      icon: <Cpu className="h-3.5 w-3.5" />,
      badge: hasUpdateBadge ? (
        <span
          title="发现可用新版本"
          className="wp-led-online h-1.5 w-1.5 rounded-full"
        />
      ) : null
    }
  ]

  return (
    <div className="flex h-full min-h-0 bg-[var(--wp-canvas)]">
      {/* 左侧设置分组导航 */}
      <aside className="wp-tactile-well flex w-[228px] shrink-0 flex-col border-r border-[var(--wp-border)] p-3.5">
        <div className="mb-3 px-2">
          <h1 className="text-[14px] font-semibold text-[var(--wp-text-strong)]">设置中心</h1>
          <p className="mt-0.5 text-[11px] text-[var(--wp-text-muted)]">
            分组管理外观、网络、废纸篓与更新
          </p>
        </div>

        <nav aria-label="设置分组" className="space-y-1">
          {groups.map((grp) => {
            const active = activeGroup === grp.key
            return (
              <button
                key={grp.key}
                type="button"
                onClick={() => setActiveGroup(grp.key)}
                className={`relative flex w-full items-center justify-between rounded-lg border px-2.5 py-2 text-left transition ${
                  active
                    ? 'wp-tactile-card border-[var(--wp-accent)]/50 text-[var(--wp-text-strong)] ring-1 ring-[var(--wp-accent)]/20'
                    : 'border-transparent text-[var(--wp-text-secondary)] hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]'
                }`}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <span className={active ? 'text-[var(--wp-accent)]' : 'text-[var(--wp-text-muted)]'}>
                    {grp.icon}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-[12.5px] font-medium">
                      {grp.label}
                    </span>
                    <span className="block truncate text-[10.5px] text-[var(--wp-text-faint)]">
                      {grp.desc}
                    </span>
                  </span>
                </span>
                {grp.badge}
              </button>
            )
          })}
        </nav>

        <div className="mt-auto rounded-lg border border-[var(--wp-border)] bg-[var(--wp-sub)] px-3 py-2.5 font-mono text-[10.5px] text-[var(--wp-text-muted)] tabular-nums">
          <div className="flex items-center justify-between">
            <span>版本</span>
            <span className="text-[var(--wp-accent-text)]">
              v{updateState?.currentVersion ?? '1.0.1'}
            </span>
          </div>
          <div className="mt-1 flex items-center justify-between">
            <span>索引规模</span>
            <span>
              {totalDocs}d · {totalChunks}c
            </span>
          </div>
        </div>
      </aside>

      {/* 右侧分组内容面板 */}
      <div className="wp-tactile-well flex-1 overflow-y-auto px-8 py-7">
        <div className="mx-auto max-w-2xl space-y-5">
          {activeGroup === 'general' && (
            <>
              <div>
                <h2 className="text-[15px] font-semibold text-[var(--wp-text-strong)]">
                  常规与外观
                </h2>
                <p className="mt-0.5 text-[12px] text-[var(--wp-text-muted)]">
                  配置界面视觉主题以及主窗口关闭时的后台驻留策略
                </p>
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

              {/* 窗口关闭与托盘常驻行为 */}
              <div className="wp-tactile-card space-y-3 rounded-xl px-6 py-5">
                <div>
                  <div className="text-[13px] font-medium text-[var(--wp-text-strong)]">
                    关闭主窗口行为
                  </div>
                  <div className="mt-0.5 text-[11.5px] text-[var(--wp-text-muted)]">
                    启动与安装完成后始终前台显示主窗口；此处可配置点击右上角关闭按钮后的去向
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {(
                    [
                      {
                        key: 'tray',
                        label: '最小化到系统托盘（推荐）',
                        desc: '关闭窗口后隐藏到托盘，保持本地 MCP 服务持续在线'
                      },
                      {
                        key: 'quit',
                        label: '直接退出应用',
                        desc: '点击关闭按钮立即结束进程与本地 MCP HTTP 服务'
                      }
                    ] as const
                  ).map((opt) => {
                    const active = closeBehavior === opt.key
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={async () => {
                          setCloseBehavior(opt.key)
                          await onSaveConfig({ closeBehavior: opt.key })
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
              </div>
            </>
          )}

          {activeGroup === 'network' && (
            <form onSubmit={handleSaveSettings} className="space-y-5">
              <div>
                <h2 className="text-[15px] font-semibold text-[var(--wp-text-strong)]">
                  网络与服务
                </h2>
                <p className="mt-0.5 text-[12px] text-[var(--wp-text-muted)]">
                  管理本地模型下载/更新的网络代理策略，以及本机 MCP HTTP 服务监听端口
                </p>
              </div>

              {/* 网络与代理设置 */}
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
                    <Wifi
                      className={`h-3 w-3 ${testingProxy ? 'animate-pulse text-[var(--wp-accent)]' : ''}`}
                    />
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

              {/* MCP HTTP 端口 */}
              <div className="wp-tactile-card flex flex-wrap items-center justify-between gap-4 rounded-xl px-6 py-5">
                <div className="space-y-2">
                  <div className="text-[13px] font-medium text-[var(--wp-text-strong)]">
                    MCP HTTP 监听端口
                  </div>
                  <div className="flex items-center gap-2.5">
                    <span className="font-mono text-[12.5px] text-[var(--wp-text-muted)]">
                      http://127.0.0.1:
                    </span>
                    <input
                      type="number"
                      value={port}
                      onChange={(e) => setPort(e.target.value)}
                      className="w-24 rounded-md border border-[var(--wp-border-strong)] bg-[var(--wp-sub)] px-3 py-1.5 font-mono text-[12.5px] text-[var(--wp-text-strong)] outline-none focus:border-[var(--wp-accent)]"
                    />
                    <span className="font-mono text-[12.5px] text-[var(--wp-text-muted)]">
                      /mcp
                    </span>
                  </div>
                </div>

                <button
                  type="submit"
                  className="flex items-center gap-1.5 rounded-md bg-[var(--wp-accent)] px-4 py-1.5 text-[12px] font-medium text-[var(--wp-accent-ink)] transition hover:opacity-90"
                >
                  <Save className="h-3.5 w-3.5" />
                  {savedNotice ? '已保存 ✓' : '保存网络配置'}
                </button>
              </div>
            </form>
          )}

          {activeGroup === 'storage' && (
            <>
              <div>
                <h2 className="text-[15px] font-semibold text-[var(--wp-text-strong)]">
                  存储与废纸篓
                </h2>
                <p className="mt-0.5 text-[12px] text-[var(--wp-text-muted)]">
                  查看本地索引目录、从废纸篓还原误删的知识集/文档，或执行数据重置
                </p>
              </div>

              {/* 本地存储概览 */}
              <div className="wp-tactile-card space-y-2.5 rounded-xl px-6 py-5 text-[12.5px]">
                <div className="flex items-center justify-between">
                  <div className="font-mono text-[11px] uppercase tracking-wider text-[var(--wp-text-muted)]">
                    LOCAL INDEX STORAGE
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await navigator.clipboard.writeText(dataDir)
                      setCopiedPath(true)
                      setTimeout(() => setCopiedPath(false), 1600)
                    }}
                    className="flex items-center gap-1 rounded border border-[var(--wp-border)] bg-[var(--wp-sub)] px-2 py-0.5 text-[11px] text-[var(--wp-text-secondary)] transition hover:border-[var(--wp-border-strong)] hover:text-[var(--wp-text-strong)]"
                  >
                    {copiedPath ? (
                      <>
                        <Check className="h-3 w-3 text-[var(--wp-emerald)]" />
                        <span>已复制路径</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" />
                        <span>复制目录</span>
                      </>
                    )}
                  </button>
                </div>
                <div className="rounded-md border border-[var(--wp-border)] bg-[var(--wp-sub)] px-3 py-2 font-mono text-[12px] text-[var(--wp-text)]">
                  {dataDir}
                </div>
                <div className="text-[var(--wp-text-muted)] tabular-nums">
                  已索引 {totalDocs} 篇文档 · 共 {totalChunks} 个结构化切片 · 废纸篓暂存{' '}
                  {trashItems.length} 项
                </div>
              </div>

              {/* 废纸篓：还原或彻底清理 */}
              <div className="wp-tactile-card space-y-3 rounded-xl px-6 py-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Trash2 className="h-4 w-4 text-[var(--wp-accent)]" />
                    <div>
                      <div className="text-[13px] font-medium text-[var(--wp-text-strong)]">
                        废纸篓（{trashItems.length}）
                      </div>
                      <div className="text-[11.5px] text-[var(--wp-text-muted)]">
                        删除的知识集与文档会进入此处，支持一键还原或彻底清理释放空间
                      </div>
                    </div>
                  </div>

                  {trashItems.length > 0 && (
                    <InlineConfirmButton
                      label="清空废纸篓"
                      confirmLabel="确认全部清理"
                      variant="danger"
                      compact
                      icon={<Trash2 className="h-3 w-3" />}
                      onConfirm={handleEmptyTrash}
                    />
                  )}
                </div>

                {trashNotice && (
                  <div className="rounded-md border border-[var(--wp-emerald)]/30 bg-[var(--wp-emerald-soft)] px-3 py-1.5 text-[12px] text-[var(--wp-emerald-text)]">
                    {trashNotice}
                  </div>
                )}

                {trashItems.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-[var(--wp-border)] bg-[var(--wp-sub)]/60 px-4 py-8 text-center text-[12px] text-[var(--wp-text-muted)]">
                    废纸篓为空 — 从侧栏删除的知识集或阅读器删除的文档都会安全暂存在这里。
                  </div>
                ) : (
                  <div className="max-h-[320px] space-y-2 overflow-y-auto pr-1">
                    {trashItems.map((item) => {
                      const isCol = item.kind === 'collection'
                      const title = isCol ? item.collection.name : item.document.title
                      const subtitle = isCol
                        ? `包含 ${item.documents.length} 篇文档 · ${item.chunks.length} 个切片`
                        : `原属「${item.originCollectionName}」· ${item.document.path} · ${item.chunks.length} 个切片`

                      return (
                        <div
                          key={item.id}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--wp-border)] bg-[var(--wp-sub)] px-3.5 py-2.5"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              {isCol ? (
                                <Folder
                                  className="h-3.5 w-3.5 shrink-0"
                                  style={{ color: item.collection.color }}
                                />
                              ) : (
                                <FileText className="h-3.5 w-3.5 shrink-0 text-[var(--wp-text-muted)]" />
                              )}
                              <span className="rounded bg-[var(--wp-hover)] px-1.5 py-0.2 font-mono text-[10px] text-[var(--wp-text-secondary)]">
                                {isCol ? '知识集' : '文档'}
                              </span>
                              <span className="truncate text-[12.5px] font-medium text-[var(--wp-text-strong)]">
                                {title}
                              </span>
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[var(--wp-text-muted)] tabular-nums">
                              <span className="truncate">{subtitle}</span>
                              <span className="opacity-40">·</span>
                              <span className="font-mono text-[10.5px]">
                                删除于 {formatTrashTime(item.deletedAt)}
                              </span>
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleRestoreTrashItem(item)}
                              className="flex items-center gap-1 rounded-md border border-[var(--wp-accent)]/35 bg-[var(--wp-accent-soft)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--wp-accent-text)] transition hover:opacity-90"
                            >
                              <RotateCcw className="h-3 w-3" />
                              还原
                            </button>
                            <InlineConfirmButton
                              label="清理"
                              confirmLabel="彻底清理"
                              variant="danger"
                              compact
                              icon={<Trash2 className="h-3 w-3" />}
                              onConfirm={() => handlePurgeTrashItem(item)}
                            />
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>

              {/* 数据重置与清空 */}
              <div className="wp-tactile-card space-y-3 rounded-xl px-6 py-5">
                <div className="text-[13px] font-medium text-[var(--wp-text-strong)]">
                  知识库重置与维护
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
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
              </div>
            </>
          )}

          {activeGroup === 'advanced' && (
            <>
              <div>
                <h2 className="text-[15px] font-semibold text-[var(--wp-text-strong)]">
                  模型扩展与更新
                </h2>
                <p className="mt-0.5 text-[12px] text-[var(--wp-text-muted)]">
                  配置可选外部 Rerank / Embedding 推理服务，并管理 GitHub Release 版本更新
                </p>
              </div>

              {/* 外部模型接入 */}
              <form
                onSubmit={handleSaveSettings}
                className="wp-tactile-card space-y-4 rounded-xl px-6 py-5"
              >
                <div>
                  <div className="text-[13px] font-medium text-[var(--wp-text-strong)]">
                    可选：外部 Rerank / Embedding 模型
                  </div>
                  <div className="mt-0.5 text-[12px] text-[var(--wp-text-muted)]">
                    留空则使用内置本地 GGUF 与 Cross-Feature 精排；填写后优先请求外部端点，超时自动回退。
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

                <div className="flex justify-end">
                  <button
                    type="submit"
                    className="flex items-center gap-1.5 rounded-md bg-[var(--wp-accent)] px-4 py-1.5 text-[12px] font-medium text-[var(--wp-accent-ink)] transition hover:opacity-90"
                  >
                    <Save className="h-3.5 w-3.5" />
                    {savedNotice ? '已保存 ✓' : '保存模型配置'}
                  </button>
                </div>
              </form>

              {/* 软件版本与 GitHub Release 自动更新 */}
              <div className="wp-tactile-card space-y-3 rounded-xl px-6 py-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span
                      className={`h-2 w-2 rounded-full ${
                        hasUpdateBadge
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
                      v{updateState?.currentVersion ?? '1.0.1'}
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
            </>
          )}
        </div>
      </div>
    </div>
  )
}
