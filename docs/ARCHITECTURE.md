# Waterproof 架构设计说明

## 1. 总体分层架构

Waterproof 采用 **Electron 主进程核心引擎 + 安全 IPC 桥接 + React 极简渲染层 + 双模式 MCP Server** 的四层架构：

```text
+-------------------------------------------------------------------+
|  Renderer Process (React + TypeScript + Tailwind + Canvas 2D)     |
|  - 文档库与 Readwise 切片视图                                      |
|  - 知识星图 (Constellation Canvas + 子图聚焦)                      |
|  - 高级 RAG 调试台 (消歧实体切换 / 召回漏斗 / Rerank 跃升对比)      |
|  - MCP 服务中心与实时 JSON-RPC 流量检查器                          |
+---------------------------------+---------------------------------+
                                  | contextBridge (window.waterproof)
+---------------------------------v---------------------------------+
|  Electron Main Process                                            |
|  - 窗口生命周期 (Windows 自定义 titleBarOverlay / 托盘后台常驻)     |
|  - KnowledgeStore (本地 JSON/WAL 持久化索引 + 文件夹监听)           |
|  - AdvancedRagEngine (消歧 -> 三路召回 -> RRF -> Rerank)           |
|  - McpHttpServer (127.0.0.1:3344/mcp Streamable HTTP + SSE)       |
+-------------------------------------------------------------------+
                                  ^
                                  | 共享同一份本地索引存储目录
+---------------------------------+---------------------------------+
|  Standalone MCP Stdio Entry (src/mcp/stdio.ts)                    |
|  - 供 Claude Desktop / Cursor / Antigravity 直接拉起 stdio 会话     |
+-------------------------------------------------------------------+
```

## 2. 高级 RAG 流水线设计

为了解决普通本地知识库“一搜词就错位、同名多义词混淆、向量高分但答案偏题”的问题，检索管线分为 5 个阶段：

1. **查询分析与意图消歧（Disambiguation & Query Rewrite）**
   - 分词提取技术词元与中文关键短语。
   - 查询知识星图中的 **歧义实体词典（Alias → Canonical Entities）**，例如用户输入 `"token"` 时，识别出 `OAuth2 Refresh Token`、`JWT Access Token`、`API Key` 等候选实体。
   - 结合查询上下文动词/修饰词（如 `"刷新"`、`"401"`、`"过期"`）自动计算各候选实体的语义先验，锁定主实体并排除无关实体，同时生成 2~3 条扩展子查询（如 `"Refresh Token 旋转机制"`）。
   - 前端允许用户点击切换不同消歧实体，实时重算下方召回与重排结果。

2. **三路混合召回（Hybrid Recall）**
   - **BM25 词法路**：对中英文混合词元（含代码驼峰/下划线拆分）建立倒排索引，保障精确 API 名称、错误码召回。
   - **语义向量路**：内置确定性多粒度特征哈希 + 语义投影向量（支持无缝替换为本地 Ollama / OpenAI 兼容 Embedding API）。
   - **星图邻接路**：以消歧后的实体及高置信文档为起点，在星图中做 1~2 跳随机游走/邻接加权，将关联但用词不同的跨文档切片纳入候选池。

3. **RRF 融合（Reciprocal Rank Fusion）**
   - 使用 $\text{RRF}(d) = \sum_{r \in R} \frac{w_r}{k + \text{rank}_r(d)}$（$k = 60$）对三路排名进行无量纲融合，保留每个切片在各个通道的原始分数与排名。

4. **Cross-Feature / Cross-Encoder 重排序（Rerank）**
   - 可选调用外部 Rerank 端点（如本地 Ollama/TEI 部署的 `bge-reranker-v2-m3`）。
   - 默认内置零依赖多维精排模型，综合评估：
     - 完整查询词覆盖度与有序短语跨度紧密度（Proximity）
     - 文档标题与章节路径匹配奖励
     - 与已锁定消歧实体的语义一致性（命中被排除实体的片段将被显式降权）
   - 对比 `Rerank 后排名` 与 `原始向量排名`，输出 `rankDelta`（如 `↑ +4`、`↓ -2`），让检索质量可观测、可解释。

5. **上下文窗口组装（Context Assembly）**
   - 按 Token 预算（默认 4000 tokens）去重合并相邻切片，返回结构化证据片段供前端阅读或 MCP Client 使用。

## 3. 知识星图（Constellation）建模

- **节点类型**：`document`（文档节点）、`entity`（核心概念/实体节点）。
- **自动抽取源**：
  - Markdown H1/H2/H3 标题与代码块符号
  - `[[Wikilink]]` 双链与标签
  - 文档共现实体与预设/自动发现的歧义别名组
- **与 RAG 双向联动**：
  - **星图 → RAG**：星图提供实体别名表支撑消歧，也支持在星图上框选/点击实体直接以子图范围发起 RAG 检索。
  - **RAG → 星图**：检索命中的核心实体与文档可定位回星图节点。

## 4. MCP 安全与隐私边界

- 默认仅绑定 `127.0.0.1` 回环地址，不对外网暴露。
- 支持按 **知识集（Collection）** 勾选是否对 MCP 暴露（例如默认排除 `私人/草稿` 知识集）。
- 每个 MCP Tool 拥有独立的启用开关与 `Read / Write` 权限标记，写入型工具 `upsert_memory_note` 默认关闭。
