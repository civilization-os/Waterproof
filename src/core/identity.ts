import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { UserIdentity } from './types'

interface PersistedIdentityFile extends UserIdentity {
  version: number
  privateKeyPem: string
}

const AVATAR_PALETTE = [
  '#7C8CFF',
  '#34D399',
  '#F59E0B',
  '#EC4899',
  '#38BDF8',
  '#A78BFA',
  '#FB7185',
  '#2DD4BF'
]

function pickDefaultDisplayName(): string {
  try {
    const u = os.userInfo().username?.trim()
    if (u) return u
  } catch {
    // 忽略受限环境
  }
  const host = os.hostname()?.trim()
  return host || 'Waterproof User'
}

function computeMemberId(publicKeyPem: string): string {
  const hash = crypto.createHash('sha256').update(publicKeyPem).digest('hex')
  return `wp_${hash.slice(0, 16)}`
}

function pickColorFromId(id: string): string {
  let acc = 0
  for (let i = 0; i < id.length; i++) {
    acc = (acc * 31 + id.charCodeAt(i)) >>> 0
  }
  return AVATAR_PALETTE[acc % AVATAR_PALETTE.length]
}

function writeJsonAtomic(filePath: string, data: unknown, mode?: number): void {
  const tmpPath = `${filePath}.tmp`
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), { encoding: 'utf-8', mode })
  fs.renameSync(tmpPath, filePath)
}

/**
 * 本地零注册 Ed25519 设备身份管理器：
 * 首次启动自动生成非对称密钥对并持久化在 `<dataDir>/identity.json`，
 * 公钥摘要作为全局唯一成员 ID，私钥仅驻留主进程用于后续局域网协同请求签名。
 */
export class IdentityManager {
  private readonly identityFilePath: string
  private record: PersistedIdentityFile

  constructor(dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true })
    this.identityFilePath = path.join(dataDir, 'identity.json')
    this.record = this.loadOrCreate()
  }

  private loadOrCreate(): PersistedIdentityFile {
    if (fs.existsSync(this.identityFilePath)) {
      try {
        const raw = fs.readFileSync(this.identityFilePath, 'utf-8')
        const parsed = JSON.parse(raw) as Partial<PersistedIdentityFile>
        if (parsed.publicKeyPem && parsed.privateKeyPem && parsed.id) {
          return {
            version: parsed.version ?? 1,
            id: parsed.id,
            publicKeyPem: parsed.publicKeyPem,
            privateKeyPem: parsed.privateKeyPem,
            displayName: parsed.displayName?.trim() || pickDefaultDisplayName(),
            avatarColor: parsed.avatarColor || pickColorFromId(parsed.id),
            createdAt: parsed.createdAt || new Date().toISOString(),
            updatedAt: parsed.updatedAt || new Date().toISOString()
          }
        }
      } catch {
        // 文件损坏时重新生成身份
      }
    }

    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519', {
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
    })
    const id = computeMemberId(publicKey)
    const now = new Date().toISOString()
    const created: PersistedIdentityFile = {
      version: 1,
      id,
      publicKeyPem: publicKey,
      privateKeyPem: privateKey,
      displayName: pickDefaultDisplayName(),
      avatarColor: pickColorFromId(id),
      createdAt: now,
      updatedAt: now
    }
    writeJsonAtomic(this.identityFilePath, created, 0o600)
    return created
  }

  public getPublicIdentity(): UserIdentity {
    return {
      id: this.record.id,
      publicKeyPem: this.record.publicKeyPem,
      displayName: this.record.displayName,
      avatarColor: this.record.avatarColor,
      createdAt: this.record.createdAt,
      updatedAt: this.record.updatedAt
    }
  }

  public updateProfile(patch: { displayName?: string; avatarColor?: string }): UserIdentity {
    const nextName = patch.displayName?.trim()
    if (nextName) {
      this.record.displayName = nextName.slice(0, 48)
    }
    if (patch.avatarColor && /^#[0-9a-fA-F]{6}$/.test(patch.avatarColor.trim())) {
      this.record.avatarColor = patch.avatarColor.trim()
    }
    this.record.updatedAt = new Date().toISOString()
    writeJsonAtomic(this.identityFilePath, this.record, 0o600)
    return this.getPublicIdentity()
  }

  /**
   * 对协同请求负载执行 Ed25519 签名（供 Phase 2 局域网协同协议鉴权使用）。
   */
  public signPayload(payload: string): string {
    const sig = crypto.sign(null, Buffer.from(payload, 'utf-8'), this.record.privateKeyPem)
    return sig.toString('base64')
  }

  /**
   * 校验远端成员请求签名是否与其声明的公钥匹配。
   */
  public static verifyPayload(
    payload: string,
    signatureBase64: string,
    publicKeyPem: string
  ): boolean {
    try {
      return crypto.verify(
        null,
        Buffer.from(payload, 'utf-8'),
        publicKeyPem,
        Buffer.from(signatureBase64, 'base64')
      )
    } catch {
      return false
    }
  }
}
