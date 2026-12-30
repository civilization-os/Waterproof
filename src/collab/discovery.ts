import dgram from 'node:dgram'
import os from 'node:os'
import type { DiscoveredProjectBeacon } from '../core/types'

const BEACON_MAGIC = 'WATERPROOF_LAN_BEACON_V1'
const PROBE_MAGIC = 'WATERPROOF_LAN_PROBE_V1'
const STALE_TTL_MS = 16_000

interface BeaconPacket {
  magic: typeof BEACON_MAGIC
  hostMemberId: string
  projects: DiscoveredProjectBeacon[]
}

interface ProbePacket {
  magic: typeof PROBE_MAGIC
  senderId: string
}

export interface LanDiscoveryOptions {
  port?: number
  broadcastIntervalMs?: number
  getSelfMemberId: () => string
  getHostedBeacons: () => DiscoveredProjectBeacon[]
  isAlreadyJoined?: (workspaceId: string) => boolean
  onDiscoveredChanged?: (beacons: DiscoveredProjectBeacon[]) => void
}

function computeBroadcastAddresses(): string[] {
  const targets = new Set<string>(['255.255.255.255'])
  const ifaces = os.networkInterfaces()
  for (const entries of Object.values(ifaces)) {
    if (!entries) continue
    for (const info of entries) {
      if (info.family !== 'IPv4' || info.internal || !info.address || !info.netmask) continue
      const ipParts = info.address.split('.').map(Number)
      const maskParts = info.netmask.split('.').map(Number)
      if (ipParts.length !== 4 || maskParts.length !== 4) continue
      const bcast = ipParts.map((oct, i) => (oct | (~maskParts[i] & 255)) & 255).join('.')
      targets.add(bcast)
    }
  }
  return Array.from(targets)
}

/**
 * 零原生依赖的局域网 UDP 广播服务发现器：
 * - 周期性向同网段广播本机设为「局域网可搜」的项目组信标
 * - 支持主动发送 Probe 探测包，唤醒在线同事端即时回传项目列表
 * - 自动过滤本机自身信标并清理 16 秒超时的离线节点
 */
export class LanDiscoveryService {
  private socket: dgram.Socket | null = null
  private broadcastTimer: NodeJS.Timeout | null = null
  private pruneTimer: NodeJS.Timeout | null = null
  private peers = new Map<string, DiscoveredProjectBeacon>()
  private readonly port: number
  private readonly intervalMs: number
  private active = false

  constructor(private readonly options: LanDiscoveryOptions) {
    this.port = options.port ?? 41234
    this.intervalMs = options.broadcastIntervalMs ?? 4000
  }

  public isActive(): boolean {
    return this.active
  }

  public getPort(): number {
    return this.port
  }

  public async start(): Promise<boolean> {
    if (this.socket) return this.active
    try {
      const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true })
      this.socket = sock

      sock.on('error', () => {
        // 受限网卡或防火墙下静默降级，不影响跨网段直连与主流程
        this.active = false
      })

      sock.on('message', (msg, rinfo) => {
        this.handleDatagram(msg, rinfo)
      })

      await new Promise<void>((resolve, reject) => {
        sock.once('error', reject)
        sock.bind(this.port, () => {
          sock.off('error', reject)
          try {
            sock.setBroadcast(true)
          } catch {
            // 忽略不支持广播的虚拟网卡
          }
          resolve()
        })
      })

      this.active = true
      this.broadcastBeacons()
      this.sendProbe()

      this.broadcastTimer = setInterval(() => {
        this.broadcastBeacons()
      }, this.intervalMs)

      this.pruneTimer = setInterval(() => {
        this.pruneStalePeers()
      }, 5000)

