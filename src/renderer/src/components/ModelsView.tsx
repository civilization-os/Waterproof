import React, { useEffect, useState } from 'react'
import {
  Cpu,
  Download,
  Trash2,
  RefreshCw,
  FolderOpen,
  X,
  CheckCircle2,
  Zap
} from 'lucide-react'
import type {
  LlamaEngineStatus,
  LocalModelStatus,
  ModelMirror,
  ModelRole,
  ModelTierId,
  ModelTierPreset,
  ResolvedModelTierId,
  SystemHardwareProfile
} from '@core/types'
import { InlineConfirmButton } from './InlineConfirmButton'

interface ModelsStateSnapshot {
  hardware: SystemHardwareProfile
  tiers: ModelTierPreset[]
  models: LocalModelStatus[]
  engine: LlamaEngineStatus
  modelsDir: string
  selectedTier: ModelTierId
  mirror: ModelMirror
  enableLocalLlmDisambiguation: boolean
}

export const ModelsView: React.FC = () => {
  const [state, setState] = useState<ModelsStateSnapshot | null>(null)
  const [reindexing, setReindexing] = useState(false)
  const [reindexNotice, setReindexNotice] = useState<string | null>(null)

  const refresh = async () => {
    const s = await window.waterproof.models.getState()
    setState(s)
  }

  useEffect(() => {
    refresh()
    const unsubProgress = window.waterproof.models.onDownloadProgress((p) => {
      setState((prev) => {
        if (!prev) return prev
        return {
          ...prev,
          models: prev.models.map((m) => {
            if (m.spec.id !== p.modelId) return m
            if (p.done) {
              return {
                ...m,
                installed: true,
                downloading: false,
                progressPercent: 100,
                downloadedBytes: p.downloadedBytes,
                totalBytes: p.totalBytes,
                speedMBps: 0,
                error: undefined
              }
            }
            if (p.error) {
              return {
                ...m,
                downloading: false,
                speedMBps: 0,
                error: p.error
              }
            }
            return {
              ...m,
              downloading: true,
              progressPercent: p.progressPercent,
              downloadedBytes: p.downloadedBytes,
              totalBytes: p.totalBytes,
              speedMBps: p.speedMBps,
              error: undefined
            }
          })
        }
      })
      if (p.done) {
        refresh()
      }
    })

    const unsubEngine = window.waterproof.models.onEngineChanged((engine) => {
      setState((prev) => (prev ? { ...prev, engine } : prev))
    })

    return () => {
      unsubProgress()
      unsubEngine()
    }
  }, [])

  if (!state) {
    return (
      <div className="flex h-full items-center justify-center bg-[var(--wp-canvas)] text-[13px] text-[var(--wp-text-muted)]">
        正在探测本机硬件与 llama.cpp 推理引擎...
      </div>
    )
  }

  const { hardware, tiers, models, engine, modelsDir, selectedTier, mirror } = state

  const handleReindex = async () => {
    setReindexing(true)
    setReindexNotice(null)
    try {
      const res = await window.waterproof.models.reindexAllDocuments()
      setReindexNotice(`已重建 ${res.docCount} 篇 / ${res.chunkCount} 切片（使用 ${res.usedModel}）`)
      setTimeout(() => setReindexNotice(null), 4000)
    } finally {
      setReindexing(false)
    }
  }

  const tierHasMissingModels = (tierId: ResolvedModelTierId) => {
    const tier = tiers.find((t) => t.id === tierId)
    if (!tier) return false
    const ids = [tier.embeddingModelId, tier.rerankModelId, tier.llmModelId].filter(
      Boolean
    ) as string[]
    return ids.some((id) => {
      const m = models.find((x) => x.spec.id === id)
      return m && !m.installed
    })
  }

  const roleLabels: Record<ModelRole, string> = {
    embedding: 'Embedding 向量',
    rerank: 'Rerank 精排',
    llm: 'LLM 消歧改写'
  }

  const activeTierPreset =
    tiers.find((t) => t.id === engine.activeTier) ?? tiers[0]
  const baySpecs: Array<{
    bay: string
    role: ModelRole
    label: string
    modelId: string | null
  }> = [
    {
      bay: 'BAY 01',
      role: 'embedding',
      label: '向量编码槽',
      modelId: activeTierPreset?.embeddingModelId ?? null
    },
    {
      bay: 'BAY 02',
      role: 'rerank',
      label: '交叉精排槽',
      modelId: activeTierPreset?.rerankModelId ?? null
    },
    {
      bay: 'BAY 03',
      role: 'llm',
      label: '消歧改写槽',
      modelId: activeTierPreset?.llmModelId ?? null
    }
  ]

  const totalVramGB =
    hardware.gpus.reduce((sum, g) => sum + (g.vramMB || 0), 0) / 1024

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto bg-[var(--wp-canvas)]">
      {/* 顶部硬件 OLED 监视器控制台 */}
      <div className="border-b border-[var(--wp-border)] px-8 py-5">
        <div className="wp-oled-panel rounded-xl p-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="wp-led-online h-2 w-2 rounded-full" />
                <Cpu className="h-4 w-4 text-[#8fa0ff]" />
                <h1 className="text-[14.5px] font-semibold tracking-tight text-white">
                  LOCAL COMPUTE MONITOR · llama.cpp
                </h1>
                <span className="rounded border border-emerald-400/30 bg-emerald-500/15 px-2 py-0.5 font-mono text-[10.5px] uppercase text-emerald-300">
                  {engine.backend === 'fallback'
                    ? 'FALLBACK MODE'
                    : `${engine.backend} READY`}
                </span>
                <span className="rounded border border-indigo-400/30 bg-indigo-500/15 px-2 py-0.5 font-mono text-[10.5px] uppercase text-indigo-200">
                  TIER · {engine.activeTier}
                </span>
              </div>

              <div className="mt-3 grid grid-cols-1 gap-2 font-mono text-[11.5px] text-slate-300 sm:grid-cols-3">
                <div className="rounded-md border border-white/10 bg-white/[0.03] px-3 py-2">
                  <div className="text-[10px] uppercase tracking-wider text-slate-400">
                    Processor & Threads
                  </div>
                  <div className="mt-0.5 truncate text-slate-100">
                    {hardware.cpuModel} · {hardware.cpuCores}T
                  </div>
                </div>
                <div className="rounded-md border border-white/10 bg-white/[0.03] px-3 py-2">
                  <div className="text-[10px] uppercase tracking-wider text-slate-400">
                    Memory & VRAM
                  </div>
                  <div className="mt-0.5 truncate text-slate-100 tabular-nums">
                    {hardware.totalRamGB} GB RAM
                    {totalVramGB > 0 ? ` · ${totalVramGB.toFixed(1)} GB VRAM` : ' · 共享内存'}
                  </div>
                </div>
                <div className="rounded-md border border-white/10 bg-white/[0.03] px-3 py-2">
                  <div className="text-[10px] uppercase tracking-wider text-slate-400">
                    Accelerator / Advisor
                  </div>
                  <div className="mt-0.5 truncate text-indigo-200" title={hardware.reason}>
                    {hardware.gpus[0]?.name ?? hardware.reason}
                  </div>
                </div>
              </div>

              <p className="mt-2.5 font-mono text-[11px] text-slate-400">
                ADVISOR &gt; {hardware.reason}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* 下载镜像切换 */}
              <div className="flex rounded-md border border-white/15 bg-black/40 p-0.5 text-[11.5px]">
                <button
                  onClick={async () => {
                    await window.waterproof.models.setMirror('hf-mirror')
                    await refresh()
                  }}
                  className={`rounded px-2.5 py-1 transition ${
                    mirror === 'hf-mirror'
                      ? 'bg-white/15 font-medium text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  hf-mirror 国内镜像
                </button>
                <button
                  onClick={async () => {
                    await window.waterproof.models.setMirror('huggingface')
                    await refresh()
                  }}
                  className={`rounded px-2.5 py-1 transition ${
                    mirror === 'huggingface'
                      ? 'bg-white/15 font-medium text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  HuggingFace
                </button>
              </div>

              <button
                onClick={handleReindex}
                disabled={reindexing}
                className="flex items-center gap-1.5 rounded-md bg-[var(--wp-accent)] px-3 py-1.5 text-[12px] font-medium text-[var(--wp-accent-ink)] shadow-sm transition hover:opacity-90 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${reindexing ? 'animate-spin' : ''}`} />
                {reindexing ? '重建向量中...' : '重建知识库向量'}
              </button>
            </div>
          </div>

          {/* 3-Bay 模型槽位实时插卡状态条 */}
          <div className="mt-4 grid grid-cols-1 gap-2.5 border-t border-white/10 pt-3.5 md:grid-cols-3">
            {baySpecs.map((bay) => {
              const loadedPath = engine.loadedModels[bay.role]
              const loadedModel = loadedPath
                ? models.find((m) => m.filePath === loadedPath)
                : undefined
              const status =
                loadedModel ??
                (bay.modelId ? models.find((m) => m.spec.id === bay.modelId) : undefined)
              const disabledByToggle =
                bay.role === 'llm' && !state.enableLocalLlmDisambiguation
              const loaded = Boolean((loadedPath || status?.loadedInEngine) && !disabledByToggle)
              const installed = Boolean(status?.installed || loadedPath)
              const residentLabel =
                bay.role === 'llm' ? 'ACTIVE' : '常驻内存'
              return (
                <div
                  key={bay.bay}
                  className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-black/30 px-3 py-2 font-mono text-[11px]"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] text-slate-400">{bay.bay}</span>
                      <span className="text-slate-200">{bay.label}</span>
                    </div>
                    <div className="mt-0.5 truncate text-[11px] text-slate-400">
                      {disabledByToggle
                        ? '已旁路 (规则消歧)'
                        : status?.spec.name ??
                          (loadedPath ? loadedPath.split(/[/\\]/).pop() : '内置轻量算法接管')}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <span
                      className={`h-2 w-2 rounded-full ${
                        loaded
                          ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]'
                          : installed && !disabledByToggle
                            ? 'bg-amber-400'
                            : 'bg-slate-600'
                      }`}
                    />
                    <span
                      className={`text-[10px] uppercase ${
                        loaded
                          ? 'text-emerald-300'
                          : installed && !disabledByToggle
                            ? 'text-amber-300'
                            : 'text-slate-400'
                      }`}
                    >
                      {disabledByToggle
                        ? 'BYPASS'
                        : loaded
                          ? residentLabel
                          : installed
                            ? 'READY'
                            : bay.modelId
                              ? 'EMPTY'
                              : 'BUILTIN'}
                    </span>
                  </div>
                </div>
              )
            })}
          </div>

          {/* 常驻缓存加速监视条 */}
          {engine.cacheStats && (
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 bg-black/25 px-3 py-1.5 font-mono text-[10.5px] text-slate-300 tabular-nums">
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-slate-400">CACHE ACCELERATION</span>
                <span>
                  Embedding 命中{' '}
                  <strong className="text-emerald-300">{engine.cacheStats.embeddingHits}</strong>
                  {' / '}
                  {engine.cacheStats.embeddingHits + engine.cacheStats.embeddingMisses}
                  <span className="ml-1 text-slate-400">
                    ({engine.cacheStats.embeddingEntries} 项)
                  </span>
                </span>
                <span className="opacity-30">|</span>
                <span>
                  Rerank 命中{' '}
                  <strong className="text-emerald-300">{engine.cacheStats.rerankHits}</strong>
                  {' / '}
                  {engine.cacheStats.rerankHits + engine.cacheStats.rerankMisses}
                  <span className="ml-1 text-slate-400">
                    ({engine.cacheStats.rerankEntries} 项)
                  </span>
                </span>
              </div>
              {engine.vramUsedMB > 0 && (
                <span className="text-slate-400">
                  VRAM {engine.vramUsedMB} / {engine.vramTotalMB} MB
                </span>
              )}
            </div>
          )}

          {engine.lastError && (
            <div className="mt-2.5 rounded-md border border-amber-400/30 bg-amber-500/10 px-3 py-1.5 font-mono text-[11px] text-amber-200">
              推理引擎提示: {engine.lastError}
            </div>
          )}
        </div>

        {reindexNotice && (
          <div className="mt-3 rounded-md border border-[var(--wp-emerald)]/30 bg-[var(--wp-emerald-soft)] px-3 py-1.5 text-[12px] text-[var(--wp-emerald-text)]">
            {reindexNotice}
          </div>
        )}
      </div>

      {/* 四档硬件自适应模型组合插槽 */}
      <div className="wp-tactile-well border-b border-[var(--wp-border)] px-8 py-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[12.5px] font-medium text-[var(--wp-text-strong)]">
            <Zap className="h-3.5 w-3.5 text-[var(--wp-accent)]" />
            <span>硬件自适应模型卡组（点击切换槽位组合）</span>
            <button
              onClick={async () => {
                await window.waterproof.models.setTier('auto')
                await refresh()
              }}
              className={`ml-1 rounded px-2 py-0.5 font-mono text-[11px] transition ${
                selectedTier === 'auto'
                  ? 'bg-[var(--wp-accent-soft)] text-[var(--wp-accent-text)] ring-1 ring-[var(--wp-accent)]/30'
                  : 'bg-[var(--wp-elevated)] text-[var(--wp-text-muted)] hover:text-[var(--wp-text-strong)]'
              }`}
            >
              AUTO · {hardware.recommendedTier.toUpperCase()}
            </button>
          </div>

          <div className="flex items-center gap-2.5 text-[12px] text-[var(--wp-text-secondary)]">
            <span id="llm-disambig-label">启用本地 Qwen GGUF 意图消歧改写</span>
            <button
              type="button"
              role="switch"
              aria-checked={state.enableLocalLlmDisambiguation}
              aria-labelledby="llm-disambig-label"
              onClick={async () => {
                await window.waterproof.models.setLlmDisambiguation(
                  !state.enableLocalLlmDisambiguation
                )
                await refresh()
              }}
              className="relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border border-[var(--wp-border-strong)] transition"
              style={{
                backgroundColor: state.enableLocalLlmDisambiguation
                  ? 'var(--wp-accent)'
                  : 'var(--wp-input)',
                boxShadow: 'var(--wp-shadow-recessed)'
              }}
            >
              <span
                className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition ${
                  state.enableLocalLlmDisambiguation ? 'translate-x-[18px]' : 'translate-x-0.5'
                }`}
              />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {tiers.map((tier, idx) => {
            const isEffective = engine.activeTier === tier.id
            const isRecommended = hardware.recommendedTier === tier.id
            const missing = tierHasMissingModels(tier.id)
            return (
              <div
                key={tier.id}
                onClick={async () => {
                  await window.waterproof.models.setTier(tier.id)
                  await refresh()
                }}
                className={`wp-tactile-card flex cursor-pointer flex-col justify-between rounded-xl p-3.5 transition ${
                  isEffective
                    ? 'border-[var(--wp-accent)] ring-1 ring-[var(--wp-accent)]/35'
                    : 'hover:border-[var(--wp-border-strong)]'
                }`}
              >
                <div>
                  <div className="mb-1.5 flex items-center justify-between font-mono text-[10px] text-[var(--wp-text-faint)]">
                    <span>SLOT 0{idx + 1}</span>
                    <span className="flex items-center gap-1.5">
                      {isRecommended && (
                        <span className="rounded bg-[var(--wp-emerald-soft)] px-1.5 py-0.5 font-sans text-[10px] text-[var(--wp-emerald-text)]">
                          本机推荐
                        </span>
                      )}
                      <span
                        className={`h-2 w-2 rounded-full ${
                          isEffective
                            ? 'wp-led-online'
                            : 'bg-[var(--wp-border-strong)]'
                        }`}
                      />
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[13.5px] font-semibold text-[var(--wp-text-strong)]">
                      {tier.name}
                    </span>
                  </div>
                  <div className="mt-1 font-mono text-[11px] text-[var(--wp-accent-text)]">
                    {tier.badge}
                  </div>
                  <p className="mt-2 text-[11.5px] leading-relaxed text-[var(--wp-text-muted)]">
                    {tier.summary}
                  </p>
                </div>

                {missing && (
                  <button
                    type="button"
                    onClick={async (e) => {
                      e.stopPropagation()
                      await window.waterproof.models.setTier(tier.id)
                      await window.waterproof.models.downloadTierBundle(tier.id)
                      await refresh()
                    }}
                    className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-md border border-[var(--wp-border-strong)] bg-[var(--wp-sub)] py-1.5 text-[11.5px] font-medium text-[var(--wp-text-strong)] transition hover:border-[var(--wp-accent)]"
                  >
                    <Download className="h-3 w-3 text-[var(--wp-accent)]" />
                    一键拉取本档模型
                  </button>
                )}
              </div>
            )
          })}
        </div>
      </div>

      {/* GGUF 模型文件管理列表（无框行布局） */}
      <div className="flex-1 px-8 py-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="text-[12.5px] font-medium text-[var(--wp-text-strong)]">
              GGUF 权重清单
            </span>
            <span className="ml-3 font-mono text-[11px] text-[var(--wp-text-faint)]">
              {modelsDir}
            </span>
          </div>

          <div className="flex items-center gap-1.5 text-[11.5px]">
            <span className="text-[var(--wp-text-muted)]">导入已有 GGUF:</span>
            {(['embedding', 'rerank', 'llm'] as const).map((role) => (
              <button
                key={role}
                onClick={async () => {
                  await window.waterproof.models.importCustomGguf(role)
                  await refresh()
                }}
                className="flex items-center gap-1 rounded border border-[var(--wp-border)] bg-[var(--wp-hover)] px-2 py-1 text-[var(--wp-text-secondary)] hover:border-[var(--wp-border-strong)] hover:text-[var(--wp-text-strong)]"
              >
                <FolderOpen className="h-3 w-3" />
                {role}
              </button>
            ))}
          </div>
        </div>

        <div className="divide-y divide-[var(--wp-border-soft)] border-t border-[var(--wp-border)]">
          {models.map((item) => (
            <div
              key={item.spec.id}
              className="flex items-center justify-between gap-4 py-3.5"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[13px] font-medium text-[var(--wp-text-strong)]">
                    {item.spec.name}
                  </span>
                  <span className="rounded bg-[var(--wp-hover)] px-1.5 py-0.5 text-[10.5px] text-[var(--wp-text-secondary)]">
                    {roleLabels[item.spec.role]}
                  </span>
                  <span className="font-mono text-[11px] text-[var(--wp-text-muted)] tabular-nums">
                    ~{item.spec.approxSizeMB} MB
                  </span>
                  {item.installed && (
                    <span className="flex items-center gap-1 text-[11px] text-[var(--wp-emerald-text)]">
                      <CheckCircle2 className="h-3 w-3" />
                      {item.loadedInEngine ? '运行中 (已加载)' : '已就绪'}
                    </span>
                  )}
                </div>
                <div className="mt-1 text-[12px] text-[var(--wp-text-muted)]">
                  {item.spec.description}
                </div>
                {item.error && (
                  <div className="mt-1 text-[11.5px] text-rose-500">
                    下载失败：{item.error}
                  </div>
                )}
                {item.downloading && (
                  <div className="mt-2 flex items-center gap-3">
                    <div className="h-1.5 w-56 overflow-hidden rounded-full bg-[var(--wp-hover)]">
                      <div
                        className="h-full bg-[var(--wp-accent)] transition-all"
                        style={{ width: `${item.progressPercent}%` }}
                      />
                    </div>
                    <span className="font-mono text-[11px] text-[var(--wp-text-muted)] tabular-nums">
                      {item.progressPercent}% · {item.speedMBps} MB/s
                    </span>
                  </div>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-2">
                {item.downloading ? (
                  <button
                    onClick={() => window.waterproof.models.cancelDownload(item.spec.id)}
                    className="flex items-center gap-1 rounded border border-[var(--wp-border-strong)] px-2.5 py-1 text-[11.5px] text-[var(--wp-text-secondary)] hover:text-[var(--wp-text-strong)]"
                  >
                    <X className="h-3 w-3" />
                    取消
                  </button>
                ) : item.installed ? (
                  <InlineConfirmButton
                    label="移除"
                    confirmLabel="确认移除"
                    title="删除模型释放磁盘空间"
                    variant="muted"
                    icon={<Trash2 className="h-3 w-3" />}
                    onConfirm={async () => {
                      await window.waterproof.models.deleteModel(item.spec.id)
                      await refresh()
                    }}
                  />
                ) : (
                  <button
                    onClick={() => window.waterproof.models.downloadModel(item.spec.id)}
                    className="flex items-center gap-1.5 rounded border border-[var(--wp-border-strong)] bg-[var(--wp-hover)] px-3 py-1 text-[11.5px] text-[var(--wp-text-strong)] transition hover:border-[var(--wp-accent)]"
                  >
                    <Download className="h-3 w-3 text-[var(--wp-accent)]" />
                    下载
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
