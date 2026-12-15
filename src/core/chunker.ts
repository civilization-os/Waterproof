import { ChunkRecord, DocumentRecord } from './types'
import { embedLocalText } from './embeddings'
import { estimateTokens } from './tokenizer'

export interface ChunkOptions {
  targetTokens?: number
  overlapLines?: number
}

interface RawSection {
  headingPath: string[]
  startLine: number
  endLine: number
  lines: string[]
}

const KNOWN_ENTITY_PATTERNS: Array<{ pattern: RegExp; canonical: string }> = [
  { pattern: /\brefresh\s*token\b|刷新令牌|单次旋转/i, canonical: 'Refresh Token' },
  { pattern: /\baccess\s*token\b|访问令牌/i, canonical: 'Access Token' },
  { pattern: /\bapi\s*key\b|\bapi\s*token\b|令牌桶|token\s*bucket/i, canonical: 'API Token / 限流令牌' },
  { pattern: /\bcsrf\b|xsrf/i, canonical: 'CSRF Token' },
  { pattern: /\boauth\s*2(?:\.0)?\b/i, canonical: 'OAuth2' },
  { pattern: /\bjwt\b/i, canonical: 'JWT' },
  { pattern: /\bmcp\b|model\s*context\s*protocol/i, canonical: 'MCP 协议' },
  { pattern: /\bstdio\b/i, canonical: 'stdio 传输' },
  { pattern: /\bstreamable\s*http\b|\bsse\b/i, canonical: 'Streamable HTTP' },
  { pattern: /\bbm25\b/i, canonical: 'BM25' },
  { pattern: /\brrf\b|reciprocal\s*rank\s*fusion/i, canonical: 'RRF 融合' },
  { pattern: /\brerank(?:er)?\b|cross-encoder|重排/i, canonical: 'Cross-Encoder 重排序' },
  { pattern: /\bbge-m3\b/i, canonical: 'BGE-M3' },
  { pattern: /\bsingle-?flight\b/i, canonical: 'Single-Flight' },
  { pattern: /\b401\b|unauthorized/i, canonical: '401 无感刷新' },
  { pattern: /\b429\b|rate\s*limit|限流/i, canonical: 'API 限流' },
  { pattern: /\belectron\b|\bipc\b|contextbridge/i, canonical: 'Electron IPC' },
  { pattern: /\bredis\b|会话缓存/i, canonical: 'Redis 会话缓存' }
]

/**
 * 从正文提取 [[wikilink]]、#tag 与技术实体列表。
 */
export function extractEntitiesAndTags(text: string): { entities: string[]; tags: string[] } {
  const entities = new Set<string>()
  const tags = new Set<string>()

  // [[双链]]
  const wikiMatches = text.match(/\[\[([^\]]+)\]\]/g)
  if (wikiMatches) {
    for (const m of wikiMatches) {
      const inner = m.slice(2, -2).split('|')[0].trim()
      if (inner) entities.add(inner)
    }
  }

  // #标签 (避开 Markdown 标题行)
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*#+\s/.test(line)) continue
    const tagMatches = line.match(/(?:^|\s)#([a-zA-Z0-9_\u4e00-\u9fff-]{2,24})/g)
    if (tagMatches) {
      for (const t of tagMatches) {
        tags.add(t.trim().slice(1))
      }
    }
  }

  // 领域实体识别（排除“与 XX 无关”等显式否定免责声明上下文）
  const cleanedForEntityMatch = text.replace(/与[^。.\n]{0,28}无关/g, '')
  for (const { pattern, canonical } of KNOWN_ENTITY_PATTERNS) {
    if (pattern.test(cleanedForEntityMatch)) {
      entities.add(canonical)
    }
  }

  return {
    entities: Array.from(entities),
    tags: Array.from(tags)
  }
}

/**
 * 按 Markdown 标题层级与代码块边界切分文档，避免将代码块截断。
 */
