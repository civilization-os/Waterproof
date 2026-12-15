import { Collection, McpServerConfig, RagProfile } from './types'

export const DEFAULT_RAG_PROFILE: RagProfile = {
  targetTokens: 260,
  overlapLines: 2,
  bm25Weight: 1.0,
  vectorWeight: 1.0,
  graphWeight: 0.7,
  rrfK: 60,
  rerankWeight: 0.88,
  enableDisambiguation: true,
  enableGraphExpansion: true,
  enableRerank: true,
  updatedAt: '2026-12-01T08:00:00.000Z',
  note: '默认均衡检索配置'
}

export const DEFAULT_COLLECTIONS: Collection[] = [
  {
    id: 'col-auth',
    name: '核心鉴权与安全',
    description: 'OAuth2 流程、Token 旋转、网关限流与会话风控规范',
    color: '#7C8CFF',
    mcpExposed: true,
    createdAt: '2026-12-01T08:00:00.000Z'
  },
  {
    id: 'col-rag',
    name: 'RAG 与知识图谱',
    description: '结构化切片、BM25+向量+星图混合召回、意图消歧与 Rerank 设计',
    color: '#34D399',
    mcpExposed: true,
    createdAt: '2026-12-02T08:00:00.000Z'
  },
  {
    id: 'col-mcp',
    name: 'MCP 与桌面架构',
    description: 'Model Context Protocol 双传输规范、Electron IPC 安全隔离与本地存储',
    color: '#38BDF8',
    mcpExposed: true,
    createdAt: '2026-12-03T08:00:00.000Z'
  },
  {
    id: 'col-private',
    name: '个人草稿箱 (Private)',
    description: '默认不向外部 MCP 客户端暴露的本地私人笔记',
    color: '#94A3B8',
    mcpExposed: false,
    createdAt: '2026-12-04T08:00:00.000Z'
  }
]

export const DEFAULT_MCP_CONFIG: McpServerConfig = {
  enabled: true,
  port: 3344,
  host: '127.0.0.1',
  theme: 'dark',
  modelTier: 'auto',
  modelMirror: 'hf-mirror',
  proxyMode: 'system',
  enableLocalLlmDisambiguation: true,
  tools: [
    {
      name: 'search_knowledge',
      title: '高级知识检索',
      description: '执行包含意图消歧、三路混合召回与 Cross-Encoder 重排序的知识库检索',
      permission: 'read',
      enabled: true
    },
    {
      name: 'read_document_chunk',
      title: '读取切片上下文',
      description: '根据切片 ID 或文档路径读取完整原文及前后相邻切片上下文',
      permission: 'read',
      enabled: true
    },
    {
      name: 'list_collections',
      title: '列出知识集与文档',
      description: '查看当前允许 MCP 访问的知识集目录树与文档元数据',
      permission: 'read',
      enabled: true
    },
    {
      name: 'explore_constellation',
      title: '探索知识星图邻域',
      description: '查询指定实体节点在知识星图中的一跳关联概念、歧义别名与强相关文档',
      permission: 'read',
      enabled: true
    },
    {
      name: 'upsert_memory_note',
      title: '写入知识笔记',
      description: '允许外部 AI 客户端向指定知识集写入或更新 Markdown 笔记（写入权限默认关闭）',
      permission: 'write',
      enabled: false
    },
    {
      name: 'batch_import_documents',
      title: '批量导入文档入库',
      description: '支持 AI 批量导入多篇文档或本地目录，自动切片并使用当前模型档位实时生成向量',
      permission: 'write',
      enabled: true
    },
    {
      name: 'manage_collection',
      title: '管理知识集',
      description: '允许 AI 创建或调整对 MCP 开放的知识集元信息',
      permission: 'write',
      enabled: true
    },
    {
      name: 'delete_document',
      title: '删除文档',
      description: '删除指定文档及其切片索引（高危写操作，默认关闭）',
      permission: 'write',
      enabled: false
    },
    {
      name: 'diagnose_kb_health',
      title: '诊断知识库与切片质量',
      description: '检查切片长度分布、向量维度对齐状态、实体覆盖度与知识库健康度',
      permission: 'read',
      enabled: true
    },
    {
      name: 'evaluate_rag_recall',
      title: '测评 RAG 召回质量',
      description: '批量运行测试问题集并输出 Recall@K、MRR、NDCG@K、耗时与逐条失败诊断',
      permission: 'read',
      enabled: true
    },
    {
      name: 'get_rag_profile',
      title: '读取 RAG 检索调优参数',
      description: '查看当前生效的切片大小、三路召回权重、RRF k 值与重排融合配置',
      permission: 'read',
      enabled: true
    },
    {
      name: 'optimize_rag_profile',
      title: '按测评质量优化 RAG 参数',
      description: '基于测评用例自动网格寻优或直接更新融合权重与切片策略并验证指标提升',
      permission: 'write',
      enabled: true
    },
    {
      name: 'reindex_knowledge_base',
      title: '重建知识库向量索引',
      description: '使用当前活跃的本地模型（如 bge-small-zh / bge-m3）全量重建所有切片向量（可选重切分）',
      permission: 'write',
      enabled: true
    }
  ]
}

