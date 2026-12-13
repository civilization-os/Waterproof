# Waterproof — 本地知识库与 MCP 能力桌面端

> 面向开发者与重度 AI 用户的本地知识库桌面应用（Electron + React + TypeScript），内置**多阶段高级 RAG 检索引擎（意图消歧 + 三路混合召回 + RRF 融合 + Cross-Encoder 重排序）**、**交互式知识库星图（Knowledge Constellation）**，以及标准 **MCP（Model Context Protocol）服务端**。

---

## 核心特性

### 1. 高级 RAG 检索引擎（非简单向量相似度匹配）
- **意图消歧与查询改写（Disambiguation & Query Rewrite）**：自动识别模糊或多义词（如 `token`、`cache`、`auth`），结合知识星图中的实体别名与上下文进行消歧锁定，并扩展多路子查询。
- **三路混合召回（Hybrid Recall）**：
  1. **BM25 词法精确检索**：保障接口名、错误码、配置项等精确符号召回。
  2. **语义向量检索（Dense Vector）**：支持本地内置轻量化语义向量（开箱即用，零外部依赖）以及接入本地 Ollama / OpenAI 兼容 Embedding 接口。
  3. **知识星图邻接扩散（Graph Expansion）**：从命中实体出发沿星图做 1~2 跳关系扩散，补全跨文档隐含上下文。
- **RRF 倒数排序融合（Reciprocal Rank Fusion）**：消除不同打分尺度差异，生成候选集。
- **多维精排与重排序（Rerank）**：支持可选接入外部 Rerank 模型（如 `bge-reranker-v2-m3`）及内置多特征 Cross-Feature 精排器（查询覆盖率、短语邻近度、标题层级权重、实体消歧一致性），并在 UI 中直观呈现 **Rank 跃升/降权变化（`↑ +N` / `↓ -N`）**。

### 2. 知识库星图（Knowledge Constellation）
- 自动从 Markdown 标题层级、`[[双链]]`、标签、代码符号与高频概念抽取实体与文档关联关系。
- 深空暗色交互式 Canvas 星图：支持缩放、拖拽、按知识集聚类、悬停点亮邻接星轨、查看实体的**歧义别名表**与强关联文档，并支持**限定星图子图发起局部 RAG 检索**。

### 3. 一等公民级 MCP 服务端能力
- 基于官方 `@modelcontextprotocol/sdk` 实现标准 MCP Server：
  - **Streamable HTTP / SSE 模式**：随 Electron 主进程后台运行（默认 `http://127.0.0.1:3344/mcp`），支持面板启停、客户端配置一键复制（Cursor / Claude Desktop / VS Code / Antigravity）。
  - **独立 `stdio` 入口**：支持由外部 AI 客户端直接以子进程方式拉起，并与桌面端共享本地知识库索引目录。
- **全套 MCP Tools（支持 AI 间接导入、质量诊断、召回测评与参数寻优）**：
  - 检索与图谱：`search_knowledge`、`read_document_chunk`、`list_collections`、`explore_constellation`
  - AI 间接导入与维护：`manage_collection`、`batch_import_documents`（自动触发当前模型档位实时生成向量）、`upsert_memory_note`、`delete_document`
  - 质量测评与自动优化：`diagnose_kb_health`、`evaluate_rag_recall`（计算 `Recall@K` / `MRR` / `NDCG@K`）、`get_rag_profile`、`optimize_rag_profile`（网格寻优或重切片重建索引）、`reindex_knowledge_base`（一键重建/对齐全部向量维度）
- **实时 JSON-RPC 调用流**：在桌面端实时监控外部 AI 客户端的每一次调用参数、耗时、召回片段与响应负载。

### 4. Linear × Raycast × Readwise Reader 极简桌面体验
- 深邃石墨色微明度分层（`#0B0C0E` / `#111216`）、`0.5px` 极细分割线、去卡片化高密度排版。
- 顶部一体式 `⌘K` / `Ctrl+K` 全局命令面板，适配 Windows 自定义无边框标题栏与系统托盘常驻。

