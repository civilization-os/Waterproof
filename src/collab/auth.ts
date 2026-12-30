import crypto from 'node:crypto'
import type http from 'node:http'
import { IdentityManager } from '../core/identity'

const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000

export interface VerifiedActor {
  memberId: string
  publicKeyPem: string
}

function sha256Hex(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf-8').digest('hex')
}

export function deriveMemberIdFromPem(publicKeyPem: string): string {
  return `wp_${sha256Hex(publicKeyPem).slice(0, 16)}`
}

function buildCanonicalPayload(
  method: string,
  pathname: string,
  timestamp: string,
  nonce: string,
  bodyText: string
): string {
  return `${method.toUpperCase()}\n${pathname}\n${timestamp}\n${nonce}\n${sha256Hex(bodyText)}`
}

/**
 * 使用本机 Ed25519 私钥为发往项目组 Host 的协同请求生成防重放签名头。
 */
export function buildSignedHeaders(
  identityManager: IdentityManager,
  method: string,
  pathname: string,
  bodyText = ''
): Record<string, string> {
  const identity = identityManager.getPublicIdentity()
  const timestamp = String(Date.now())
  const nonce = crypto.randomBytes(12).toString('hex')
  const canonical = buildCanonicalPayload(method, pathname, timestamp, nonce, bodyText)
  const signature = identityManager.signPayload(canonical)
  return {
    'x-wp-member-id': identity.id,
    'x-wp-public-key': Buffer.from(identity.publicKeyPem, 'utf-8').toString('base64'),
    'x-wp-timestamp': timestamp,
    'x-wp-nonce': nonce,
    'x-wp-signature': signature
  }
}

/**
 * Host 端校验请求签名与公钥指纹绑定关系（支持 5 分钟内防重放时间窗）。
 */
export function verifySignedRequest(
  headers: http.IncomingHttpHeaders,
  method: string,
  pathname: string,
  bodyText = ''
): { ok: true; actor: VerifiedActor } | { ok: false; error: string } {
  const memberId = String(headers['x-wp-member-id'] ?? '').trim()
  const pubKeyB64 = String(headers['x-wp-public-key'] ?? '').trim()
  const timestamp = String(headers['x-wp-timestamp'] ?? '').trim()
  const nonce = String(headers['x-wp-nonce'] ?? '').trim()
  const signature = String(headers['x-wp-signature'] ?? '').trim()

  if (!memberId || !pubKeyB64 || !timestamp || !nonce || !signature) {
    return { ok: false, error: 'Missing Ed25519 authentication headers' }
  }

  const tsNum = Number(timestamp)
  if (!Number.isFinite(tsNum) || Math.abs(Date.now() - tsNum) > MAX_CLOCK_SKEW_MS) {
    return { ok: false, error: 'Request timestamp expired or clock skew exceeded 5 minutes' }
  }

  let publicKeyPem = ''
  try {
    publicKeyPem = Buffer.from(pubKeyB64, 'base64').toString('utf-8')
  } catch {
    return { ok: false, error: 'Malformed public key header' }
  }

  if (deriveMemberIdFromPem(publicKeyPem) !== memberId) {
    return { ok: false, error: 'Member ID does not match public key fingerprint' }
  }

  const canonical = buildCanonicalPayload(method, pathname, timestamp, nonce, bodyText)
  if (!IdentityManager.verifyPayload(canonical, signature, publicKeyPem)) {
    return { ok: false, error: 'Invalid Ed25519 signature' }
  }

  return {
    ok: true,
    actor: {
      memberId,
      publicKeyPem
    }
  }
}
