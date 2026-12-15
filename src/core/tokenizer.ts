const STOP_WORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'with', 'is', 'are',
  'was', 'were', 'be', 'as', 'at', 'by', 'from', 'that', 'this', 'it', 'if', 'not',
  '的', '了', '在', '是', '和', '与', '及', '或', '将', '对', '把', '由', '按', '中',
  '个', '种', '等', '这', '那', '怎么', '如何', '什么', '为什么', '可以', '需要', '进行'
])

/**
 * 判断字符是否为 CJK 汉字。
 */
function isCjk(ch: string): boolean {
  const code = ch.charCodeAt(0)
  return code >= 0x4e00 && code <= 0x9fff
}

/**
 * 将英文驼峰/下划线标识符拆分为小写词元，并对中文连续片段生成字 + 二元词组 (bigrams)。
 * 既保留完整标识符（如 `refresh_token`），也保留子词（`refresh`、`token`），兼顾精确检索与语义召回。
 */
export function tokenize(text: string): string[] {
  if (!text) return []
  const tokens: string[] = []
  const lower = text.toLowerCase()

  // 1. 提取英文/数字/下划线/连字符词元
  const asciiMatches = lower.match(/[a-z0-9][a-z0-9_.-]{1,}/g)
  if (asciiMatches) {
    for (const raw of asciiMatches) {
      const clean = raw.replace(/^[._-]+|[._-]+$/g, '')
      if (!clean || STOP_WORDS.has(clean)) continue
      tokens.push(clean)

      // 拆分 snake_case / kebab-case / dot.case
      const parts = clean.split(/[._-]+/).filter((p) => p.length >= 2 && !STOP_WORDS.has(p))
      if (parts.length > 1) {
        for (const p of parts) tokens.push(p)
      }
    }
  }

  // 保留原始文本中的 camelCase 子词拆分
  const camelMatches = text.match(/[A-Za-z][a-z]+|[A-Z]{2,}(?=[A-Z][a-z]|\b)/g)
  if (camelMatches) {
    for (const part of camelMatches) {
      const p = part.toLowerCase()
      if (p.length >= 2 && !STOP_WORDS.has(p)) {
        tokens.push(p)
      }
    }
  }

  // 2. 提取连续中文字符：1~2 字保留单字，3 字及以上生成二元/三元词组，避免单字虚词污染 BM25
  let cjkRun = ''
  const flushCjkRun = () => {
    if (!cjkRun) return
    const chars = Array.from(cjkRun)
    for (let i = 0; i < chars.length; i++) {
      if (chars.length <= 2) {
        const unigram = chars[i]
        if (!STOP_WORDS.has(unigram)) {
          tokens.push(unigram)
        }
      }
      if (i + 1 < chars.length) {
        const bigram = chars[i] + chars[i + 1]
        if (!STOP_WORDS.has(bigram)) {
          tokens.push(bigram)
        }
      }
      if (i + 2 < chars.length) {
        tokens.push(chars[i] + chars[i + 1] + chars[i + 2])
      }
    }
    cjkRun = ''
  }

  for (const ch of lower) {
    if (isCjk(ch)) {
      cjkRun += ch
    } else {
      flushCjkRun()
    }
  }
  flushCjkRun()

  return tokens
}

/**
 * 估算文本 Token 数量（英文约 4 字符 1 token，中文约 1.5 字符 1 token）。
 */
export function estimateTokens(text: string): number {
  if (!text) return 0
  let cjkCount = 0
  for (const ch of text) {
    if (isCjk(ch)) cjkCount++
  }
  const otherCount = text.length - cjkCount
  return Math.max(1, Math.ceil(cjkCount * 0.7 + otherCount * 0.28))
}
