import readline from 'node:readline'
import { pathToFileURL } from 'node:url'
import type {
  Llama,
  LlamaEmbeddingContext,
  LlamaModel,
  LlamaRankingContext,
  Token
} from 'node-llama-cpp'

interface RpcRequest {
  id: string
  method: string
  params?: Record<string, unknown>
}

interface LoadedRole<TCtx> {
  modelPath: string
  model: LlamaModel
  ctx: TCtx
  lastUsedAt: number
}

let llamaModulePromise: Promise<typeof import('node-llama-cpp')> | null = null
async function importNodeLlama() {
  if (!llamaModulePromise) {
    const customEntry = process.env.WATERPROOF_LLAMA_PKG
    llamaModulePromise = customEntry
      ? (import(pathToFileURL(customEntry).href) as Promise<typeof import('node-llama-cpp')>)
      : import('node-llama-cpp')
  }
  return llamaModulePromise
}

let llamaInstance: Llama | null = null
let embedSlot: LoadedRole<LlamaEmbeddingContext> | null = null
let rerankSlot: LoadedRole<LlamaRankingContext> | null = null
let llmSlot: { modelPath: string; model: LlamaModel; lastUsedAt: number } | null = null
let opQueue: Promise<unknown> = Promise.resolve()

const LLM_IDLE_MS = 5 * 60 * 1000

function enqueueOp<T>(fn: () => Promise<T>): Promise<T> {
  const next = opQueue.then(fn, fn)
  opQueue = next.catch(() => {})
  return next
}

async function getLlamaInstance(): Promise<Llama> {
  if (!llamaInstance) {
    const { getLlama, LlamaLogLevel } = await importNodeLlama()
    llamaInstance = await getLlama({
      build: 'never',
      logLevel: LlamaLogLevel.error
    })
  }
  return llamaInstance
}

async function getStatusSnapshot() {
  const llama = await getLlamaInstance()
  const devices = await llama.getGpuDeviceNames()
  const vram = await llama.getVramState()
  return {
    backend: llama.gpu === false ? 'cpu' : llama.gpu,
    gpuDevices: devices,
    loadedModels: {
      embedding: embedSlot?.modelPath ?? null,
      rerank: rerankSlot?.modelPath ?? null,
      llm: llmSlot?.modelPath ?? null
    },
    vramTotalMB: Math.round(vram.total / (1024 * 1024)),
    vramUsedMB: Math.round(vram.used / (1024 * 1024))
  }
}

async function ensureEmbedding(modelPath: string): Promise<LoadedRole<LlamaEmbeddingContext>> {
  if (embedSlot && embedSlot.modelPath === modelPath && !embedSlot.ctx.disposed) {
    embedSlot.lastUsedAt = Date.now()
    return embedSlot
  }
  if (embedSlot) {
    await embedSlot.ctx.dispose().catch(() => {})
    await embedSlot.model.dispose().catch(() => {})
    embedSlot = null
  }
  const llama = await getLlamaInstance()
  const model = await llama.loadModel({ modelPath })
  const ctx = await model.createEmbeddingContext({ contextSize: { min: 512, max: 4096 } })
  embedSlot = { modelPath, model, ctx, lastUsedAt: Date.now() }
  return embedSlot
}

async function ensureRerank(modelPath: string): Promise<LoadedRole<LlamaRankingContext>> {
  if (rerankSlot && rerankSlot.modelPath === modelPath && !rerankSlot.ctx.disposed) {
    rerankSlot.lastUsedAt = Date.now()
    return rerankSlot
  }
  if (rerankSlot) {
    await rerankSlot.ctx.dispose().catch(() => {})
    await rerankSlot.model.dispose().catch(() => {})
    rerankSlot = null
  }
  const llama = await getLlamaInstance()
  const model = await llama.loadModel({ modelPath })
  const ctx = await model.createRankingContext({ contextSize: { min: 512, max: 4096 } })
  rerankSlot = { modelPath, model, ctx, lastUsedAt: Date.now() }
  return rerankSlot
}

async function ensureLlm(modelPath: string): Promise<LlamaModel> {
  if (llmSlot && llmSlot.modelPath === modelPath) {
    llmSlot.lastUsedAt = Date.now()
    return llmSlot.model
  }
  if (llmSlot) {
    await llmSlot.model.dispose().catch(() => {})
    llmSlot = null
  }
  const llama = await getLlamaInstance()
  const model = await llama.loadModel({ modelPath })
  llmSlot = { modelPath, model, lastUsedAt: Date.now() }
  return model
}

function l2Normalize(vec: number[]): number[] {
  let norm = 0
  for (let i = 0; i < vec.length; i++) {
    norm += vec[i] * vec[i]
  }
  if (norm <= 0) return vec
  const inv = 1 / Math.sqrt(norm)
  return vec.map((v) => v * inv)
}

