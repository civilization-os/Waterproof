import {
  ChunkRecord,
  Collection,
  ConstellationGraph,
  DocumentRecord,
  RagProfile,
  RecallCaseReport,
  RecallEvalCase,
  RecallEvalSummary
} from './types'
import { LlamaInferenceHooks, runAdvancedRagSearch } from './rag'
import { slugEntityId } from './constellation'

export interface EvaluateInput {
  chunks: ChunkRecord[]
  collections: Collection[]
  graph: ConstellationGraph
  documents: DocumentRecord[]
  ragProfile: RagProfile
  inference?: LlamaInferenceHooks
  externalRerankUrl?: string
  externalRerankModel?: string
}

/**
 * 若调用方未提供自定义测评集，基于当前对 MCP 开放的文档标题与核心实体自动生成基础自检用例。
 */
export function buildAutoEvalCases(
  documents: DocumentRecord[],
  collections: Collection[],
  maxCases = 6
): RecallEvalCase[] {
  const exposedCols = new Set(
    collections.filter((c) => c.mcpExposed).map((c) => c.id)
  )
  const scopedDocs = documents.filter((d) => exposedCols.has(d.collectionId))
  const cases: RecallEvalCase[] = []

  for (const doc of scopedDocs) {
    if (cases.length >= maxCases) break
    const h1 = doc.content.match(/^#\s+(.+)$/m)?.[1]?.trim()
    const ent = doc.entities[0]
    const query = h1
      ? `${h1}${ent ? ` ${ent}` : ''}`
      : `${doc.title.replace(/\.[^.]+$/, '')} ${ent ?? ''}`.trim()
    if (!query) continue
    cases.push({
      query,
      expectedDocPaths: [doc.path],
      expectedKeywords: ent ? [ent] : undefined
    })
  }
  return cases
}

/**
 * 在当前知识库与模型档位下批量执行 RAG 检索，计算 Recall@K、MRR、NDCG@K 与错例诊断。
 */
export async function evaluateRagRecall(
  input: EvaluateInput,
  casesInput?: RecallEvalCase[],
  options?: {
    topK?: number
    mcpExposedOnly?: boolean
    profileOverride?: Partial<RagProfile>
  }
): Promise<RecallEvalSummary> {
  const topK = options?.topK ?? 5
  const mcpExposedOnly = options?.mcpExposedOnly ?? true
  const profileUsed: RagProfile = {
    ...input.ragProfile,
    ...(options?.profileOverride ?? {})
  }

  const cases =
    casesInput && casesInput.length > 0
      ? casesInput
      : buildAutoEvalCases(input.documents, input.collections, 6)

  if (cases.length === 0) {
    return {
      topK,
      totalCases: 0,
      recallAtK: 0,
      mrr: 0,
      ndcgAtK: 0,
      avgKeywordHitRate: 0,
      avgLatencyMs: 0,
      compositeScore: 0,
      profileUsed,
      rerankModel: 'none',
      cases: []
    }
  }

  const reports: RecallCaseReport[] = []
  let rerankModel = 'local-cross-feature-v1'

  for (const c of cases) {
    const expectedNorm = new Set(
      c.expectedDocPaths.map((p) => p.replace(/\\/g, '/').toLowerCase())
    )
    const res = await runAdvancedRagSearch(
      {
        chunks: input.chunks,
        collections: input.collections,
        graph: input.graph,
        externalRerankUrl: input.externalRerankUrl,
        externalRerankModel: input.externalRerankModel,
        inference: input.inference,
        ragProfile: profileUsed
      },
      {
        query: c.query,
        topK,
        selectedEntityId: c.focusEntity ? slugEntityId(c.focusEntity) : null,
        mcpExposedOnly,
        profile: options?.profileOverride
      }
    )

    rerankModel = res.stats.rerankModel

    const topPaths = res.results.map((r) => r.chunk.docPath)
    let firstHitRank: number | null = null
    let dcg = 0
    const seenHitDocs = new Set<string>()

    res.results.forEach((r, idx) => {
      const pLower = r.chunk.docPath.toLowerCase()
      const matched = expectedNorm.has(pLower)
      if (matched) {
        if (firstHitRank === null) firstHitRank = idx + 1
        if (!seenHitDocs.has(pLower)) {
          seenHitDocs.add(pLower)
          dcg += 1 / Math.log2(idx + 2)
        }
      }
    })

    const idealHits = Math.min(topK, Math.max(1, expectedNorm.size))
    let idcg = 0
    for (let i = 0; i < idealHits; i++) {
      idcg += 1 / Math.log2(i + 2)
    }
    const ndcgAtK = idcg > 0 ? Number((dcg / idcg).toFixed(4)) : 0
    const hitAtK = firstHitRank !== null
    const reciprocalRank = firstHitRank !== null ? Number((1 / firstHitRank).toFixed(4)) : 0

    let keywordHitRate = 1
    if (c.expectedKeywords && c.expectedKeywords.length > 0) {
      const combinedText = res.results
        .map((r) => r.chunk.content)
        .join('\n')
        .toLowerCase()
      const hits = c.expectedKeywords.filter((kw) =>
        combinedText.includes(kw.toLowerCase())
      ).length
      keywordHitRate = Number((hits / c.expectedKeywords.length).toFixed(4))
    }

    let diagnosis: RecallCaseReport['diagnosis'] = 'ok'
    if (!hitAtK) {
      // 检查是否落在宽泛 Top-15 内（说明被 Rerank 或权重压到 K 之外）
      const wide = await runAdvancedRagSearch(
        {
          chunks: input.chunks,
          collections: input.collections,
          graph: input.graph,
          inference: input.inference,
          ragProfile: profileUsed
        },
        {
          query: c.query,
          topK: 15,
          selectedEntityId: c.focusEntity ? slugEntityId(c.focusEntity) : null,
          mcpExposedOnly,
          profile: options?.profileOverride
        }
      )
      const inWide = wide.results.some((r) =>
        expectedNorm.has(r.chunk.docPath.toLowerCase())
      )
      diagnosis = inWide ? 'demoted_below_k' : 'missed_all'
    } else if (keywordHitRate < 0.5) {
      diagnosis = 'keyword_missed'
    }

    const disambigLabel =
      res.disambiguation.candidates.find(
        (cand) => cand.entityId === res.disambiguation.selectedEntityId
      )?.label ?? null

    reports.push({
      query: c.query,
      expectedDocPaths: c.expectedDocPaths,
      hitAtK,
      firstHitRank,
      reciprocalRank,
      ndcgAtK,
      keywordHitRate,
      latencyMs: res.stats.latencyMs,
      topMatchedPaths: topPaths,
      disambiguatedEntity: disambigLabel,
      diagnosis
    })
  }

  const n = reports.length
  const recallAtK = Number((reports.filter((r) => r.hitAtK).length / n).toFixed(4))
  const mrr = Number((reports.reduce((s, r) => s + r.reciprocalRank, 0) / n).toFixed(4))
  const ndcgAtK = Number((reports.reduce((s, r) => s + r.ndcgAtK, 0) / n).toFixed(4))
  const avgKeywordHitRate = Number(
    (reports.reduce((s, r) => s + r.keywordHitRate, 0) / n).toFixed(4)
  )
  const avgLatencyMs = Math.round(
    reports.reduce((s, r) => s + r.latencyMs, 0) / n
  )
  const compositeScore = Number(
    (mrr * 0.45 + recallAtK * 0.35 + ndcgAtK * 0.15 + avgKeywordHitRate * 0.05).toFixed(4)
  )

  return {
    topK,
    totalCases: n,
    recallAtK,
    mrr,
    ndcgAtK,
    avgKeywordHitRate,
    avgLatencyMs,
    compositeScore,
    profileUsed,
    rerankModel,
    cases: reports
  }
}

export interface OptimizeResult {
  baseline: RecallEvalSummary
  best: RecallEvalSummary
  improved: boolean
  scoreDelta: number
  triedProfiles: Array<{
    name: string
    compositeScore: number
    recallAtK: number
    mrr: number
  }>
}

/**
 * 在给定测评集上对多组融合与精排参数配置进行寻优搜索，选出综合得分最高的参数方案。
 */
export async function searchOptimalRagProfile(
  input: EvaluateInput,
  cases: RecallEvalCase[],
  options?: {
    topK?: number
    extraCandidates?: Array<{ name: string; patch: Partial<RagProfile> }>
  }
): Promise<OptimizeResult> {
  const topK = options?.topK ?? 5
  const baseline = await evaluateRagRecall(input, cases, { topK })

  const candidateSpecs: Array<{ name: string; patch: Partial<RagProfile> }> = [
    { name: 'current-baseline', patch: {} },
    {
      name: 'semantic-rerank-heavy',
      patch: { bm25Weight: 0.7, vectorWeight: 1.3, graphWeight: 0.6, rrfK: 40, rerankWeight: 0.92 }
    },
    {
      name: 'lexical-precision',
      patch: { bm25Weight: 1.4, vectorWeight: 0.85, graphWeight: 0.5, rrfK: 45, rerankWeight: 0.85 }
    },
    {
      name: 'graph-context-boost',
      patch: { bm25Weight: 0.9, vectorWeight: 1.0, graphWeight: 1.25, rrfK: 50, rerankWeight: 0.82 }
    },
    {
      name: 'balanced-rrf-smooth',
      patch: { bm25Weight: 1.0, vectorWeight: 1.0, graphWeight: 0.8, rrfK: 60, rerankWeight: 0.75 }
    },
    ...(options?.extraCandidates ?? [])
  ]

  let best = baseline
  const triedProfiles: OptimizeResult['triedProfiles'] = []

  for (const spec of candidateSpecs) {
    const evalRes =
      spec.name === 'current-baseline'
        ? baseline
        : await evaluateRagRecall(input, cases, {
            topK,
            profileOverride: { ...spec.patch, note: `自动寻优策略: ${spec.name}` }
          })

    triedProfiles.push({
      name: spec.name,
      compositeScore: evalRes.compositeScore,
      recallAtK: evalRes.recallAtK,
      mrr: evalRes.mrr
    })

    if (
      evalRes.compositeScore > best.compositeScore ||
      (evalRes.compositeScore === best.compositeScore && evalRes.mrr > best.mrr)
    ) {
      best = evalRes
    }
  }

  return {
    baseline,
    best,
    improved: best.compositeScore > baseline.compositeScore,
    scoreDelta: Number((best.compositeScore - baseline.compositeScore).toFixed(4)),
    triedProfiles
  }
}