export function chunkDocument(doc: DocumentRecord, options: ChunkOptions = {}): ChunkRecord[] {
  const targetTokens = options.targetTokens ?? 260
  const overlapLines = options.overlapLines ?? 2
  const lines = doc.content.split(/\r?\n/)

  // 1. 先按标题切成结构化小节（同时追踪代码围栏状态）
  const sections: RawSection[] = []
  const headingStack: Array<{ level: number; text: string }> = []
  let currentLines: string[] = []
  let currentStart = 1
  let inCodeFence = false

  const flushSection = (endLine: number) => {
    const joined = currentLines.join('\n').trim()
    if (!joined) return
    sections.push({
      headingPath: headingStack.map((h) => h.text),
      startLine: currentStart,
      endLine,
      lines: [...currentLines]
    })
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const lineNo = i + 1
    if (/^\s*```/.test(line)) {
      inCodeFence = !inCodeFence
    }

    const headingMatch = !inCodeFence ? line.match(/^(#{1,4})\s+(.+)$/) : null
    if (headingMatch) {
      flushSection(lineNo - 1)
      const level = headingMatch[1].length
      const headingText = headingMatch[2].trim()
      while (headingStack.length > 0 && headingStack[headingStack.length - 1].level >= level) {
        headingStack.pop()
      }
      headingStack.push({ level, text: headingText })
      currentLines = [line]
      currentStart = lineNo
    } else {
      if (currentLines.length === 0) currentStart = lineNo
      currentLines.push(line)
    }
  }
  flushSection(lines.length)

  if (sections.length === 0 && doc.content.trim()) {
    sections.push({
      headingPath: [doc.title],
      startLine: 1,
      endLine: lines.length,
      lines
    })
  }

  // 1.5 合并“仅含 Markdown 标题、无正文”的空壳前置小节到下一有效小节，避免污染检索 Top-K
  const isHeadingOnly = (secLines: string[]): boolean => {
    const nonEmpty = secLines.map((l) => l.trim()).filter(Boolean)
    return nonEmpty.length > 0 && nonEmpty.every((l) => /^#{1,6}\s+/.test(l))
  }
  const compactedSections: RawSection[] = []
  let pendingHeadingLines: string[] = []
  let pendingStartLine: number | null = null

  for (let idx = 0; idx < sections.length; idx++) {
    const sec = sections[idx]
    const hasNext = idx < sections.length - 1
    if (isHeadingOnly(sec.lines) && hasNext) {
      if (pendingStartLine === null) pendingStartLine = sec.startLine
      pendingHeadingLines.push(...sec.lines.filter((l) => l.trim().length > 0))
      continue
    }
    if (pendingHeadingLines.length > 0) {
      compactedSections.push({
        headingPath: sec.headingPath,
        startLine: pendingStartLine ?? sec.startLine,
        endLine: sec.endLine,
        lines: [...pendingHeadingLines, '', ...sec.lines]
      })
      pendingHeadingLines = []
      pendingStartLine = null
    } else {
      compactedSections.push(sec)
    }
  }
  if (pendingHeadingLines.length > 0) {
    compactedSections.push({
      headingPath: sections[sections.length - 1]?.headingPath ?? [doc.title],
      startLine: pendingStartLine ?? 1,
      endLine: lines.length,
      lines: pendingHeadingLines
    })
  }

  // 2. 对过长小节按代码块安全边界进行窗口切分
  const chunks: ChunkRecord[] = []
  let chunkIndex = 0

  for (const sec of compactedSections) {
    const secText = sec.lines.join('\n').trim()
    if (estimateTokens(secText) <= targetTokens) {
      const { entities } = extractEntitiesAndTags(secText)
      const embedInput = `${doc.title} ${sec.headingPath.join(' ')}\n${secText}`
      chunks.push({
        id: `${doc.id}#c${chunkIndex}`,
        docId: doc.id,
        collectionId: doc.collectionId,
        docTitle: doc.title,
        docPath: doc.path,
        chunkIndex,
        headingPath: sec.headingPath.length > 0 ? sec.headingPath : [doc.title],
        content: secText,
        tokenCount: estimateTokens(secText),
        startLine: sec.startLine,
        endLine: sec.endLine,
        entities,
        vector: embedLocalText(embedInput)
      })
      chunkIndex++
      continue
    }

    // 超长小节拆分（不在代码块内部截断）
    let buf: string[] = []
    let bufStartLine = sec.startLine
    let bufFence = false

    for (let i = 0; i < sec.lines.length; i++) {
      const l = sec.lines[i]
      if (/^\s*```/.test(l)) bufFence = !bufFence
      buf.push(l)

      const curText = buf.join('\n')
      const isLast = i === sec.lines.length - 1
      if (!bufFence && (estimateTokens(curText) >= targetTokens || isLast)) {
        const trimmed = curText.trim()
        if (trimmed) {
          const { entities } = extractEntitiesAndTags(trimmed)
          const embedInput = `${doc.title} ${sec.headingPath.join(' ')}\n${trimmed}`
          chunks.push({
            id: `${doc.id}#c${chunkIndex}`,
            docId: doc.id,
            collectionId: doc.collectionId,
            docTitle: doc.title,
            docPath: doc.path,
            chunkIndex,
            headingPath: sec.headingPath.length > 0 ? sec.headingPath : [doc.title],
            content: trimmed,
            tokenCount: estimateTokens(trimmed),
            startLine: bufStartLine,
            endLine: sec.startLine + i,
            entities,
            vector: embedLocalText(embedInput)
          })
          chunkIndex++
        }
        if (!isLast) {
          const carry = buf.slice(Math.max(0, buf.length - overlapLines))
          buf = carry
          bufStartLine = Math.max(sec.startLine, sec.startLine + i + 1 - carry.length)
        }
      }
    }
  }

  return chunks
}
