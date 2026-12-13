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

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto bg-[var(--wp-canvas)]">
      {/* 顶部硬件画像与引擎控制条 */}
      <div className="border-b border-[var(--wp-border)] px-8 py-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <Cpu className="h-4 w-4 text-[var(--wp-accent)]" />
              <h1 className="text-[15px] font-semibold text-[var(--wp-text-strong)]">
                内置 llama.cpp 本地模型引擎
              </h1>
              <span className="flex items-center gap-1.5 rounded bg-[var(--wp-emerald-soft)] px-2 py-0.5 font-mono text-[11px] uppercase text-[var(--wp-emerald-text)]">
                <span className="h-1.5 w-1.5 rounded-full bg-[var(--wp-emerald)]" />
                {engine.backend === 'fallback'
                  ? '内置兜底模式'
                  : `${engine.backend} 加速就绪`}
              </span>
            </div>
            <p className="mt-1.5 text-[12px] text-[var(--wp-text-muted)]">
              {hardware.cpuModel} ({hardware.cpuCores} 线程) · {hardware.totalRamGB} GB 内存
              {hardware.gpus.length > 0 &&
                ` · ${hardware.gpus
                  .map(
                    (g) =>
                      `${g.name}${g.vramMB > 0 ? ` (${(g.vramMB / 1024).toFixed(1)} GB)` : ''}`
                  )
                  .join(' / ')}`}
            </p>
            <p className="mt-1 text-[12px] text-[var(--wp-accent-text)]">
              硬件自检建议：{hardware.reason}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* 下载镜像切换 */}
            <div className="flex rounded-md border border-[var(--wp-border)] bg-[var(--wp-sub)] p-0.5 text-[11.5px]">
              <button
                onClick={async () => {
                  await window.waterproof.models.setMirror('hf-mirror')
                  await refresh()
                }}
                className={`rounded px-2.5 py-1 transition ${
                  mirror === 'hf-mirror'
                    ? 'bg-[var(--wp-active)] font-medium text-[var(--wp-text-strong)]'
                    : 'text-[var(--wp-text-muted)] hover:text-[var(--wp-text-strong)]'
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
                    ? 'bg-[var(--wp-active)] font-medium text-[var(--wp-text-strong)]'
                    : 'text-[var(--wp-text-muted)] hover:text-[var(--wp-text-strong)]'
                }`}
              >
                HuggingFace
              </button>
            </div>

            <button
              onClick={handleReindex}
              disabled={reindexing}
              className="flex items-center gap-1.5 rounded-md bg-[var(--wp-accent)] px-3 py-1.5 text-[12px] font-medium text-[var(--wp-accent-ink)] transition hover:opacity-90 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${reindexing ? 'animate-spin' : ''}`} />
              {reindexing ? '重建向量中...' : '重建知识库向量'}
            </button>
          </div>
        </div>

        {reindexNotice && (
          <div className="mt-3 rounded-md border border-[var(--wp-emerald)]/30 bg-[var(--wp-emerald-soft)] px-3 py-1.5 text-[12px] text-[var(--wp-emerald-text)]">
            {reindexNotice}
          </div>
        )}
      </div>

      {/* 四档硬件自适应模型组合选择 */}
      <div className="border-b border-[var(--wp-border)] px-8 py-5">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2 text-[12.5px] font-medium text-[var(--wp-text-strong)]">
            <Zap className="h-3.5 w-3.5 text-[var(--wp-accent)]" />
            <span>硬件自适应模型组合</span>
            <button
              onClick={async () => {
                await window.waterproof.models.setTier('auto')
                await refresh()
              }}
              className={`ml-2 rounded px-2 py-0.5 text-[11px] transition ${
                selectedTier === 'auto'
                  ? 'bg-[var(--wp-accent-soft)] text-[var(--wp-accent-text)]'
                  : 'bg-[var(--wp-hover)] text-[var(--wp-text-muted)] hover:text-[var(--wp-text-strong)]'
              }`}
            >
              自动匹配 ({hardware.recommendedTier.toUpperCase()})
            </button>
          </div>

          <label className="flex cursor-pointer items-center gap-2 text-[12px] text-[var(--wp-text-secondary)]">
            <input
              type="checkbox"
              checked={state.enableLocalLlmDisambiguation}
              onChange={async (e) => {
                await window.waterproof.models.setLlmDisambiguation(e.target.checked)
                await refresh()
              }}
              className="accent-[var(--wp-accent)]"
            />
            启用本地 Qwen GGUF 意图消歧改写
          </label>
        </div>

        <div className="grid grid-cols-4 gap-3">
          {tiers.map((tier) => {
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
                className={`flex cursor-pointer flex-col justify-between rounded-lg border p-3.5 transition ${
                  isEffective
                    ? 'border-[var(--wp-accent)] bg-[var(--wp-accent-soft)]'
                    : 'border-[var(--wp-border)] bg-[var(--wp-sub)] hover:border-[var(--wp-border-strong)]'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[13px] font-semibold text-[var(--wp-text-strong)]">
                      {tier.name}
                    </span>
                    {isRecommended && (
                      <span className="rounded bg-[var(--wp-emerald-soft)] px-1.5 py-0.5 text-[10px] text-[var(--wp-emerald-text)]">
                        本机推荐
                      </span>
                    )}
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
                    className="mt-3 flex w-full items-center justify-center gap-1.5 rounded border border-[var(--wp-border-strong)] bg-[var(--wp-canvas)] py-1.5 text-[11.5px] text-[var(--wp-text-strong)] transition hover:border-[var(--wp-accent)]"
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
                  <button
                    onClick={async () => {
                      await window.waterproof.models.deleteModel(item.spec.id)
                      await refresh()
                    }}
                    title="删除模型释放磁盘空间"
                    className="flex items-center gap-1 rounded border border-[var(--wp-border)] px-2.5 py-1 text-[11.5px] text-[var(--wp-text-muted)] hover:border-rose-500/40 hover:text-rose-500"
                  >
                    <Trash2 className="h-3 w-3" />
                    移除
                  </button>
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
