import {
  ChunkRecord,
  ConstellationEdge,
  ConstellationGraph,
  ConstellationNode,
  DocumentRecord
} from './types'

export interface AmbiguousGroupEntry {
  canonical: string
  aliases: string[]
  contextClues: string[]
  description: string
}

export interface AmbiguousTermDefinition {
  triggers: string[]
  candidates: AmbiguousGroupEntry[]
}

/**
 * 预置高价值歧义概念消解词典，结合知识星图中的动态实体联合工作。
 */
export const AMBIGUOUS_DEFINITIONS: AmbiguousTermDefinition[] = [
  {
    triggers: ['token', '令牌', '凭证'],
    candidates: [
      {
        canonical: 'Refresh Token',
        aliases: ['refresh token', '刷新令牌', '单次旋转', 'token rotation', '令牌旋转'],
        contextClues: ['刷新', '过期', '401', '旋转', '吊销', '重放', 'refresh', 'rotation', 'oauth', 'single-flight'],
        description: 'OAuth2 长期刷新凭证，负责在 Access Token 过期后无感换发新令牌对'
      },
      {
        canonical: 'Access Token',
        aliases: ['access token', '访问令牌', 'bearer token', 'jwt'],
        contextClues: ['bearer', 'jwt', '签名', 'header', 'authorization', '15分钟', '短效'],
        description: '短效接口鉴权令牌，通常通过 Bearer Header 随每次 API 请求发送'
      },
      {
        canonical: 'API Token / 限流令牌',
        aliases: ['api token', 'api key', '令牌桶', 'token bucket', '限流令牌'],
        contextClues: ['限流', '网关', 'gateway', '429', 'bucket', 'ratelimit', '配额', '速率', '并发'],
        description: 'API 网关令牌桶限流算法中的配额令牌或第三方静态 API Key'
      },
      {
        canonical: 'CSRF Token',
        aliases: ['csrf token', 'xsrf', '跨站令牌'],
        contextClues: ['csrf', 'xsrf', 'cookie', 'samesite', '表单', '跨站'],
        description: '防跨站请求伪造的浏览器表单校验令牌'
      }
    ]
  },
  {
    triggers: ['mcp', '传输', '连接', 'transport'],
    candidates: [
      {
        canonical: 'Streamable HTTP',
        aliases: ['streamable http', 'sse', 'http mcp', '3344'],
        contextClues: ['http', 'sse', '端口', '3344', 'url', '127.0.0.1', '后台常驻'],
        description: 'Electron 主进程常驻监听的本地 HTTP / SSE MCP 端点'
      },
      {
        canonical: 'stdio 传输',
        aliases: ['stdio', '标准输入输出', '子进程通信'],
        contextClues: ['stdio', '命令行', 'stdin', 'stdout', 'claude desktop', '子进程'],
        description: '通过标准输入输出流与外部 AI 客户端进行进程级通信的 MCP 模式'
      }
    ]
  },
  {
    triggers: ['rag', '检索', '排序', 'rank', '召回'],
    candidates: [
      {
        canonical: 'Cross-Encoder 重排序',
        aliases: ['rerank', 'reranker', 'cross-encoder', '重排序', '精排'],
        contextClues: ['重排', '精排', 'rerank', '排序', 'bge-reranker', '误召回', '降权', '跃升'],
        description: '在初筛候选集上对 Query-Chunk 做联合交互打分的精排阶段'
      },
      {
        canonical: 'RRF 融合',
        aliases: ['rrf', 'reciprocal rank fusion', '倒数融合'],
        contextClues: ['融合', '多路', 'rrf', 'k=60', '倒数'],
        description: '将 BM25、向量、星图多路召回排名进行无量纲融合的算法'
      },
      {
        canonical: 'BM25',
        aliases: ['bm25', '词法检索', '倒排索引'],
        contextClues: ['词法', '关键词', '精确', '错误码', 'bm25', 'tf-idf'],
        description: '基于词频与逆文档频率的精确词法召回通道'
      }
    ]
  },
  {
    triggers: ['缓存', 'cache', '存储'],
    candidates: [
      {
        canonical: 'Redis 会话缓存',
        aliases: ['redis', '会话缓存', 'ttl', '黑名单缓存'],
        contextClues: ['redis', '会话', 'ttl', '黑名单', '吊销', '家族', 'session'],
        description: '用于保存 Refresh Token 家族状态与吊销黑名单的高速缓存'
      },
      {
        canonical: 'Electron IPC',
        aliases: ['electron', 'ipc', '本地存储', 'contextbridge'],
        contextClues: ['electron', '本地', '隐私', '桌面', 'ipc', '托盘', '沙箱'],
        description: 'Electron 主进程本地持久化索引与渲染进程隔离通信层'
      }
    ]
  }
]

const CANONICAL_ALIAS_LOOKUP = new Map<string, AmbiguousGroupEntry>()
for (const def of AMBIGUOUS_DEFINITIONS) {
  for (const cand of def.candidates) {
    CANONICAL_ALIAS_LOOKUP.set(cand.canonical.toLowerCase(), cand)
  }
}

