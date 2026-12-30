# Waterproof — 本地与协同知识库及 MCP 能力桌面端

> 面向开发者与研发团队的桌面知识库平台（Electron + React + TypeScript）：内置**多工作区协同项目组（桌面端即 Host · 局域网自动发现 + 跨网段直连 + Ed25519 签名鉴权 + 四级 RBAC + 内容变更提案与 RAG 质量反馈闭环）**、**多阶段高级 RAG 检索引擎**、**交互式知识星图（Knowledge Constellation）**，以及**多工作区聚合 MCP 服务端**。

---

## 核心特性

### 1. 多工作区协同项目组（Desktop-as-Host · 零外部依赖）
- **个人空间 + 多个团队项目组**：每个工作区采用零原生编译依赖的**分片目录 + 追加式操作日志（`manifest.json` / `docs/*.json` / `chunks/*.json` / `oplog.jsonl` / `change-requests/*.json`）**，自动无损迁移 v1 单文件索引。
- **局域网发现 + 跨网段可达网络策略**：
  - 局域网内通过 Node 原生 UDP 广播（`:41234`）实时发现可加入的项目组。
  - 跨网段 / VPN / Tailscale 环境支持直接输入 `host:port` 或一键复制 `wp://join?...` 邀请链接探活接入。
- **Ed25519 设备身份与四级 RBAC**：
  - 首次启动自动生成本地 Ed25519 密钥对（`identity.json`）与成员指纹（`wp_<16hex>`），所有协同 API 均附带时间戳 + Nonce 签名防重放。
  - 四级角色：`Owner`（创建者）、`Admin`（管理员，审批入组/管理成员/审核合并变更/直写文档）、`Member`（协作成员，可提交文档变更提案与 RAG 质量反馈）、`Viewer`（只读成员）。
- **实时 SSE 同步与离线降级**：成员端维护本地镜像分片，通过 HTTP + SSE（`:3345`）实时接收主机推送并增量重建本地向量；主机离线时自动降级为本地只读镜像，检索与阅读不受影响。

### 2. 变更提案（PR）与 RAG 质量反馈闭环
- **内容变更提案（Content Change Request）**：普通成员在文档工作台编辑/新建/删除文档时自动进入提案模式，管理员在「变更与反馈」工作台查看**双栏逐行 Diff** 或 Markdown 预览，支持评论、要求修改、驳回或一键**合并入库**并实时广播同步。
- **RAG 效果反馈（Quality Feedback Loop）**：在高级 RAG 调试台发现漏召回、排序偏低、消歧错位或文档过时时，可一键捕获当前检索上下文快照（Query、消歧状态、Top-K 得分与 Rank 跃升变化）提交给管理员复现与修复。

### 3. 高级 RAG 检索引擎（非简单向量相似度匹配）
- **意图消歧与查询改写（Disambiguation & Query Rewrite）**：自动识别模糊或多义词（如 `token`、`cache`、`auth`），结合知识星图中的实体别名与上下文进行消歧锁定，并扩展多路子查询。
- **三路混合召回（Hybrid Recall）**：
  1. **BM25 词法精确检索**：保障接口名、错误码、配置项等精确符号召回。
  2. **语义向量检索（Dense Vector）**：支持本地内置轻量化语义向量（开箱即用，零外部依赖）以及内置 GGUF / Ollama / OpenAI 兼容 Embedding。
  3. **知识星图邻接扩散（Graph Expansion）**：从命中实体出发沿星图做 1~2 跳关系扩散，补全跨文档隐含上下文。
- **RRF 倒数排序融合与多维重排序（Rerank）**：支持外部 Rerank 模型（如 `bge-reranker-v2-m3`）及内置 Cross-Feature 精排器，直观呈现 **Rank 跃升/降权变化（`↑ +N` / `↓ -N`）**。

### 4. 知识库星图（Knowledge Constellation）
- 自动从 Markdown 标题层级、`[[双链]]`、标签、代码符号与高频概念抽取实体与文档关联关系。
- 深空暗色交互式 Canvas 星图：支持缩放、拖拽、按知识集聚类、悬停点亮邻接星轨、查看实体歧义别名表，并支持**限定星图子图发起局部 RAG 检索**。

### 5. 多工作区聚合 MCP 服务端
- 基于官方 `@modelcontextprotocol/sdk` 实现标准 MCP Server（Streamable HTTP `http://127.0.0.1:3344/mcp` + 独立 `stdio` 入口）。
- **跨工作区聚合路由与门控**：
  - `search_knowledge`、`list_collections`、`read_document_chunk` 默认聚合所有已开放给 MCP 的个人空间与项目组，结果携带 `workspaceId` / `workspaceName`，支持 `workspace_ids` / `workspace_id` 精确限定范围。
  - 在 MCP 服务中心可通过 `WORKSPACE ROUTING` 独立开关各工作区的暴露边界，并与 `COLLECTION ACCESS GATES` 协同生效。
  - **RBAC 写边界保护**：当活跃工作区为远端项目组且当前角色为 `member`/`viewer` 时，自动拦截 MCP 写入型工具（`upsert_memory_note`、`batch_import_documents`、`manage_collection`、`delete_document`、`optimize_rag_profile`、`reindex_knowledge_base`），防止越权污染本地同步镜像。
