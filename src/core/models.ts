import { ModelMirror, ModelSpec, ModelTierPreset, ResolvedModelTierId } from './types'

/**
 * 已核验的开源 GGUF 模型目录（支持 hf-mirror.com 国内镜像与 HuggingFace 官方源）。
 */
export const MODEL_CATALOG: ModelSpec[] = [
  {
    id: 'bge-small-zh-q8',
    name: 'BGE-Small-ZH v1.5 (Q8_0)',
    role: 'embedding',
    repo: 'CompendiumLabs/bge-small-zh-v1.5-gguf',
    filename: 'bge-small-zh-v1.5-q8_0.gguf',
    quantization: 'Q8_0',
    approxSizeMB: 35,
    description: '超轻量中文/英文语义向量模型，纯 CPU 秒级索引，适合低功耗笔记本'
  },
  {
    id: 'bge-m3-q4',
    name: 'BGE-M3 Embedding (Q4_K_M)',
    role: 'embedding',
    repo: 'gpustack/bge-m3-GGUF',
    filename: 'bge-m3-Q4_K_M.gguf',
    quantization: 'Q4_K_M',
    approxSizeMB: 438,
    description: '多语言长上下文（8192 tokens）旗舰向量模型，均衡显存与精度'
  },
  {
    id: 'bge-m3-q8',
    name: 'BGE-M3 Embedding (Q8_0)',
    role: 'embedding',
    repo: 'gpustack/bge-m3-GGUF',
    filename: 'bge-m3-Q8_0.gguf',
    quantization: 'Q8_0',
    approxSizeMB: 635,
    description: '近乎无损精度的 8-bit BGE-M3 向量模型，适合独显/大内存工作站'
  },
  {
    id: 'bge-reranker-v2-m3-q4',
    name: 'BGE-Reranker-v2-M3 (Q4_K_M)',
    role: 'rerank',
    repo: 'gpustack/bge-reranker-v2-m3-GGUF',
    filename: 'bge-reranker-v2-m3-Q4_K_M.gguf',
    quantization: 'Q4_K_M',
    approxSizeMB: 390,
    description: '真实 Cross-Encoder 重排序模型，显著压低表面词重合的误召回切片'
  },
  {
    id: 'bge-reranker-v2-m3-q8',
    name: 'BGE-Reranker-v2-M3 (Q8_0)',
    role: 'rerank',
    repo: 'gpustack/bge-reranker-v2-m3-GGUF',
    filename: 'bge-reranker-v2-m3-Q8_0.gguf',
    quantization: 'Q8_0',
    approxSizeMB: 635,
    description: '高精度 Cross-Encoder 精排模型，提供最稳定的 Rerank 排序质量'
  },
  {
    id: 'qwen2.5-1.5b-q4',
    name: 'Qwen2.5-1.5B-Instruct (Q4_K_M)',
    role: 'llm',
    repo: 'Qwen/Qwen2.5-1.5B-Instruct-GGUF',
    filename: 'qwen2.5-1.5b-instruct-q4_k_m.gguf',
    quantization: 'Q4_K_M',
    approxSizeMB: 1117,
    description: '轻量本地指令模型，负责查询意图消歧改写与 JSON 结构化实体对齐'
  },
  {
    id: 'qwen2.5-3b-q4',
    name: 'Qwen2.5-3B-Instruct (Q4_K_M)',
    role: 'llm',
    repo: 'Qwen/Qwen2.5-3B-Instruct-GGUF',
    filename: 'qwen2.5-3b-instruct-q4_k_m.gguf',
    quantization: 'Q4_K_M',
    approxSizeMB: 2100,
    description: '高配本地模型，提供更强的复杂中文歧义消解与多查询改写能力'
  }
]

export const MODEL_TIERS: ModelTierPreset[] = [
  {
    id: 'fallback',
    name: 'Zero-Cost 兜底档',
    badge: '0 MB · 秒开',
    summary: '无需下载任何模型权重，内置跨语言概念向量 + 多特征规则精排',
    minRamGB: 0,
    minVramMB: 0,
    embeddingModelId: null,
    rerankModelId: null,
    llmModelId: null
  },
  {
    id: 'eco',
    name: 'Eco 轻享档',
    badge: '~35 MB · CPU 友好',
    summary: 'bge-small-zh 真实语义向量 + 零延迟多特征精排，适合纯核显/低内存设备',
    minRamGB: 8,
    minVramMB: 0,
    embeddingModelId: 'bge-small-zh-q8',
    rerankModelId: null,
    llmModelId: null
  },
  {
    id: 'balanced',
    name: 'Balanced 均衡档',
    badge: '~1.9 GB · 推荐主流配置',
    summary: 'BGE-M3 (Q4) + BGE-Reranker-v2-M3 (Q4) + Qwen2.5-1.5B 消歧改写',
    minRamGB: 16,
    minVramMB: 4000,
    embeddingModelId: 'bge-m3-q4',
    rerankModelId: 'bge-reranker-v2-m3-q4',
    llmModelId: 'qwen2.5-1.5b-q4'
  },
  {
    id: 'pro',
    name: 'Pro 高配档',
    badge: '~3.3 GB · 独显满血',
    summary: 'BGE-M3 (Q8) + BGE-Reranker-v2-M3 (Q8) + Qwen2.5-3B 高精度本地全栈',
    minRamGB: 24,
    minVramMB: 7000,
    embeddingModelId: 'bge-m3-q8',
    rerankModelId: 'bge-reranker-v2-m3-q8',
    llmModelId: 'qwen2.5-3b-q4'
  }
]

export function getModelSpecById(modelId: string | null | undefined): ModelSpec | undefined {
  if (!modelId) return undefined
  return MODEL_CATALOG.find((m) => m.id === modelId)
}

export function getTierPreset(tierId: ResolvedModelTierId): ModelTierPreset {
  return MODEL_TIERS.find((t) => t.id === tierId) ?? MODEL_TIERS[0]
}

export function resolveModelDownloadUrl(spec: ModelSpec, mirror: ModelMirror): string {
  const host = mirror === 'hf-mirror' ? 'https://hf-mirror.com' : 'https://huggingface.co'
  return `${host}/${spec.repo}/resolve/main/${spec.filename}?download=true`
}
