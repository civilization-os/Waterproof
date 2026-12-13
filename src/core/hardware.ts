import { execFile } from 'node:child_process'
import os from 'node:os'
import { promisify } from 'node:util'
import { GpuInfo, ResolvedModelTierId, SystemHardwareProfile } from './types'

const execFileAsync = promisify(execFile)

function inferVendor(name: string): GpuInfo['vendor'] {
  const lower = name.toLowerCase()
  if (lower.includes('nvidia') || lower.includes('geforce') || lower.includes('rtx') || lower.includes('gtx')) {
    return 'nvidia'
  }
  if (lower.includes('amd') || lower.includes('radeon')) return 'amd'
  if (lower.includes('intel') || lower.includes('arc') || lower.includes('iris') || lower.includes('uhd')) {
    return 'intel'
  }
  if (lower.includes('apple')) return 'apple'
  return 'unknown'
}

async function queryNvidiaSmiGpus(): Promise<GpuInfo[]> {
  try {
    const { stdout } = await execFileAsync(
      'nvidia-smi',
      ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits'],
      { timeout: 3000 }
    )
    const lines = stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
    const result: GpuInfo[] = []
    for (const line of lines) {
      const parts = line.split(',').map((p) => p.trim())
      if (parts.length >= 2) {
        const vramMB = Number.parseInt(parts[1], 10) || 0
        result.push({ name: parts[0], vramMB, vendor: 'nvidia' })
      }
    }
    return result
  } catch {
    return []
  }
}

async function queryWindowsWmiGpus(): Promise<GpuInfo[]> {
  if (process.platform !== 'win32') return []
  try {
    const { stdout } = await execFileAsync(
      'powershell',
      [
        '-NoProfile',
        '-Command',
        'Get-CimInstance Win32_VideoController | Select-Object Name, AdapterRAM | ConvertTo-Json -Compress'
      ],
      { timeout: 4000 }
    )
    const parsed = JSON.parse(stdout.trim() || '[]') as
      | { Name?: string; AdapterRAM?: number }
      | Array<{ Name?: string; AdapterRAM?: number }>
    const items = Array.isArray(parsed) ? parsed : [parsed]
    return items
      .filter((x) => x && x.Name)
      .map((x) => ({
        name: x.Name!,
        vramMB: x.AdapterRAM ? Math.round(x.AdapterRAM / (1024 * 1024)) : 0,
        vendor: inferVendor(x.Name!)
      }))
  } catch {
    return []
  }
}

/**
 * 探测本机 CPU、内存与显卡真实显存，并自动给出最合适的本地模型档位建议。
 */
export async function detectSystemHardware(
  llamaBackendHint?: 'vulkan' | 'cuda' | 'metal' | 'cpu'
): Promise<SystemHardwareProfile> {
  const cpus = os.cpus()
  const cpuModel = cpus[0]?.model?.trim() || 'Unknown CPU'
  const cpuCores = cpus.length || 4
  const totalRamGB = Number((os.totalmem() / 1024 ** 3).toFixed(1))
  const freeRamGB = Number((os.freemem() / 1024 ** 3).toFixed(1))

  const nvidiaGpus = await queryNvidiaSmiGpus()
  const wmiGpus = await queryWindowsWmiGpus()

  // 合并 GPU 信息：若 nvidia-smi 返回了精确显存，覆盖 WMI 4GB 截断值
  const merged = new Map<string, GpuInfo>()
  for (const g of wmiGpus) merged.set(g.name.toLowerCase(), g)
  for (const g of nvidiaGpus) merged.set(g.name.toLowerCase(), g)
  const gpus = Array.from(merged.values())

  const maxVramMB = gpus.reduce((max, g) => Math.max(max, g.vramMB), 0)

  let detectedBackend: SystemHardwareProfile['detectedBackend'] =
    llamaBackendHint ?? 'cpu'
  if (!llamaBackendHint) {
    if (process.platform === 'darwin' && process.arch === 'arm64') {
      detectedBackend = 'metal'
    } else if (gpus.some((g) => g.vendor === 'nvidia' || g.vendor === 'amd')) {
      detectedBackend = 'vulkan'
    }
  }

  let recommendedTier: ResolvedModelTierId = 'fallback'
  let reason = ''

  if (totalRamGB >= 24 && maxVramMB >= 7000) {
    recommendedTier = 'pro'
    reason = `检测到 ${totalRamGB} GB 内存与 ${(maxVramMB / 1024).toFixed(1)} GB 独立显存，适合运行高精度 Q8_0 向量/重排与 Qwen2.5-3B`
  } else if (totalRamGB >= 15.5 || maxVramMB >= 3500) {
    recommendedTier = 'balanced'
    reason = `检测到 ${totalRamGB} GB 内存${maxVramMB > 0 ? `及 ${(maxVramMB / 1024).toFixed(1)} GB 显存` : ''}，推荐 Q4_K_M 均衡组合（BGE-M3 + Reranker + Qwen2.5-1.5B）`
  } else if (totalRamGB >= 7.5) {
    recommendedTier = 'eco'
    reason = `检测到 ${totalRamGB} GB 内存，推荐轻量级 bge-small-zh 语义向量 + 零延迟 Cross-Feature 精排`
  } else {
    recommendedTier = 'fallback'
    reason = `当前可用内存较低 (${totalRamGB} GB)，默认启用零体积内置跨语言引擎以保障流畅运行`
  }

  return {
    platform: process.platform,
    arch: process.arch,
    cpuModel,
    cpuCores,
    totalRamGB,
    freeRamGB,
    gpus,
    maxVramMB,
    recommendedTier,
    reason,
    detectedBackend
  }
}