- **全套 13 个 MCP Tools**：涵盖检索图谱、AI 批量导入、健康诊断、召回测评（`Recall@K` / `MRR` / `NDCG@K`）与参数寻优。

### 6. 双轨桌面工作台 UI v2（Linear × Craft & Arc 双主题）
- 左侧 **56px 空间轨（Workspace Rail）** + **224px 自适应上下文侧栏（Context Sidebar）**，清晰分离个人空间、团队项目组、局域网/跨网段发现与全局工具。
- 支持深邃石墨深色与暖白纸感浅色双主题、`⌘K` / `Ctrl+K` 全局命令面板，以及 Windows 自定义无边框标题栏与系统托盘常驻。

### 7. 内置 `llama.cpp`（GGUF）本地模型引擎与硬件自适应组合
- **无需安装 Ollama**：内置 `node-llama-cpp` 独立推理 Worker（Windows 自动触发 **Vulkan GPU** 加速），统一支撑 **Embedding**、**Rerank** 与 **LLM 意图消歧**。
- **四档硬件自适应组合**：`Zero-Cost 兜底档`、`Eco 轻享档`、`Balanced 均衡档`、`Pro 高配档`，支持镜像流式下载、导入本地 `.gguf` 及闲置显存自动回收。

---

## 技术栈

| 层级 | 选型 | 说明 |
| --- | --- | --- |
| 桌面容器 | Electron 36 / electron-vite | 主进程负责多工作区存储、协同 Host/Client、RAG 引擎、MCP HTTP Server 与系统托盘 |
| 协同网络 | Node 原生 `http` + `dgram` + `crypto` | 零原生编译依赖的 Ed25519 鉴权、UDP 局域网广播、HTTP/SSE 实时增量同步 |
| 前端界面 | React 19 + TypeScript + Tailwind CSS v4 | 双轨 UI v2、Linear 深色 / Craft & Arc 浅色双主题、逐行 Diff 审阅、60fps 星图 Canvas |
| 本地推理 | `node-llama-cpp` (`llama.cpp` GGUF) | 独立 Worker 进程运行 Vulkan/CPU 推理，支持 Embedding / Rerank / JSON Schema 消歧 |
| MCP 协议 | `@modelcontextprotocol/sdk` | 标准 MCP Tool / Resource 注册、多工作区聚合路由与 HTTP + stdio 双传输 |
| 测试 | Vitest | 覆盖多工作区、Ed25519 协同同步、变更提案与 Diff、高级 RAG、星图与多区 MCP 路由 |

---

## 本地开发与运行

```bash
# 1. 安装依赖
pnpm install

# 2. 启动 Electron 开发模式（含热重载）
pnpm dev

# 3. 运行全套单元测试
pnpm test

# 4. 独立启动 stdio MCP Server（供 Cursor / Claude Desktop 调试）
pnpm mcp:stdio

# 5. 类型检查与生产构建
pnpm typecheck
pnpm build
pnpm build:stdio

# 6. 构建 Windows 标准 NSIS 安装包
pnpm dist:win
```

详细的架构设计与协同数据流请参阅 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)；Windows 安装向导与打包说明请参阅 [docs/PACKAGING.md](docs/PACKAGING.md)。

---

## 目录结构

```text
Waterproof/
├─ docs/
│  ├─ ARCHITECTURE.md        # v2.0 多工作区协同、RAG 与 MCP 架构设计
│  └─ PACKAGING.md           # Windows NSIS 打包与托盘/CLI 规范
├─ src/
│  ├─ core/                  # 核心引擎（分片+OpLog 存储、WorkspaceManager、Ed25519 身份、LCS Diff、高级 RAG、星图）
│  ├─ collab/                # 协同层（CollabHostServer HTTP+SSE、LanDiscoveryService UDP、CollabSyncClient、RBAC 与签名鉴权）
│  ├─ main/                  # Electron 主进程（窗口、托盘、IPC、MCP HTTP Server、协同服务编排）
│  ├─ preload/               # 安全 contextBridge API
│  ├─ mcp/                   # MCP Server 工厂（多工作区聚合与 RBAC 门控）、Streamable HTTP 与 stdio 入口
│  └─ renderer/              # React 双轨工作台（文档库、变更提案/RAG反馈、成员管理、发现广场、星图、RAG 调试台、MCP 面板）
└─ tests/                    # 核心引擎、多工作区、协同同步、变更提案与 MCP 单元测试
```
