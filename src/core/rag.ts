import {
  ChunkRecord,
  Collection,
  ConstellationGraph,
  DisambiguationCandidate,
  DisambiguationReport,
  RagProfile,
  RagResultItem,
  RagSearchOptions,
  RagSearchResponse
} from './types'
import {
  AMBIGUOUS_DEFINITIONS,
  expandConstellationNeighborhood,
  slugEntityId
} from './constellation'
import { cosineSimilarity, embedLocalText } from './embeddings'
import { tokenize } from './tokenizer'

/**
 * 阶段 1：意图消歧与查询改写。
 * 检测用户查询中的多义词，结合上下文线索与知识星图实体确定主选实体，
 * 排除冲突语义并生成扩展子查询。
 */
export function disambiguateQuery(
  query: string,
  graph: ConstellationGraph,
  overrideEntityId?: string | null
): DisambiguationReport {
  const lower = query.toLowerCase()
  const queryTokens = new Set(tokenize(query))
  const ambiguousTerms: string[] = []
  const candidates: DisambiguationCandidate[] = []

  const existingEntityIds = new Set(
    graph.nodes.filter((n) => n.kind === 'entity').map((n) => n.id)
  )

  for (const def of AMBIGUOUS_DEFINITIONS) {
    const matchedTrigger = def.triggers.find((t) => lower.includes(t))
    if (!matchedTrigger) continue
    ambiguousTerms.push(matchedTrigger)

    for (const cand of def.candidates) {
      const entId = slugEntityId(cand.canonical)
      // 仅保留知识库星图中确实出现过、或与用户明确覆盖匹配的候选实体
      if (!existingEntityIds.has(entId) && overrideEntityId !== entId) continue

      let score = 0.28
      const hitClues: string[] = []
      for (const clue of cand.contextClues) {
        if (lower.includes(clue) || queryTokens.has(clue)) {
          score += 0.24
          hitClues.push(clue)
        }
      }
      for (const alias of cand.aliases) {
        if (lower.includes(alias)) {
          score += 0.42
          hitClues.push(alias)
        }
      }

      candidates.push({
        entityId: entId,
        label: cand.canonical,
        aliases: cand.aliases,
        confidence: Math.min(0.99, Number(score.toFixed(2))),
        reason:
          hitClues.length > 0
            ? `上下文命中线索: ${hitClues.slice(0, 3).join(' / ')}`
            : cand.description,
        excluded: false
      })
    }
  }

  // 若未命中预置歧义词典，也尝试从星图实体做轻量命中展示
  if (candidates.length === 0) {
    for (const node of graph.nodes) {
      if (node.kind !== 'entity') continue
      const labelLower = node.label.toLowerCase()
      if (lower.includes(labelLower) || node.aliases.some((a) => lower.includes(a.toLowerCase()))) {
        candidates.push({
          entityId: node.id,
          label: node.label,
          aliases: node.aliases,
          confidence: 0.88,
          reason: `星图实体精确对齐 (${node.docIds.length} 篇关联文档)`,
          excluded: false
        })
      }
    }
  }

  candidates.sort((a, b) => b.confidence - a.confidence)

  let selectedEntityId: string | null = null
  if (overrideEntityId && candidates.some((c) => c.entityId === overrideEntityId)) {
    selectedEntityId = overrideEntityId
  } else if (candidates.length > 0 && candidates[0].confidence >= 0.45) {
    selectedEntityId = candidates[0].entityId
  } else if (overrideEntityId) {
    const node = graph.nodes.find((n) => n.id === overrideEntityId)
    if (node) {
      selectedEntityId = node.id
      candidates.unshift({
        entityId: node.id,
        label: node.label,
        aliases: node.aliases,
        confidence: 0.95,
        reason: '星图手动聚焦实体',
        excluded: false
      })
    }
  }

  const excludedTerms: string[] = []
  for (const c of candidates) {
    if (selectedEntityId && c.entityId !== selectedEntityId) {
      c.excluded = true
      excludedTerms.push(c.label)
      for (const a of c.aliases.slice(0, 2)) excludedTerms.push(a)
    } else if (selectedEntityId && c.entityId === selectedEntityId) {
      c.excluded = false
    }
  }

  // 构建改写扩展查询
  const rewrittenQueries: string[] = [query]
  if (selectedEntityId) {
    const chosen = candidates.find((c) => c.entityId === selectedEntityId)
    if (chosen) {
      const aliasSample = chosen.aliases.slice(0, 2).join(' ')
      rewrittenQueries.push(`${query} ${chosen.label} ${aliasSample}`.trim())
      if (chosen.aliases.length > 0) {
        rewrittenQueries.push(`${chosen.label} ${chosen.aliases[0]}`.trim())
      }
    }
  }

  return {
    originalQuery: query,
    ambiguousTerms,
    selectedEntityId,
    candidates,
    rewrittenQueries: Array.from(new Set(rewrittenQueries)),
    excludedTerms: Array.from(new Set(excludedTerms))
  }
}