/**
 * 安全生成任意长度文本的向量：
 * 当输入 token 数超过模型训练上下文（如 bge-small-zh 的 512 tokens）时，
 * 自动按滑动窗口切分并对各窗口向量做均值池化 + L2 归一化，彻底避免超限报错回退 JS。
 */
async function embedTextSafely(
  slot: LoadedRole<LlamaEmbeddingContext>,
  rawText: string
): Promise<number[]> {
  const { ctx, model } = slot
  const normalizedInput = rawText.trim() ? rawText : ' '
  const trainLimit = Math.min(4096, Math.max(128, model.trainContextSize || 512))
  const safeWindow = Math.max(48, trainLimit - 16)

  const tokens = model.tokenize(normalizedInput, false)
  if (tokens.length === 0) {
    const emb = await ctx.getEmbeddingFor(' ')
    return Array.from(emb.vector)
  }

  // 若直接满足 ctx.calculateInputLength 且在安全窗口内，单次编码即可
  const inputLen = ctx.calculateInputLength(tokens)
  if (inputLen < trainLimit && tokens.length <= safeWindow) {
    try {
      const emb = await ctx.getEmbeddingFor(tokens)
      return Array.from(emb.vector)
    } catch {
      // 落入下方安全分窗逻辑
    }
  }

  // 根据真实上下文上限收缩窗口（兼容 contextSize < trainContextSize 的显存受限场景）
  let windowSize = safeWindow
  while (windowSize > 48 && ctx.calculateInputLength(tokens.slice(0, windowSize)) >= trainLimit) {
    windowSize = Math.max(48, Math.floor(windowSize * 0.8))
  }

  const stride = Math.max(24, Math.floor(windowSize * 0.85))
  const slices: Token[][] = []
  for (let start = 0; start < tokens.length; start += stride) {
    const end = Math.min(tokens.length, start + windowSize)
    slices.push(tokens.slice(start, end))
    if (end >= tokens.length) break
  }

  let acc: number[] | null = null
  let validCount = 0

  for (const slice of slices) {
    try {
      const emb = await ctx.getEmbeddingFor(slice)
      const vec = Array.from(emb.vector)
      if (!acc) {
        acc = new Array(vec.length).fill(0)
      }
      for (let i = 0; i < vec.length; i++) {
        acc[i] += vec[i]
      }
      validCount++
    } catch {
      // 极端情况进一步折半重试前半段，确保单条永不炸整批
      if (slice.length > 32) {
        const half = await ctx.getEmbeddingFor(slice.slice(0, Math.floor(slice.length / 2))).catch(() => null)
        if (half) {
          const vec = Array.from(half.vector)
          if (!acc) acc = new Array(vec.length).fill(0)
          for (let i = 0; i < vec.length; i++) acc[i] += vec[i]
          validCount++
        }
      }
    }
  }

  if (!acc || validCount === 0) {
    throw new Error('Embedding context failed to evaluate all token windows')
  }
  const avg = acc.map((v) => v / validCount)
  return l2Normalize(avg)
}

async function rerankSafely(
  slot: LoadedRole<LlamaRankingContext>,
  query: string,
  documents: string[]
): Promise<number[]> {
  const { ctx } = slot
  const maxQueryTokens = Math.max(24, Math.floor(ctx.contextSize * 0.35))
  let queryTokens = ctx.model.tokenize(query.trim() || ' ', false)
  if (queryTokens.length > maxQueryTokens) {
    queryTokens = queryTokens.slice(0, maxQueryTokens)
  }
  const safeQuery: Token[] | string = queryTokens.length > 0 ? queryTokens : ' '
  const safeDocs = documents.map((d) => (d && d.trim() ? d : ' '))

  try {
    return await ctx.rankAll(safeQuery, safeDocs, { onOverflow: 'maxChunk' })
  } catch {
    // 若批量 rankAll 遇到异常文档，退回逐条安全精排避免整批失败回退 JS
    const scores: number[] = []
    for (const doc of safeDocs) {
      try {
        const s = await ctx.rank(safeQuery, doc, { onOverflow: 'maxChunk' })
        scores.push(Number.isFinite(s) ? s : 0)
      } catch {
        scores.push(0)
      }
    }
    return scores
  }
}

async function unloadRole(role: string) {
  if ((role === 'embedding' || role === 'all') && embedSlot) {
    await embedSlot.ctx.dispose().catch(() => {})
    await embedSlot.model.dispose().catch(() => {})
    embedSlot = null
  }
  if ((role === 'rerank' || role === 'all') && rerankSlot) {
    await rerankSlot.ctx.dispose().catch(() => {})
    await rerankSlot.model.dispose().catch(() => {})
    rerankSlot = null
  }
  if ((role === 'llm' || role === 'all') && llmSlot) {
    await llmSlot.model.dispose().catch(() => {})
    llmSlot = null
  }
}