### 5. 内置 `llama.cpp`（GGUF）本地模型引擎与硬件自适应组合
- **无需安装 Ollama**：内置 `node-llama-cpp` 独立推理 Worker（Windows 自动触发 **Vulkan GPU** 加速，无需额外安装 CUDA Toolkit），一套引擎同时支撑 **Embedding 向量**、**Cross-Encoder Rerank 重排序** 与 **本地 LLM 意图消歧**。
- **四档硬件自适应组合**：
  - `Zero-Cost 兜底档`：0 MB，内置跨语言概念向量 + Cross-Feature 精排（开箱即用）。
  - `Eco 轻享档`（8GB+ 内存 / 纯 CPU）：`bge-small-zh-v1.5 (Q8_0)`（~35 MB）。
  - `Balanced 均衡档`（16GB+ 内存 或 4–6GB 显存）：`bge-m3 (Q4_K_M)` + `bge-reranker-v2-m3 (Q4_K_M)` + `Qwen2.5-1.5B (Q4_K_M)`。
  - `Pro 高配档`（24GB+ 内存 且 ≥ 8GB 独显）：`bge-m3 (Q8_0)` + `bge-reranker-v2-m3 (Q8_0)` + `Qwen2.5-3B (Q4_K_M)`。
- **镜像下载与空闲显存回收**：应用内支持 `hf-mirror.com` 国内镜像流式下载与进度监控，支持导入本地已有 `.gguf` 文件；生成式 LLM 闲置 5 分钟自动卸载释放显存。

---

## 技术栈

| 层级 | 选型 | 说明 |
| --- | --- | --- |
| 桌面容器 | Electron 36 / electron-vite | 主进程负责本地索引、RAG 引擎、HTTP/MCP Server、系统托盘与双主题标题栏 |
| 前端界面 | React 19 + TypeScript + Tailwind CSS v4 | Linear 深色 / Craft & Arc 浅色双主题、60fps 物理星图 Canvas |
| 本地推理 | `node-llama-cpp` (`llama.cpp` GGUF) | 独立 Worker 进程运行 Vulkan/CPU 推理，支持 Embedding / Rerank / JSON Schema 消歧 |
| MCP 协议 | `@modelcontextprotocol/sdk` | 标准 MCP Tool / Resource 注册与 Streamable HTTP + stdio 双传输 |
| 测试 | Vitest | 覆盖切片、消歧、BM25、RRF、Rerank、星图、硬件分级与 MCP 工具调用 |

---

## Windows 本地开发与运行

```powershell
# 1. 安装依赖
pnpm install

# 2. 启动 Electron 开发模式（含热重载）
pnpm dev

# 3. 运行单元测试
pnpm test

# 4. 独立启动 stdio MCP Server（供 Cursor / Claude Desktop 调试）
pnpm mcp:stdio

# 5. 类型检查与生产构建
pnpm typecheck
pnpm build

# 6. 构建 Windows 标准 NSIS 安装包
pnpm dist:win
```

详细的 Windows 安装向导规范（非默认 `oneClick`，含安装路径选择、协议展示、托盘进程检测、卸载数据保留及独立 `waterproof-mcp.cmd` 包装说明）请参阅 [docs/PACKAGING.md](docs/PACKAGING.md)。

---

## 目录结构

```text
Waterproof/
├─ docs/
│  └─ ARCHITECTURE.md        # 详细架构与数据流设计说明
├─ src/
│  ├─ main/                  # Electron 主进程（窗口、托盘、IPC、MCP HTTP Server）
│  ├─ preload/               # 安全 contextBridge API
│  ├─ mcp/                   # MCP Server 工厂、Streamable HTTP 与 stdio 入口
│  ├─ renderer/              # React 前端（工作台、星图 Canvas、RAG 调试台、MCP 面板）
│  └─ core/                  # 共享核心引擎（文档解析、切片、星图、高级 RAG、存储）
└─ tests/                    # 核心引擎与 MCP 单元测试
```