/**
 * 阶段 2A：计算 BM25 词法相关性得分（含标题与章节路径加权）。
 */
function scoreBm25(
  queryTokensList: string[],
  chunks: ChunkRecord[]
): Map<string, { score: number; matchedTerms: string[] }> {
  const N = chunks.length
  const result = new Map<string, { score: number; matchedTerms: string[] }>()
  if (N === 0 || queryTokensList.length === 0) return result

  const uniqueQuery = Array.from(new Set(queryTokensList))
  const docFreq = new Map<string, number>()
  const chunkTokens = new Map<string, string[]>()
  const chunkTitleTokens = new Map<string, Set<string>>()

  let totalLen = 0
  for (const c of chunks) {
    const bodyToks = tokenize(c.content)
    const titleToks = new Set(tokenize(`${c.docTitle} ${c.headingPath.join(' ')}`))
    chunkTokens.set(c.id, bodyToks)
    chunkTitleTokens.set(c.id, titleToks)
    totalLen += bodyToks.length

    const seen = new Set([...bodyToks, ...titleToks])
    for (const qt of uniqueQuery) {
      if (seen.has(qt)) {
        docFreq.set(qt, (docFreq.get(qt) ?? 0) + 1)
      }
    }
  }

  const avgdl = Math.max(1, totalLen / N)
  const k1 = 1.5
  const b = 0.75

  for (const c of chunks) {
    const toks = chunkTokens.get(c.id) ?? []
    const titleSet = chunkTitleTokens.get(c.id) ?? new Set<string>()
    const tfMap = new Map<string, number>()
    for (const t of toks) tfMap.set(t, (tfMap.get(t) ?? 0) + 1)

    let score = 0
    const matched = new Set<string>()
    const dl = toks.length

    for (const qt of uniqueQuery) {
      const tf = tfMap.get(qt) ?? 0
      const titleHit = titleSet.has(qt) ? 1.5 : 0
      const effectiveTf = tf + titleHit
      if (effectiveTf <= 0) continue

      matched.add(qt)
      const df = docFreq.get(qt) ?? 0
      const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5))
      const num = effectiveTf * (k1 + 1)
      const den = effectiveTf + k1 * (1 - b + (b * dl) / avgdl)
      score += idf * (num / den)
    }

    if (score > 0) {
      result.set(c.id, { score, matchedTerms: Array.from(matched) })
    }
  }

  return result
}

/**
 * 阶段 4：Cross-Feature 精排打分器（或可选远程 Rerank 服务）。
 * 显式评估：查询覆盖率、完整短语邻近度、章节标题对齐、消歧实体一致性与排斥实体惩罚。
 */
