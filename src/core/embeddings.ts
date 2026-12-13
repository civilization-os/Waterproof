import { tokenize } from './tokenizer'

const DEFAULT_DIM = 192

/**
 * 语义概念锚点组：将中英文近义词/跨语言表达映射到同一组语义潜空间维度，
 * 让纯离线零依赖向量在跨语言（如 "刷新令牌" <-> "refresh token"）时也具备真实余弦相似度。
 */
const SEMANTIC_CLUSTERS: string[][] = [
  ['token', 'oauth', 'oauth2', 'refresh', 'access', 'jwt', 'bearer', '令牌', '刷新', '鉴权', '认证', '授权', '旋转', 'rotation'],
  ['api', 'key', 'apikey', 'rate', 'limit', 'ratelimit', 'bucket', 'quota', 'gateway', '限流', '网关', '配额', '密钥', '令牌桶'],
  ['csrf', 'xsrf', 'cookie', 'session', 'samesite', '会话', '跨站', '防伪'],
  ['mcp', 'modelcontextprotocol', 'stdio', 'sse', 'http', 'jsonrpc', 'tool', 'resource', '协议', '工具', '客户端', '调用'],
  ['rag', 'retrieval', 'vector', 'embedding', 'bm25', 'rrf', 'rerank', 'reranker', 'chunk', '检索', '召回', '重排', '切片', '向量', '语义'],
  ['graph', 'constellation', 'entity', 'node', 'edge', 'disambiguation', '星图', '图谱', '实体', '消歧', '歧义', '别名', '关联'],
  ['electron', 'ipc', 'main', 'renderer', 'preload', 'tray', 'sqlite', 'storage', '桌面', '进程', '托盘', '本地', '存储', '隐私'],
  ['cache', 'redis', 'ttl', 'eviction', 'lru', '缓存', '过期', '淘汰', '命中'],
  ['error', '401', '403', '429', 'retry', 'revoke', 'revocation', '吊销', '重试', '重放', '并发', 'singleflight']
]

const TERM_TO_CLUSTER = new Map<string, number[]>()
SEMANTIC_CLUSTERS.forEach((group, idx) => {
  for (const term of group) {
    const list = TERM_TO_CLUSTER.get(term) ?? []
    list.push(idx)
    TERM_TO_CLUSTER.set(term, list)
  }
})

function fnv1aHash(str: string, seed = 2166136261): number {
  let h = seed >>> 0
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

/**
 * 生成归一化本地语义向量（前 64 维承载跨语言语义概念簇，后 128 维承载随机投影词元哈希）。
 */
export function embedLocalText(text: string, dim = DEFAULT_DIM): number[] {
  const vec = new Float64Array(dim)
  const tokens = tokenize(text)
  if (tokens.length === 0) return Array.from(vec)

  const clusterDim = Math.min(64, dim)
  const hashDim = dim - clusterDim

  for (const tok of tokens) {
    // 1. 概念簇映射
    const clusters = TERM_TO_CLUSTER.get(tok)
    if (clusters) {
      for (const cIdx of clusters) {
        const slot = cIdx % clusterDim
        vec[slot] += 1.6
      }
    }

    // 2. 双哈希符号投影（降低哈希冲突）
    if (hashDim > 0) {
      const h1 = fnv1aHash(tok, 2166136261)
      const h2 = fnv1aHash(tok, 0x9e3779b9)
      const idx1 = clusterDim + (h1 % hashDim)
      const idx2 = clusterDim + (h2 % hashDim)
      const sign1 = (h1 & 1) === 0 ? 1 : -1
      const sign2 = (h2 & 1) === 0 ? 1 : -1
      vec[idx1] += sign1 * 1.0
      vec[idx2] += sign2 * 0.65
    }
  }

  // L2 归一化
  let norm = 0
  for (let i = 0; i < dim; i++) norm += vec[i] * vec[i]
  norm = Math.sqrt(norm)
  if (norm > 0) {
    for (let i = 0; i < dim; i++) vec[i] /= norm
  }
  return Array.from(vec)
}

/**
 * 计算两个向量之间的余弦相似度。
 */
export function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length)
  if (len === 0) return 0
  let dot = 0
  let na = 0
  let nb = 0
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i]
    na += a[i] * a[i]
    nb += b[i] * b[i]
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb)
  return denom === 0 ? 0 : dot / denom
}

/**
 * 可选调用外部兼容 OpenAI / Ollama 的 Embedding API，失败时自动回退至本地向量。
 */
export async function embedTextWithOptionalRemote(
  text: string,
  endpoint?: string,
  model?: string
): Promise<number[]> {
  if (!endpoint || !model) {
    return embedLocalText(text)
  }
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: text, model }),
      signal: AbortSignal.timeout(4000)
    })
    if (!res.ok) return embedLocalText(text)
    const json = (await res.json()) as {
      data?: Array<{ embedding?: number[] }>
      embedding?: number[]
    }
    const remoteVec = json.data?.[0]?.embedding ?? json.embedding
    if (Array.isArray(remoteVec) && remoteVec.length > 0) {
      return remoteVec
    }
  } catch {
    // 远程模型不可达时无感回退到本地确定性向量
  }
  return embedLocalText(text)
}
