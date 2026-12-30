export interface DiffLine {
  kind: 'context' | 'add' | 'del'
  oldLine?: number
  newLine?: number
  text: string
}

/**
 * 零外部依赖的行级 LCS Diff 计算器，用于内容变更请求（Content PR）的增删行对比。
 * 针对超大文档自动做安全回退，避免前端或主进程卡顿。
 */
export function computeLineDiff(beforeText: string, afterText: string): DiffLine[] {
  const oldLines = beforeText === '' ? [] : beforeText.replace(/\r\n/g, '\n').split('\n')
  const newLines = afterText === '' ? [] : afterText.replace(/\r\n/g, '\n').split('\n')

  if (oldLines.length === 0 && newLines.length === 0) return []
  if (oldLines.length === 0) {
    return newLines.map((text, idx) => ({ kind: 'add', newLine: idx + 1, text }))
  }
  if (newLines.length === 0) {
    return oldLines.map((text, idx) => ({ kind: 'del', oldLine: idx + 1, text }))
  }

  // 先裁掉公共前后缀，大幅缩减 DP 矩阵规模
  let prefix = 0
  const minLen = Math.min(oldLines.length, newLines.length)
  while (prefix < minLen && oldLines[prefix] === newLines[prefix]) {
    prefix++
  }

  let suffix = 0
  while (
    suffix < minLen - prefix &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) {
    suffix++
  }

  const result: DiffLine[] = []
  for (let i = 0; i < prefix; i++) {
    result.push({ kind: 'context', oldLine: i + 1, newLine: i + 1, text: oldLines[i] })
  }

  const midOld = oldLines.slice(prefix, oldLines.length - suffix)
  const midNew = newLines.slice(prefix, newLines.length - suffix)
  const m = midOld.length
  const n = midNew.length

  // 超大差异块安全兜底（防止极端大文件内存暴涨）
  if (m * n > 900_000) {
    for (let i = 0; i < m; i++) {
      result.push({ kind: 'del', oldLine: prefix + i + 1, text: midOld[i] })
    }
    for (let j = 0; j < n; j++) {
      result.push({ kind: 'add', newLine: prefix + j + 1, text: midNew[j] })
    }
  } else {
    const dp = new Uint32Array((m + 1) * (n + 1))
    const stride = n + 1
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        if (midOld[i] === midNew[j]) {
          dp[i * stride + j] = dp[(i + 1) * stride + (j + 1)] + 1
        } else {
          const down = dp[(i + 1) * stride + j]
          const right = dp[i * stride + (j + 1)]
          dp[i * stride + j] = down >= right ? down : right
        }
      }
    }

    let i = 0
    let j = 0
    while (i < m && j < n) {
      if (midOld[i] === midNew[j]) {
        result.push({
          kind: 'context',
          oldLine: prefix + i + 1,
          newLine: prefix + j + 1,
          text: midOld[i]
        })
        i++
        j++
      } else if (dp[(i + 1) * stride + j] >= dp[i * stride + (j + 1)]) {
        result.push({ kind: 'del', oldLine: prefix + i + 1, text: midOld[i] })
        i++
      } else {
        result.push({ kind: 'add', newLine: prefix + j + 1, text: midNew[j] })
        j++
      }
    }
    while (i < m) {
      result.push({ kind: 'del', oldLine: prefix + i + 1, text: midOld[i] })
      i++
    }
    while (j < n) {
      result.push({ kind: 'add', newLine: prefix + j + 1, text: midNew[j] })
      j++
    }
  }

  for (let k = 0; k < suffix; k++) {
    const oldIdx = oldLines.length - suffix + k
    const newIdx = newLines.length - suffix + k
    result.push({
      kind: 'context',
      oldLine: oldIdx + 1,
      newLine: newIdx + 1,
      text: oldLines[oldIdx]
    })
  }

  return result
}

export function summarizeDiffStats(lines: DiffLine[]): { added: number; removed: number } {
  let added = 0
  let removed = 0
  for (const l of lines) {
    if (l.kind === 'add') added++
    else if (l.kind === 'del') removed++
  }
  return { added, removed }
}