export interface SeedDocumentInput {
  id: string
  collectionId: string
  title: string
  path: string
  content: string
}

export const SEED_DOCUMENTS: SeedDocumentInput[] = [
  {
    id: 'doc-auth-spec',
    collectionId: 'col-auth',
    title: 'auth-spec.md',
    path: 'core-auth/auth-spec.md',
    content: `# 统一身份认证与令牌生命周期规范

本文档定义客户端与服务端之间基于 [[OAuth2]] 与 [[JWT]] 的统一身份鉴权体系，重点规范 [[Access Token]] 与 [[Refresh Token]] 的无感续期协议。

## 401 无感刷新与 Refresh Token 旋转机制

当客户端携带过期的 [[Access Token]] 调用业务接口收到 \`401 Unauthorized\` 时，拦截器必须立即启用 **Single-Flight 并发请求队列锁**：挂起同一时刻所有并发请求，仅通过单次刷新调用触发 **单次有效 Refresh Token 旋转 (Rotation)**，换取全新的一对凭证：

\`\`\`ts
interface TokenPair {
  accessToken: string;   // 有效期 15 分钟
  refreshToken: string;  // 有效期 7 天，单次消费即作废
  expiresIn: number;
}

async function rotateToken(oldRefresh: string): Promise<TokenPair> {
  const res = await authClient.post('/auth/refresh', { refreshToken: oldRefresh });
  if (res.revokedFamily) {
    throw new Error('Token Family Revocation triggered!');
  }
  return res.data;
}
\`\`\`

- **Single-Flight 并发锁**：避免多个并发 API 请求同时过期导致重复刷新，后者会误触发令牌重放风控。
- **单次旋转消费**：每次刷新签发新的 [[Refresh Token]] 后，旧凭证立即失效。

\`\`\`mermaid
sequenceDiagram
  participant C as Client Interceptor
  participant G as API Gateway
  participant A as Auth Service
  C->>G: GET /api/profile (Expired Access Token)
  G-->>C: 401 Unauthorized
  Note over C: 启用 Single-Flight 队列锁，挂起并发请求
  C->>A: POST /auth/refresh (oldRefreshToken)
  A-->>C: New TokenPair (Rotation)
  C->>G: 重放挂起的请求 (New Access Token)
\`\`\`

## 权限声明与 Bearer 校验

业务接口通过标准 \`Authorization: Bearer <jwt>\` 校验访问权限，网关仅验签 JWT 签名与过期时间，不承担刷新职责。`
  },
  {
    id: 'doc-oauth2-flow',
    collectionId: 'col-auth',
    title: 'oauth2-flow.md',
    path: 'core-auth/oauth2-flow.md',
    content: `# OAuth2 授权码与令牌家族吊销策略

为防止本地存储或网络传输过程中 [[Refresh Token]] 泄露导致长期越权，系统基于 [[Redis 会话缓存]] 维护整个令牌家族（Token Family）状态。

## 令牌家族吊销 (Token Family Revocation)

如果同一个已消费的旧 [[Refresh Token]] 被二次提交，风控服务判定为疑似令牌重放攻击：
1. 立即吊销该家族下所有活跃的 [[Refresh Token]] 与关联会话 TTL。
2. 客户端收到吊销错误码后，清空本地凭证并强制引导用户重新登录。
3. 所有异常刷新事件写入审计日志。

## 与前端 CSRF 防护的边界

桌面端 Electron 客户端走自定义私有协议与 Header 鉴权，不使用 Cookie 自动携带登录态，因此无需额外配置 [[CSRF Token]]。`
  },
  {
    id: 'doc-api-gateway',
    collectionId: 'col-auth',
    title: 'api-gateway.md',
    path: 'core-auth/api-gateway.md',
    content: `# API 网关限流与令牌桶 (Token Bucket) 设计

> 注意：本文所述的“令牌 (Token)”指代网关并发配额用的 **令牌桶限流令牌** 及第三方对接的静态 **API Token / API Key**，与用户身份认证的 Refresh Token 无关。

## 令牌桶算法与 429 退避

网关在 Redis 层为每个租户的 [[API Token / 限流令牌]] 维护一个令牌桶（Token Bucket）：
- 桶容量（Burst）：120 tokens
- 恒定填充速率：20 tokens / sec
- 当桶内令牌耗尽时，网关直接返回 \`429 Too Many Requests\`，并在响应头返回 \`X-RateLimit-Remaining: 0\` 与 \`Retry-After\`。

## 第三方 API Key 管理

外部 Webhook 调用统一使用 \`X-API-Key\` 请求头，由网关按静态配额表完成校验与限流计数，不走 OAuth2 刷新流程。`
  },
  {
    id: 'doc-hybrid-rag',
    collectionId: 'col-rag',
    title: 'hybrid-rag-architecture.md',
    path: 'rag-engine/hybrid-rag-architecture.md',
    content: `# Hybrid RAG 多阶段混合检索与重排序架构

Waterproof 不采用“单一向量相似度 Top-K”的简陋检索，而是通过四阶段流水线解决多义词冲突与跨文档召回断层。

> [!IMPORTANT]
> 当用户的自然语言查询包含多义词（如 \`token\`、\`cache\`、\`mcp\`）时，系统会先结合 [[知识星图]] 消歧并锁定主选实体，再执行三路召回与 Cross-Encoder 精排。

## 检索流水线全景图

\`\`\`mermaid
flowchart LR
  Q["用户查询 Query"] --> D["意图消歧 & 查询改写"]
  D --> B["BM25 词法路"]
  D --> V["BGE-M3 语义向量路"]
  D --> G["知识星图 1~2 跳扩散"]
  B --> RRF["RRF 倒数排序融合"]
  V --> RRF
  G --> RRF
  RRF --> RE["BGE-Reranker 精排"]
  RE --> CTX["Token 预算上下文组装"]
\`\`\`

## 阶段一：意图消歧与查询改写

例如“token 刷新怎么处理？”中的 \`token\` 可能指 [[Refresh Token]]、[[API Token / 限流令牌]] 或 [[CSRF Token]]。系统结合星图实体别名自动锁定主选实体并生成扩展子查询。

## 阶段二：三路召回与 RRF 数学模型

1. **[[BM25]] 词法路**：保障错误码（如 \`401\`、\`429\`）与函数名精确命中。
2. **语义向量路**：利用 [[BGE-M3]] 计算余弦相似度 $\\cos(\\mathbf{q}, \\mathbf{d}) = \\frac{\\mathbf{q} \\cdot \\mathbf{d}}{\\|\\mathbf{q}\\| \\|\\mathbf{d}\\|}$。
3. **星图邻接路**：从消歧实体出发在图谱做扩散，补全关联文档。

三路排序使用 **[[RRF 融合]]**（默认 $k = 60$）消除量纲差异：

$$\\text{RRF}(d) = \\sum_{r \\in \\{\\text{BM25},\\, \\text{Vector},\\, \\text{Graph}\\}} \\frac{w_r}{k + \\text{rank}_r(d)}$$

## 阶段三：Cross-Encoder 重排序与通道对比

| 通道 / 阶段 | 擅长场景 | 延迟预算 | 默认权重 $w_r$ |
| --- | --- | --- | --- |
| BM25 词法检索 | 精确标识符、错误码 | < 5 ms | $1.0$ |
| BGE-M3 语义向量 | 跨语言同义语义 | ~15 ms | $1.0$ |
| 知识星图扩散 | 跨文档隐含实体关联 | < 3 ms | $0.7$ |
| [[Cross-Encoder 重排序]] | 消除误召回与精排打分 | ~35 ms | 最终精排 |`
  },
  {
    id: 'doc-mcp-spec',
    collectionId: 'col-mcp',
    title: 'mcp-protocol-spec.md',
    path: 'mcp-arch/mcp-protocol-spec.md',
    content: `# Waterproof MCP 服务端与双传输接入规范

Waterproof 通过标准 [[MCP 协议]] 将本地知识库的检索与星图能力暴露给 Cursor、Claude Desktop、Antigravity 等 AI 客户端。

## Streamable HTTP 与 stdio 双模式

- **[[Streamable HTTP]]**：Electron 主进程后台常驻监听 \`http://127.0.0.1:3344/mcp\`，支持实时在桌面端查看 JSON-RPC 调用流与响应延迟。
- **[[stdio 传输]]**：提供独立的 \`mcp-stdio\` 入口，供 Claude Desktop 等仅支持子进程启动的客户端直接拉起并共享同一份本地知识库索引。

## 核心 MCP Tools 清单

- \`search_knowledge\`：直接触发完整的消歧 + 三路召回 + 重排序 RAG 流水线。
- \`read_document_chunk\`：按切片 ID 或文件路径精确读取原文及前后相邻切片。
- \`explore_constellation\`：在星图中查询某实体的歧义别名与强关联文档。
- \`upsert_memory_note\`：写入型工具，受桌面端权限开关保护。`
  },
  {
    id: 'doc-electron-ipc',
    collectionId: 'col-mcp',
    title: 'electron-ipc-security.md',
    path: 'mcp-arch/electron-ipc-security.md',
    content: `# Electron IPC 安全隔离与系统托盘架构

Waterproof 遵循最小权限原则，渲染进程严禁直接开启 \`nodeIntegration\`，所有本地文件读取、RAG 检索计算与 MCP 服务控制均在主进程完成。

## ContextBridge 白名单桥接

通过 [[Electron IPC]] 预加载脚本暴露受控 API（如 \`window.waterproof.rag.search\`、\`window.waterproof.mcp.getLogs\`），并在 Windows 上配合自定义无边框 \`titleBarOverlay\` 与系统托盘实现主窗口关闭后后台静默提供 MCP 服务。`
  },
  {
    id: 'doc-private-scratch',
    collectionId: 'col-private',
    title: 'personal-thoughts.md',
    path: 'private/personal-thoughts.md',
    content: `# 个人隐私随手记（MCP 隔离验证）

这是一篇放在“个人草稿箱 (Private)”中的笔记，其中故意包含 \`Refresh Token\` 与 \`MCP 协议\` 关键词。
当外部 AI 客户端通过 MCP 调用 \`search_knowledge\` 时，由于该知识集未勾选对 MCP 暴露，本文档绝不会被外部读取；但在桌面端本地搜索时仍可正常检索。`
  }
]
