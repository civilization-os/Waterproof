# Waterproof v2.0 架构设计说明

## 1. 总体分层架构

Waterproof v2.0 采用 **Desktop-as-Host 多工作区协同底座 + Electron 主进程核心引擎 + 安全 IPC 桥接 + 双轨 React 渲染层 + 多工作区聚合 MCP Server** 架构：

```text
+-----------------------------------------------------------------------+
|  Renderer Process (Dual-Rail UI v2: React 19 + Tailwind v4 + Canvas)  |
|  - 56px Workspace Rail (个人空间 / 项目组 / 发现广场 / 全局工具)        |
|  - 224px Context Sidebar + 自适应业务视图:                              |
|    文档工作台(含提案模式) / 知识星图 / RAG调试台(含效果反馈)             |
|    变更与反馈审阅台(LCS Diff) / 成员与RBAC权限 / 项目组发现广场         |
|    MCP 服务中心(多工作区路由门控) / 本地模型引擎 / 设置                  |
+-----------------------------------+-----------------------------------+
                                    | contextBridge (window.waterproof)
+-----------------------------------v-----------------------------------+
|  Electron Main Process                                                |
|  - WorkspaceManager + 分片目录/OpLog 存储 (personal + proj_*)          |
|  - IdentityManager (Ed25519 密钥对 & 防重放签名)                        |
|  - CollabHostServer (:3345 HTTP+SSE) & LanDiscoveryService (:41234)   |
|  - CollabSyncClient (跨网段直连/SSE增量同步/离线只读镜像)                |
|  - AdvancedRagEngine (消歧 -> 三路召回 -> RRF -> Rerank)               |
|  - McpHttpServer (127.0.0.1:3344/mcp 多工作区聚合 + RBAC 写保护)       |
+-----------------------------------------------------------------------+
                                    ^
                                    | 共享同一份多工作区分片目录
+-----------------------------------+-----------------------------------+
|  Standalone MCP Stdio Entry (src/mcp/stdio.ts)                        |
|  - 供 Claude Desktop / Cursor / Antigravity 直接拉起多工作区 stdio 会话 |
+-----------------------------------------------------------------------+
```

## 2. 多工作区分片与 OpLog 存储模型

为避免单文件 JSON 并发写冲突与原生数据库编译依赖，每个工作区独立存储在 `<dataDir>/workspaces/<workspaceId>/` 下：

```text
<dataDir>/
├─ identity.json              # 本机 Ed25519 公私钥与昵称/头像色
├─ global-config.json         # activeWorkspaceId、全局 MCP 配置、mcpExcludedWorkspaceIds 与调用日志
└─ workspaces/
   ├─ personal/               # 个人私有知识库（自动无损迁移旧 waterproof-index.json）
   └─ proj_<id>/              # 团队项目组（主机权威库或成员端本地同步镜像）
      ├─ meta.json            # 项目组元数据、Host 端点、入组策略、成员与角色表
      ├─ manifest.json        # revision、知识集列表、RAG Profile、回收站摘要
      ├─ docs/<docId>.json    # 单文档分片
      ├─ chunks/<docId>.json  # 单文档切片与向量分片
      ├─ oplog.jsonl          # 追加式操作审计日志（文档/成员/提案/同步事件）
      └─ change-requests/     # 内容变更提案（PR）与 RAG 质量反馈分片
         └─ <crId>.json
```

## 3. 桌面主机协同与跨网段发现协议

- **局域网发现（`LanDiscoveryService`）**：基于 Node 原生 `node:dgram` 在 UDP `:41234` 定时广播与主动探测本子网内可发现项目组信标（含主机端点、文档数、成员数、入组策略），16 秒超时自动过期。
- **跨网段直连**：支持直接输入 `ip:port` / URL 或解析 `wp://join?host=...&ws=...&code=...` 邀请链接探活接入，适配 VPN / Tailscale / 跨子网办公网络。
- **Ed25519 请求鉴权（`src/collab/auth.ts`）**：所有成员态请求携带 `x-wp-member-id`、`x-wp-public-key`、`x-wp-timestamp`、`x-wp-nonce`、`x-wp-signature`，主机校验公钥匹配与 5 分钟防重放窗口。
- **四级 RBAC 边界（`src/collab/rbac.ts`）**：
  - `owner` / `admin`：直接维护知识库、审批入组、分配角色、审核与合并变更提案。
  - `member`：可检索、阅读、创建内容变更提案（PR）与提交 RAG 质量反馈。
  - `viewer`：只读检索与阅读。