function crossFeatureRerank(
  query: string,
  disambiguation: DisambiguationReport,
  candidates: Array<{
    chunk: ChunkRecord
    bm25Score: number
    vectorScore: number
    graphScore: number
    rrfScore: number
    matchedTerms: string[]
  }>
): Array<{ rerankScore: number; reasons: string[] }> {
  const lowerQuery = query.toLowerCase().trim()
  const rawTerms = Array.from(
    new Set(tokenize(query).filter((t) => t.length >= 2))
  )
  const selectedLabel = disambiguation.selectedEntityId
    ? disambiguation.candidates.find((c) => c.entityId === disambiguation.selectedEntityId)?.label
    : null
  const excludedLower = disambiguation.excludedTerms.map((t) => t.toLowerCase())

  return candidates.map((item) => {
    const c = item.chunk
    const contentLower = c.content.toLowerCase()
    const headingLower = `${c.docTitle} ${c.headingPath.join(' ')}`.toLowerCase()
    const reasons: string[] = []

    // 1. 基础融合信号归一化
    let score = Math.min(0.45, item.rrfScore * 9.5) + item.vectorScore * 0.16

    // 2. 查询词覆盖率
    if (rawTerms.length > 0) {
      const covered = rawTerms.filter(
        (t) => contentLower.includes(t) || headingLower.includes(t)
      )
      const coverage = covered.length / rawTerms.length
      score += coverage * 0.24
      if (coverage >= 0.7) reasons.push(`高词元覆盖 ${(coverage * 100).toFixed(0)}%`)
    }

    // 3. 标题 / 章节语义强匹配
    const headingHits = rawTerms.filter((t) => headingLower.includes(t))
    if (headingHits.length > 0) {
      const bonus = Math.min(0.18, headingHits.length * 0.065)
      score += bonus
      reasons.push(`章节标题命中 (${headingHits.slice(0, 2).join(', ')})`)
    }

    // 4. 短语连续或紧密邻接奖励
    if (lowerQuery.length >= 4 && contentLower.includes(lowerQuery)) {
      score += 0.14
      reasons.push('完整查询短语精确匹配')
    }

    // 5. 消歧实体一致性（核心非平凡 Rerank 逻辑）
    if (selectedLabel) {
      const entityMatched =
        c.entities.includes(selectedLabel) ||
        contentLower.includes(selectedLabel.toLowerCase())
      if (entityMatched) {
        score += 0.22
        reasons.push(`消歧实体一致: ${selectedLabel}`)
      }
    }

    // 6. 排斥实体降权（即使字面含 token/缓存 等高向量相似词也主动压低）
    if (excludedLower.length > 0) {
      const hitExcluded = excludedLower.find(
        (ex) =>
          ex.length >= 3 &&
          (contentLower.includes(ex) || headingLower.includes(ex)) &&
          (!selectedLabel || !c.entities.includes(selectedLabel))
      )
      if (hitExcluded) {
        score -= 0.28
        reasons.push(`疑似歧义干扰降权 (${hitExcluded})`)
      }
    }

    // 7. 星图邻接结构加成
    if (item.graphScore > 0.3) {
      score += Math.min(0.1, item.graphScore * 0.08)
      reasons.push('星图邻接上下文支撑')
    }

    return {
      rerankScore: Number(Math.max(0.01, Math.min(0.99, score)).toFixed(3)),
      reasons: reasons.length > 0 ? reasons : ['混合语义与词法综合打分']
    }
  })
}

export interface LlamaInferenceHooks {
  embedTexts?: (texts: string[]) => Promise<{ vectors: number[][]; modelId: string } | null>
  rerankDocuments?: (
    query: string,
    documents: string[]
  ) => Promise<{ scores: number[]; modelId: string } | null>
  disambiguateWithLlm?: (
    query: string,
    candidates: string[]
  ) => Promise<{ selectedLabel: string; rewrittenQueries: string[]; modelId: string } | null>
}

export interface RagEngineInput {
  chunks: ChunkRecord[]
  collections: Collection[]
  graph: ConstellationGraph
  externalRerankUrl?: string
  externalRerankModel?: string
  inference?: LlamaInferenceHooks
  ragProfile?: RagProfile
}

/**
 * 执行完整的多阶段高级 RAG 检索：
 * 消歧改写 -> BM25 + Vector + 星图三路召回 -> RRF 融合 -> 重排序 (输出 rankDelta) -> 上下文预算组装。
 */
