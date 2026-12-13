import readline from 'node:readline'
import { pathToFileURL } from 'node:url'
import type {
  Llama,
  LlamaEmbeddingContext,
  LlamaModel,
  LlamaRankingContext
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

const LLM_IDLE_MS = 5 * 60 * 1000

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

async function ensureEmbedding(modelPath: string): Promise<LlamaEmbeddingContext> {
  if (embedSlot && embedSlot.modelPath === modelPath) {
    embedSlot.lastUsedAt = Date.now()
    return embedSlot.ctx
  }
  if (embedSlot) {
    await embedSlot.ctx.dispose().catch(() => {})
    await embedSlot.model.dispose().catch(() => {})
    embedSlot = null
  }
  const llama = await getLlamaInstance()
  const model = await llama.loadModel({ modelPath })
  const ctx = await model.createEmbeddingContext({ contextSize: { min: 512, max: 2048 } })
  embedSlot = { modelPath, model, ctx, lastUsedAt: Date.now() }
  return ctx
}

async function ensureRerank(modelPath: string): Promise<LlamaRankingContext> {
  if (rerankSlot && rerankSlot.modelPath === modelPath) {
    rerankSlot.lastUsedAt = Date.now()
    return rerankSlot.ctx
  }
  if (rerankSlot) {
    await rerankSlot.ctx.dispose().catch(() => {})
    await rerankSlot.model.dispose().catch(() => {})
    rerankSlot = null
  }
  const llama = await getLlamaInstance()
  const model = await llama.loadModel({ modelPath })
  const ctx = await model.createRankingContext({ contextSize: { min: 512, max: 2048 } })
  rerankSlot = { modelPath, model, ctx, lastUsedAt: Date.now() }
  return ctx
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

// 定期释放长时间闲置的生成式 LLM 显存
setInterval(() => {
  if (llmSlot && Date.now() - llmSlot.lastUsedAt > LLM_IDLE_MS) {
    unloadRole('llm').catch(() => {})
  }
}, 60_000).unref()

async function handleRequest(req: RpcRequest): Promise<unknown> {
  const p = req.params ?? {}

  switch (req.method) {
    case 'init':
    case 'status': {
      return getStatusSnapshot()
    }

    case 'embed': {
      const modelPath = String(p.modelPath || '')
      const texts = Array.isArray(p.texts) ? (p.texts as string[]) : []
      if (!modelPath || texts.length === 0) return { vectors: [] }
      const ctx = await ensureEmbedding(modelPath)
      const vectors: number[][] = []
      for (const text of texts) {
        const emb = await ctx.getEmbeddingFor(text)
        vectors.push(Array.from(emb.vector))
      }
      return { vectors }
    }

    case 'rerank': {
      const modelPath = String(p.modelPath || '')
      const query = String(p.query || '')
      const documents = Array.isArray(p.documents) ? (p.documents as string[]) : []
      if (!modelPath || !query || documents.length === 0) return { scores: [] }
      const ctx = await ensureRerank(modelPath)
      const scores = await ctx.rankAll(query, documents, { onOverflow: 'maxChunk' })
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
rl.on('line', async (line) => {
  const trimmed = line.trim()
  if (!trimmed) return
  let req: RpcRequest
  try {
    req = JSON.parse(trimmed) as RpcRequest
  } catch {
    return
  }

  try {
    const result = await handleRequest(req)
    process.stdout.write(JSON.stringify({ id: req.id, ok: true, result }) + '\n')
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err)
    process.stdout.write(JSON.stringify({ id: req.id, ok: false, error }) + '\n')
  }
})

process.on('SIGTERM', async () => {
  await unloadRole('all')
  process.exit(0)
})