- **治理闭环**：
  - **内容提案（Content CR）**：成员提交 `upsert`/`delete` 提案，主机自动记录变更前基线内容；管理员在双栏 **LCS 行级 Diff（`src/core/diff.ts`）** 审阅后可一键 `merge` 入主库并广播 `revision` 与 `crs_updated` SSE 事件。
  - **RAG 质量反馈（Quality Feedback CR）**：成员在 RAG 调试台一键上报问题分类与 Top-K 召回快照，管理员可直接复现查询、调整文档或 RAG 参数并标记 `resolved`。

## 4. 高级 RAG 流水线设计

为了解决普通本地知识库“一搜词就错位、同名多义词混淆、向量高分但答案偏题”的问题，检索管线分为 5 个阶段：

1. **查询分析与意图消歧（Disambiguation & Query Rewrite）**
   - 分词提取技术词元与中文关键短语。
   - 查询知识星图中的 **歧义实体词典（Alias → Canonical Entities）**，例如用户输入 `"token"` 时，识别出 `OAuth2 Refresh Token`、`JWT Access Token`、`API Key` 等候选实体。
   - 结合查询上下文动词/修饰词（如 `"刷新"`、`"401"`、`"过期"`）自动计算各候选实体的语义先验，锁定主实体并排除无关实体，同时生成 2~3 条扩展子查询。
   - 前端允许用户点击切换不同消歧实体，实时重算下方召回与重排结果。

2. **三路混合召回（Hybrid Recall）**
   - **BM25 词法路**：对中英文混合词元（含代码驼峰/下划线拆分）建立倒排索引，保障精确 API 名称、错误码召回。
   - **语义向量路**：内置确定性多粒度特征哈希 + 语义投影向量（支持内置 GGUF / Ollama / OpenAI 兼容 Embedding 无缝替换）。
   - **星图邻接路**：以消歧后的实体及高置信文档为起点，在星图中做 1~2 跳随机游走/邻接加权，将关联但用词不同的跨文档切片纳入候选池。

3. **RRF 融合（Reciprocal Rank Fusion）**
   - 使用 $\text{RRF}(d) = \sum_{r \in R} \frac{w_r}{k + \text{rank}_r(d)}$（默认 $k = 60$）对三路排名进行无量纲融合，保留每个切片在各个通道的原始分数与排名。

4. **Cross-Feature / Cross-Encoder 重排序（Rerank）**
   - 支持内置 GGUF `bge-reranker-v2-m3` 或外部 Rerank 端点，以及零依赖内置多维精排模型，输出 `rankDelta`（如 `↑ +4`、`↓ -2`）让检索质量可观测、可解释。

5. **上下文窗口组装（Context Assembly）**
   - 按相关性门槛（`min_score`）、单文档去重上限（`max_chunks_per_doc`）与 Token 预算组装结构化证据片段。

## 5. 知识星图（Constellation）建模

- **节点类型**：`document`（文档节点）、`entity`（核心概念/实体节点）。
- **自动抽取源**：Markdown H1/H2/H3 标题与代码块符号、`[[Wikilink]]` 双链与标签、文档共现实体与歧义别名组。
- **与 RAG 双向联动**：星图提供实体别名表与子图聚焦检索；RAG 命中实体与文档可定位回星图节点。

## 6. 多工作区 MCP 路由与安全隐私边界

- **回环隔离**：MCP HTTP 服务默认仅绑定 `127.0.0.1:3344`，与协同主机端口（`:3345`）职责分离。
- **两级暴露门控**：
  1. **工作区级路由（`mcpExcludedWorkspaceIds`）**：支持在 MCP 面板独立开关每个工作区是否参与多工作区聚合检索与列举。
  2. **知识集级白名单（`collection.mcpExposed`）**：每个工作区内部仍保留知识集隐私边界（如默认隐藏私人草稿集）。
- **跨工作区聚合**：`search_knowledge`、`list_collections`、`read_document_chunk` 在 HTTP 与 `stdio` 模式下均支持跨开放工作区聚合与 `workspace_ids` / `workspace_id` 精确筛选，并在结果中显式标注 `workspaceId` 与 `workspaceName`。
- **RBAC 写保护**：所有写入/调优/重建类 MCP 工具均校验当前活跃工作区角色；当活跃空间为远端只读/协作成员镜像（`member`/`viewer`）时强制拦截，引导通过变更提案流程维护团队知识库。