export function slugEntityId(label: string): string {
  return `ent:${label.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, '-').replace(/^-|-$/g, '')}`
}

/**
 * 从文档与切片集合构建知识星图（包含文档节点、实体节点、引用边与共现边）。
 */
export function buildConstellationGraph(
  docs: DocumentRecord[],
  chunks: ChunkRecord[]
): ConstellationGraph {
  const nodesMap = new Map<string, ConstellationNode>()
  const edgesMap = new Map<string, ConstellationEdge>()

  const addEdge = (
    source: string,
    target: string,
    relation: ConstellationEdge['relation'],
    delta = 1
  ) => {
    if (source === target) return
    const [a, b] = source < target ? [source, target] : [target, source]
    const key = `${a}__${b}__${relation}`
    const existing = edgesMap.get(key)
    if (existing) {
      existing.weight += delta
    } else {
      edgesMap.set(key, {
        id: key,
        source: a,
        target: b,
        relation,
        weight: delta
      })
    }
  }

  // 1. 注册文档节点
  for (const doc of docs) {
    const docNodeId = `doc:${doc.id}`
    nodesMap.set(docNodeId, {
      id: docNodeId,
      label: doc.title,
      kind: 'document',
      cluster: doc.collectionId,
      aliases: [doc.path],
      docIds: [doc.id],
      weight: 1.5,
      description: `文档 · ${doc.path}`
    })

    for (const entityLabel of doc.entities) {
      const entId = slugEntityId(entityLabel)
      const aliasInfo = CANONICAL_ALIAS_LOOKUP.get(entityLabel.toLowerCase())
      const existing = nodesMap.get(entId)
      if (existing) {
        existing.weight += 1
        if (!existing.docIds.includes(doc.id)) existing.docIds.push(doc.id)
      } else {
        nodesMap.set(entId, {
          id: entId,
          label: entityLabel,
          kind: 'entity',
          cluster: doc.collectionId,
          aliases: aliasInfo?.aliases ?? [],
          docIds: [doc.id],
          weight: 1.2,
          description: aliasInfo?.description
        })
      }
      addEdge(docNodeId, entId, 'mentions', 1.2)
    }
  }

  // 2. 基于切片内的实体共现构建实体-实体关联边
  for (const chunk of chunks) {
    const docNodeId = `doc:${chunk.docId}`
    for (const entityLabel of chunk.entities) {
      const entId = slugEntityId(entityLabel)
      if (!nodesMap.has(entId)) {
        const aliasInfo = CANONICAL_ALIAS_LOOKUP.get(entityLabel.toLowerCase())
        nodesMap.set(entId, {
          id: entId,
          label: entityLabel,
          kind: 'entity',
          cluster: chunk.collectionId,
          aliases: aliasInfo?.aliases ?? [],
          docIds: [chunk.docId],
          weight: 1,
          description: aliasInfo?.description
        })
      } else {
        const node = nodesMap.get(entId)!
        node.weight += 0.4
        if (!node.docIds.includes(chunk.docId)) node.docIds.push(chunk.docId)
      }
      addEdge(docNodeId, entId, 'mentions', 0.6)
    }

    for (let i = 0; i < chunk.entities.length; i++) {
      for (let j = i + 1; j < chunk.entities.length; j++) {
        addEdge(
          slugEntityId(chunk.entities[i]),
          slugEntityId(chunk.entities[j]),
          'related',
          1
        )
      }
    }
  }

  return {
    nodes: Array.from(nodesMap.values()),
    edges: Array.from(edgesMap.values())
  }
}

/**
 * 在星图中获取指定节点 1~2 跳的邻接实体/文档权重映射。
 */
export function expandConstellationNeighborhood(
  graph: ConstellationGraph,
  seedNodeIds: string[],
  maxHops = 2
): Map<string, number> {
  const adjacency = new Map<string, Array<{ neighbor: string; weight: number }>>()
  for (const e of graph.edges) {
    const listA = adjacency.get(e.source) ?? []
    listA.push({ neighbor: e.target, weight: e.weight })
    adjacency.set(e.source, listA)

    const listB = adjacency.get(e.target) ?? []
    listB.push({ neighbor: e.source, weight: e.weight })
    adjacency.set(e.target, listB)
  }

  const scores = new Map<string, number>()
  let frontier = new Map<string, number>()
  for (const id of seedNodeIds) {
    scores.set(id, 1.0)
    frontier.set(id, 1.0)
  }

  for (let hop = 1; hop <= maxHops; hop++) {
    const nextFrontier = new Map<string, number>()
    const decay = hop === 1 ? 0.65 : 0.35

    for (const [nodeId, curScore] of frontier.entries()) {
      const neighbors = adjacency.get(nodeId) ?? []
      for (const { neighbor, weight } of neighbors) {
        const propagated = curScore * decay * Math.min(1.5, 0.7 + weight * 0.2)
        if (propagated > (scores.get(neighbor) ?? 0)) {
          scores.set(neighbor, propagated)
          nextFrontier.set(neighbor, propagated)
        }
      }
    }
    frontier = nextFrontier
    if (frontier.size === 0) break
  }

  return scores
}