export async function runAdvancedRagSearch(
  input: RagEngineInput,
  options: RagSearchOptions
): Promise<RagSearchResponse> {
  const start = performance.now()
  const activeProfile = {
    bm25Weight: input.ragProfile?.bm25Weight ?? 1.0,
    vectorWeight: input.ragProfile?.vectorWeight ?? 1.0,
    graphWeight: input.ragProfile?.graphWeight ?? 0.7,
    rrfK: input.ragProfile?.rrfK ?? 60,
    rerankWeight: input.ragProfile?.rerankWeight ?? 0.88,
    enableDisambiguation: input.ragProfile?.enableDisambiguation ?? true,
    enableGraphExpansion: input.ragProfile?.enableGraphExpansion ?? true,
    enableRerank: input.ragProfile?.enableRerank ?? true,
    ...(options.profile ?? {})
  }

  const topK = options.topK ?? 6
  const tokenBudget = options.tokenBudget ?? 4000
  const enableDisambiguation =
    options.enableDisambiguation ?? activeProfile.enableDisambiguation
  const enableGraphExpansion =
    options.enableGraphExpansion ?? activeProfile.enableGraphExpansion
  const enableRerank = options.enableRerank ?? activeProfile.enableRerank

  // 过滤知识集与 MCP 权限边界
  const exposedCollectionIds = new Set(
    input.collections
      .filter((col) => (!options.mcpExposedOnly ? true : col.mcpExposed))
      .map((col) => col.id)
  )

  let scopedChunks = input.chunks.filter((c) => exposedCollectionIds.has(c.collectionId))
  if (options.collectionIds && options.collectionIds.length > 0) {
    const filterSet = new Set(options.collectionIds)
    scopedChunks = scopedChunks.filter((c) => filterSet.has(c.collectionId))
  }

  // 若用户在星图聚焦了某个节点，限定或加权该节点的关联子图文档
  let focusedDocIds: Set<string> | null = null
  if (options.focusNodeId) {
    const neighborhood = expandConstellationNeighborhood(
      input.graph,
      [options.focusNodeId],
      1
    )
    const docIds = new Set<string>()
    for (const node of input.graph.nodes) {
      if (neighborhood.has(node.id)) {
        for (const dId of node.docIds) docIds.add(dId)
      }
    }
    if (docIds.size > 0) {
      focusedDocIds = docIds
      scopedChunks = scopedChunks.filter((c) => docIds.has(c.docId))
    }
  }

  // 1. 消歧与改写（先由图谱词典初筛，若启用了本地 LLM 则进一步结构化精判）
  const disambiguation = enableDisambiguation
    ? disambiguateQuery(options.query, input.graph, options.selectedEntityId)
    : {
        originalQuery: options.query,
        ambiguousTerms: [],
        selectedEntityId: options.selectedEntityId ?? null,
        candidates: [],
        rewrittenQueries: [options.query],
        excludedTerms: []
      }

  if (
    enableDisambiguation &&
    !options.selectedEntityId &&
    input.inference?.disambiguateWithLlm
  ) {
    const candidateNames = disambiguation.candidates.map((c) => c.label)
    const llmDisambig = await input.inference
      .disambiguateWithLlm(options.query, candidateNames)
      .catch(() => null)
    if (llmDisambig) {
      if (llmDisambig.selectedLabel) {
        const matchedCand = disambiguation.candidates.find(
          (c) => c.label.toLowerCase() === llmDisambig.selectedLabel.toLowerCase()
        )
        if (matchedCand) {
          disambiguation.selectedEntityId = matchedCand.entityId
          for (const c of disambiguation.candidates) {
            c.excluded = c.entityId !== matchedCand.entityId
          }
          matchedCand.reason = `本地 LLM (${llmDisambig.modelId}) 消歧确认`
        }
      }
      if (llmDisambig.rewrittenQueries.length > 0) {
        disambiguation.rewrittenQueries = Array.from(
          new Set([...disambiguation.rewrittenQueries, ...llmDisambig.rewrittenQueries])
        )
      }
    }
  }

  const effectiveQueryText = disambiguation.rewrittenQueries.join(' ')
  const queryTokens = tokenize(effectiveQueryText)

  // 2B 向量预处理：优先使用本地 GGUF Embedding，并兼容混合维度切片（已重建切片走 GGUF，未对齐旧切片回退内置向量）
  const fallbackQueryVec = embedLocalText(effectiveQueryText)
  let llamaQueryVec: number[] | null = null
  if (input.inference?.embedTexts && scopedChunks.length > 0) {
    const embRes = await input.inference.embedTexts([effectiveQueryText]).catch(() => null)
    const remoteOrLlamaVec = embRes?.vectors?.[0]
    if (
      remoteOrLlamaVec &&
      remoteOrLlamaVec.length > 0 &&
      scopedChunks.some((c) => c.vector.length === remoteOrLlamaVec.length)
    ) {
      llamaQueryVec = remoteOrLlamaVec
    }
  }

  // 2A. BM25 通道
  const bm25Map = scoreBm25(queryTokens, scopedChunks)
  const bm25Ranked = Array.from(bm25Map.entries())
    .sort((a, b) => b[1].score - a[1].score)
    .slice(0, 24)

  // 2B. Vector 通道
  const vectorList = scopedChunks
    .map((c) => {
      const targetQueryVec =
        llamaQueryVec && c.vector.length === llamaQueryVec.length
          ? llamaQueryVec
          : c.vector.length === fallbackQueryVec.length
            ? fallbackQueryVec
            : null
      return {
        chunkId: c.id,
        score: targetQueryVec ? Math.max(0, cosineSimilarity(targetQueryVec, c.vector)) : 0
      }
    })
    .filter((x) => x.score > 0.08)
    .sort((a, b) => b.score - a.score)

  const vectorRankMap = new Map<string, number>()
  vectorList.forEach((item, idx) => vectorRankMap.set(item.chunkId, idx + 1))
  const vectorTop = vectorList.slice(0, 24)

  // 2C. 星图邻接扩展通道（仅当锚点具有有效置信度时才触发扩散，避免噪声节点污染）
  const graphScoreMap = new Map<string, number>()
  if (enableGraphExpansion) {
    const seedNodes: string[] = []
    if (disambiguation.selectedEntityId) seedNodes.push(disambiguation.selectedEntityId)
    if (options.focusNodeId) seedNodes.push(options.focusNodeId)
    // 仅当 BM25 或 Vector 首位超过最小置信度才作为星图扩散起点
    const topBm25 = bm25Ranked[0]
    if (topBm25 && topBm25[1].score >= 0.35) {
      const chunk = scopedChunks.find((c) => c.id === topBm25[0])
      if (chunk) seedNodes.push(`doc:${chunk.docId}`)
    }
    const topVec = vectorTop[0]
    if (topVec && topVec.score >= 0.16) {
      const chunk = scopedChunks.find((c) => c.id === topVec.chunkId)
      if (chunk) seedNodes.push(`doc:${chunk.docId}`)
    }

    if (seedNodes.length > 0) {
      const nodeScores = expandConstellationNeighborhood(
        input.graph,
        Array.from(new Set(seedNodes)),
        2
      )
      for (const c of scopedChunks) {
        let gScore = nodeScores.get(`doc:${c.docId}`) ?? 0
        for (const ent of c.entities) {
          const entScore = nodeScores.get(slugEntityId(ent)) ?? 0
          if (entScore > gScore) gScore = Math.max(gScore, entScore)
        }
        if (focusedDocIds?.has(c.docId)) gScore += 0.25
        if (gScore > 0.08) graphScoreMap.set(c.id, Number(gScore.toFixed(3)))
      }
    }
  }
  const graphRanked = Array.from(graphScoreMap.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 18)

  // 3. RRF 倒数排序融合 (支持由 RagProfile 动态调优 k 与三路权重)
  const rrfK = Math.max(5, activeProfile.rrfK)
  const rrfMap = new Map<string, number>()
  const addRrf = (ids: string[], weight: number) => {
    if (weight <= 0) return
    ids.forEach((id, idx) => {
      const prev = rrfMap.get(id) ?? 0
      rrfMap.set(id, prev + weight / (rrfK + idx + 1))
    })
  }

  addRrf(bm25Ranked.map(([id]) => id), activeProfile.bm25Weight)
  addRrf(vectorTop.map((v) => v.chunkId), activeProfile.vectorWeight)
  addRrf(graphRanked.map(([id]) => id), activeProfile.graphWeight)

  const chunkById = new Map(scopedChunks.map((c) => [c.id, c]))
  const vectorScoreMap = new Map(vectorList.map((v) => [v.chunkId, v.score]))

  const fusedList = Array.from(rrfMap.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, Math.max(topK * 3, 18))
    .map(([id, rrfScore]) => ({
      chunk: chunkById.get(id)!,
      bm25Score: Number((bm25Map.get(id)?.score ?? 0).toFixed(3)),
      vectorScore: Number((vectorScoreMap.get(id) ?? 0).toFixed(3)),
      graphScore: Number((graphScoreMap.get(id) ?? 0).toFixed(3)),
      rrfScore: Number(rrfScore.toFixed(4)),
      matchedTerms: bm25Map.get(id)?.matchedTerms ?? []
    }))
    .filter((x) => Boolean(x.chunk))

  // 4. 重排序 (Rerank)
  let rerankResults: Array<{ rerankScore: number; reasons: string[] }> = []
  let rerankModel = 'local-cross-feature-v1'

  if (enableRerank && fusedList.length > 0) {
    let rerankedDone = false

    // 优先使用内置 llama.cpp Cross-Encoder (bge-reranker-v2-m3 GGUF)
    if (input.inference?.rerankDocuments) {
      const localRerank = await input.inference
        .rerankDocuments(
          effectiveQueryText,
          fusedList.map((f) => f.chunk.content)
        )
        .catch(() => null)
      if (localRerank && localRerank.scores.length === fusedList.length) {
        const selectedLabel = disambiguation.selectedEntityId
          ? disambiguation.candidates.find(
              (c) => c.entityId === disambiguation.selectedEntityId
            )?.label
          : null
        rerankResults = fusedList.map((f, idx) => {
          let s = localRerank.scores[idx]
          const reasons = [`本地 Cross-Encoder (${localRerank.modelId})`]
          const hasSelectedEntity = Boolean(
            selectedLabel && f.chunk.entities.includes(selectedLabel)
          )
          // 仅当切片未包含目标消歧实体且命中排斥词时，补充消歧保护微调
          if (
            disambiguation.selectedEntityId &&
            !hasSelectedEntity &&
            disambiguation.excludedTerms.some(
              (ex) => ex.length >= 3 && f.chunk.content.toLowerCase().includes(ex.toLowerCase())
            )
          ) {
            s = Math.max(0.01, s - 0.12)
            reasons.push('消歧排斥词保护降权')
          }
          return {
            rerankScore: Number(Math.max(0.01, Math.min(0.99, s)).toFixed(3)),
            reasons
          }
        })
        rerankModel = localRerank.modelId
        rerankedDone = true
      }
    }

    // 其次尝试用户配置的外部 Rerank Endpoint（如 TEI / Ollama 服务）
    if (!rerankedDone && input.externalRerankUrl && input.externalRerankModel) {
      try {
        const res = await fetch(input.externalRerankUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: input.externalRerankModel,
            query: effectiveQueryText,
            documents: fusedList.map((f) => f.chunk.content)
          }),
          signal: AbortSignal.timeout(4000)
        })
        if (res.ok) {
          const json = (await res.json()) as {
            results?: Array<{ index: number; relevance_score: number }>
          }
          if (Array.isArray(json.results) && json.results.length === fusedList.length) {
            const byIndex = new Map(json.results.map((r) => [r.index, r.relevance_score]))
            rerankResults = fusedList.map((_, idx) => ({
              rerankScore: Number((byIndex.get(idx) ?? 0.5).toFixed(3)),
              reasons: [`外部模型精排 (${input.externalRerankModel})`]
            }))
            rerankModel = input.externalRerankModel
            rerankedDone = true
          }
        }
      } catch {
        // 外部模型未开启时自动回退至本地多维精排
      }
    }

    if (!rerankedDone) {
      rerankResults = crossFeatureRerank(options.query, disambiguation, fusedList)
    }
  } else {
    rerankResults = fusedList.map((f) => ({
      rerankScore: Number(Math.min(0.99, f.rrfScore * 16).toFixed(3)),
      reasons: ['RRF 融合直出（未启用精排）']
    }))
    rerankModel = 'rrf-only'
  }

  const maxRrf = fusedList.reduce((m, f) => Math.max(m, f.rrfScore), 0.0001)
  const normBaseRrf = Math.max(maxRrf, 0.045)
  const blendAlpha = Math.max(0, Math.min(1, activeProfile.rerankWeight))

  const combined: RagResultItem[] = fusedList.map((item, idx) => {
    const vRank = vectorRankMap.get(item.chunk.id) ?? fusedList.length + 3
    const rawRerank = rerankResults[idx].rerankScore
    const normRrf = item.rrfScore / normBaseRrf
    const finalScore = enableRerank
      ? Number(
          Math.max(
            0.01,
            Math.min(0.99, rawRerank * blendAlpha + normRrf * (1 - blendAlpha))
          ).toFixed(3)
        )
      : rawRerank
    return {
      ...item,
      rerankScore: finalScore,
      rerankReasons: rerankResults[idx].reasons,
      vectorRank: vRank,
      finalRank: 0,
      rankDelta: 0
    }
  })

  combined.sort((a, b) => b.rerankScore - a.rerankScore)

  // 5. 按质量门控（minScore + 证据双校验 + 相对断崖裁剪）、单文档数量上限与 Token 预算组装输出
  const minScore = Math.max(0, options.minScore ?? 0)
  const maxChunksPerDoc =
    options.maxChunksPerDoc && options.maxChunksPerDoc > 0
      ? options.maxChunksPerDoc
      : Infinity
  const topScore = combined[0]?.rerankScore ?? 0

  const finalResults: RagResultItem[] = []
  const perDocCounts = new Map<string, number>()
  let usedTokens = 0
  let filteredLowScore = 0
  let filteredDocCap = 0

  for (let i = 0; i < combined.length; i++) {
    if (finalResults.length >= topK) break
    const item = combined[i]

    // 绝对最低分底线 + 弱信号双校验 + 相对断崖阈值（防止硬凑 topK 引入尾端噪声）
    if (minScore > 0) {
      const floor =
        finalResults.length === 0 ? minScore : Math.max(minScore, topScore * 0.48)
      const lacksEvidence =
        item.bm25Score < 0.25 &&
        item.vectorScore < 0.16 &&
        !disambiguation.selectedEntityId &&
        !options.focusNodeId
      if (item.rerankScore < floor || lacksEvidence) {
        filteredLowScore++
        continue
      }
    }

    // 限制单篇文档在单次返回池中最多占用的切片数，保证多样视角
    const docCount = perDocCounts.get(item.chunk.docId) ?? 0
    if (docCount >= maxChunksPerDoc) {
      filteredDocCap++
      continue
    }

    if (finalResults.length > 0 && usedTokens + item.chunk.tokenCount > tokenBudget) {
      continue
    }

    item.finalRank = finalResults.length + 1
    item.rankDelta = item.vectorRank - item.finalRank
    usedTokens += item.chunk.tokenCount
    perDocCounts.set(item.chunk.docId, docCount + 1)
    finalResults.push(item)
  }

  return {
    query: options.query,
    disambiguation,
    stats: {
      bm25Hits: bm25Ranked.length,
      vectorHits: vectorTop.length,
      graphHits: graphRanked.length,
      fusedCandidates: fusedList.length,
      finalCount: finalResults.length,
      filteredLowScore,
      filteredDocCap,
      assembledTokens: usedTokens,
      tokenBudget,
      latencyMs: Math.max(1, Math.round(performance.now() - start)),
      rerankModel
    },
    results: finalResults
  }
}