      return true
    } catch {
      this.active = false
      this.stop()
      return false
    }
  }

  public stop(): void {
    this.active = false
    if (this.broadcastTimer) {
      clearInterval(this.broadcastTimer)
      this.broadcastTimer = null
    }
    if (this.pruneTimer) {
      clearInterval(this.pruneTimer)
      this.pruneTimer = null
    }
    if (this.socket) {
      try {
        this.socket.close()
      } catch {
        // 忽略关闭异常
      }
      this.socket = null
    }
  }

  public listDiscovered(): DiscoveredProjectBeacon[] {
    this.pruneStalePeers(false)
    return Array.from(this.peers.values())
      .map((b) => ({
        ...b,
        alreadyJoined: this.options.isAlreadyJoined?.(b.workspaceId) ?? false
      }))
      .sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt))
  }

  public refreshNow(): DiscoveredProjectBeacon[] {
    this.sendProbe()
    this.broadcastBeacons()
    return this.listDiscovered()
  }

  public broadcastBeacons(unicastTarget?: { address: string; port: number }): void {
    if (!this.socket || !this.active) return
    const projects = this.options.getHostedBeacons()
    if (projects.length === 0) return

    const packet: BeaconPacket = {
      magic: BEACON_MAGIC,
      hostMemberId: this.options.getSelfMemberId(),
      projects
    }
    const buf = Buffer.from(JSON.stringify(packet), 'utf-8')
    if (buf.length > 60_000) return

    if (unicastTarget) {
      this.socket.send(buf, unicastTarget.port, unicastTarget.address, () => {})
      return
    }

    for (const addr of computeBroadcastAddresses()) {
      this.socket.send(buf, this.port, addr, () => {})
    }
  }

  public sendProbe(): void {
    if (!this.socket || !this.active) return
    const packet: ProbePacket = {
      magic: PROBE_MAGIC,
      senderId: this.options.getSelfMemberId()
    }
    const buf = Buffer.from(JSON.stringify(packet), 'utf-8')
    for (const addr of computeBroadcastAddresses()) {
      this.socket.send(buf, this.port, addr, () => {})
    }
  }

  private handleDatagram(msg: Buffer, rinfo: dgram.RemoteInfo): void {
    let parsed: BeaconPacket | ProbePacket
    try {
      parsed = JSON.parse(msg.toString('utf-8')) as BeaconPacket | ProbePacket
    } catch {
      return
    }

    const selfId = this.options.getSelfMemberId()

    if (parsed.magic === PROBE_MAGIC) {
      if (parsed.senderId !== selfId) {
        this.broadcastBeacons({ address: rinfo.address, port: rinfo.port })
      }
      return
    }

    if (parsed.magic !== BEACON_MAGIC || !Array.isArray(parsed.projects)) return
    if (parsed.hostMemberId === selfId) return

    const now = new Date().toISOString()
    let changed = false

    for (const raw of parsed.projects) {
      if (!raw || !raw.workspaceId || !raw.name) continue
      // 若广播源携带 127.0.0.1 或内网未知地址，使用 UDP 来源 IP 兜底修正 hostUrl
      let resolvedHostUrl = raw.hostUrl
      try {
        const u = new URL(raw.hostUrl)
        if (u.hostname === '127.0.0.1' || u.hostname === '0.0.0.0') {
          u.hostname = rinfo.address
          resolvedHostUrl = u.origin
        }
      } catch {
        resolvedHostUrl = `http://${rinfo.address}:3345`
      }

      const key = `${raw.hostMemberId}:${raw.workspaceId}`
      const next: DiscoveredProjectBeacon = {
        ...raw,
        hostUrl: resolvedHostUrl,
        lastSeenAt: now,
        source: 'lan'
      }
      const prev = this.peers.get(key)
      this.peers.set(key, next)
      if (
        !prev ||
        prev.revision !== next.revision ||
        prev.memberCount !== next.memberCount ||
        prev.docCount !== next.docCount ||
        prev.name !== next.name ||
        prev.joinPolicy !== next.joinPolicy
      ) {
        changed = true
      }
    }

    if (changed) {
      this.options.onDiscoveredChanged?.(this.listDiscovered())
    }
  }

  private pruneStalePeers(emit = true): void {
    const cutoff = Date.now() - STALE_TTL_MS
    let removed = false
    for (const [key, beacon] of this.peers.entries()) {
      const ts = Date.parse(beacon.lastSeenAt)
      if (!Number.isFinite(ts) || ts < cutoff) {
        this.peers.delete(key)
        removed = true
      }
    }
    if (removed && emit) {
      this.options.onDiscoveredChanged?.(this.listDiscovered())
    }
  }
}