// Embedding 与 Rerank 常驻内存以保障毫秒级检索响应；仅闲置生成式 LLM 自动卸载释放显存
setInterval(() => {
  if (llmSlot && Date.now() - llmSlot.lastUsedAt > LLM_IDLE_MS) {
    enqueueOp(() => unloadRole('llm')).catch(() => {})
  }
}, 60_000).unref()

async function handleRequest(req: RpcRequest): Promise<unknown> {
  const p = req.params ?? {}

  switch (req.method) {
    case 'init':
    case 'status': {
      return getStatusSnapshot()
    }

    case 'warmup': {
      const embPath = typeof p.embeddingModelPath === 'string' ? p.embeddingModelPath : ''
      const rerankPath = typeof p.rerankModelPath === 'string' ? p.rerankModelPath : ''
      const warnings: string[] = []
      if (embPath) {
        try {
          await ensureEmbedding(embPath)
        } catch (err) {
          warnings.push(`Embedding 预热失败: ${err instanceof Error ? err.message : String(err)}`)
        }
      }
      if (rerankPath) {
        try {
          await ensureRerank(rerankPath)
        } catch (err) {
          warnings.push(`Rerank 预热失败: ${err instanceof Error ? err.message : String(err)}`)
        }
      }
      const snap = await getStatusSnapshot()
      return { ...snap, warnings }
    }

    case 'embed': {
      const modelPath = String(p.modelPath || '')
      const texts = Array.isArray(p.texts) ? (p.texts as string[]) : []
      if (!modelPath || texts.length === 0) return { vectors: [] }
      const slot = await ensureEmbedding(modelPath)
      const vectors: number[][] = []
      for (const text of texts) {
        vectors.push(await embedTextSafely(slot, text))
      }
      return { vectors }
    }

    case 'rerank': {
      const modelPath = String(p.modelPath || '')
      const query = String(p.query || '')
      const documents = Array.isArray(p.documents) ? (p.documents as string[]) : []
      if (!modelPath || !query || documents.length === 0) return { scores: [] }
      const slot = await ensureRerank(modelPath)
      const scores = await rerankSafely(slot, query, documents)
      return { scores }
    }

    case 'disambiguate': {
      const modelPath = String(p.modelPath || '')
      const query = String(p.query || '')
      const candidates = Array.isArray(p.candidates) ? (p.candidates as string[]) : []
      if (!modelPath || !query) {
        return { selectedLabel: null, rewrittenQueries: [] }
      }
      const { LlamaChatSession } = await importNodeLlama()
      const llama = await getLlamaInstance()
      const model = await ensureLlm(modelPath)
      const ctx = await model.createContext({ contextSize: { min: 1024, max: 2048 } })
      try {
        const session = new LlamaChatSession({
          contextSequence: ctx.getSequence(),
          systemPrompt:
            '你是本地知识库检索引擎的查询消歧器。根据用户提问与候选实体，判断用户真实意图并生成2条精确检索子查询。必须输出合法 JSON。'
        })
        const grammar = await llama.createGrammarForJsonSchema({
          type: 'object',
          properties: {
            selectedLabel: { type: 'string' },
            rewrittenQueries: {
              type: 'array',
              items: { type: 'string' }
            }
          },
          required: ['selectedLabel', 'rewrittenQueries']
        })
        const prompt = `用户查询: "${query}"\n候选实体: ${candidates.join(', ') || '无'}\n请选出最匹配的实体名称（若无明显歧义可输出空字符串），并给出2条中英文检索改写词。`
        const raw = await session.prompt(prompt, {
          grammar,
          temperature: 0,
          maxTokens: 160
        })
        return grammar.parse(raw)
      } finally {
        await ctx.dispose().catch(() => {})
      }
    }

    case 'unload': {
      const role = String(p.role || 'all')
      await unloadRole(role)
      return getStatusSnapshot()
    }

    default:
      throw new Error(`Unknown llama-worker method: ${req.method}`)
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
rl.on('line', (line) => {
  const trimmed = line.trim()
  if (!trimmed) return
  let req: RpcRequest
  try {
    req = JSON.parse(trimmed) as RpcRequest
  } catch {
    return
  }

  enqueueOp(() => handleRequest(req))
    .then((result) => {
      process.stdout.write(JSON.stringify({ id: req.id, ok: true, result }) + '\n')
    })
    .catch((err) => {
      const error = err instanceof Error ? err.message : String(err)
      process.stdout.write(JSON.stringify({ id: req.id, ok: false, error }) + '\n')
    })
})

process.on('SIGTERM', async () => {
  await unloadRole('all')
  process.exit(0)
})
