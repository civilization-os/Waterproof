import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  RotateCcw,
  Sparkles,
  FileText,
  Tag,
  Pause,
  Play,
  Shuffle,
  ZoomIn,
  ZoomOut,
  X,
  PanelRightClose,
  PanelRightOpen
} from 'lucide-react'
import type { Collection, ConstellationGraph, ConstellationNode } from '@core/types'

interface ConstellationViewProps {
  graph: ConstellationGraph
  collections: Collection[]
  theme: 'dark' | 'light'
  initialSelectedNodeId?: string | null
  onLaunchRagWithNode: (nodeId: string, label: string) => void
  onOpenDocument: (docId: string) => void
}

interface SimNode extends ConstellationNode {
  x: number
  y: number
  vx: number
  vy: number
  radius: number
  phase: number
  clusterCx: number
  clusterCy: number
}

interface LabelBox {
  x: number
  y: number
  w: number
  h: number
}

const CLUSTER_COLORS_DARK: Record<string, string> = {
  'col-auth': '#7C8CFF',
  'col-rag': '#34D399',
  'col-mcp': '#38BDF8',
  'col-private': '#94A3B8'
}

const CLUSTER_COLORS_LIGHT: Record<string, string> = {
  'col-auth': '#4F46E5',
  'col-rag': '#059669',
  'col-mcp': '#0284C7',
  'col-private': '#64748B'
}

function getClusterColor(
  cluster: string,
  kind: ConstellationNode['kind'],
  theme: 'dark' | 'light'
): string {
  const palette = theme === 'light' ? CLUSTER_COLORS_LIGHT : CLUSTER_COLORS_DARK
  if (palette[cluster]) return palette[cluster]
  return kind === 'entity'
    ? theme === 'light'
      ? '#4F46E5'
      : '#7C8CFF'
    : '#64748B'
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.lineTo(x + w - radius, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius)
  ctx.lineTo(x + w, y + h - radius)
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h)
  ctx.lineTo(x + radius, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius)
  ctx.lineTo(x, y + radius)
  ctx.quadraticCurveTo(x, y, x + radius, y)
  ctx.closePath()
}

function boxesOverlap(a: LabelBox, b: LabelBox, pad = 4): boolean {
  return !(
    a.x + a.w + pad < b.x ||
    b.x + b.w + pad < a.x ||
    a.y + a.h + pad < b.y ||
    b.y + b.h + pad < a.y
  )
}

export const ConstellationView: React.FC<ConstellationViewProps> = ({
  graph,
  collections,
  theme,
  initialSelectedNodeId,
  onLaunchRagWithNode,
  onOpenDocument
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const containerRef = useRef<HTMLDivElement | null>(null)

  const [filterKind, setFilterKind] = useState<'all' | 'entity' | 'document'>('all')
  const [selectedCluster, setSelectedCluster] = useState<string>('all')
  const [inspectorCollapsed, setInspectorCollapsed] = useState(false)
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(
    initialSelectedNodeId ?? null
  )
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null)
  const [physicsPaused, setPhysicsPaused] = useState(false)
  const [spreadScale, setSpreadScale] = useState<'cozy' | 'wide'>('wide')

  // 实时物理模拟与渲染状态全部保存在 ref 中，避免 60fps 帧循环触发 React 重渲染
  const simNodesRef = useRef<SimNode[]>([])
  const transformRef = useRef({ x: 0, y: 0, scale: 0.96 })
  const selectedIdRef = useRef<string | null>(selectedNodeId)
  const inspectorCollapsedRef = useRef(inspectorCollapsed)
  const hoveredIdRef = useRef<string | null>(hoveredNodeId)
  const pausedRef = useRef(physicsPaused)
  const themeRef = useRef(theme)
  const spreadRef = useRef(spreadScale)

  const dragNodeRef = useRef<{
    nodeId: string | null
    moved: boolean
    startScreenX: number
    startScreenY: number
  }>({ nodeId: null, moved: false, startScreenX: 0, startScreenY: 0 })

  const panRef = useRef<{
    active: boolean
    startX: number
    startY: number
    origX: number
    origY: number
    moved: boolean
  }>({ active: false, startX: 0, startY: 0, origX: 0, origY: 0, moved: false })

  useEffect(() => {
    selectedIdRef.current = selectedNodeId
  }, [selectedNodeId])

  useEffect(() => {
    inspectorCollapsedRef.current = inspectorCollapsed
  }, [inspectorCollapsed])

  useEffect(() => {
    hoveredIdRef.current = hoveredNodeId
  }, [hoveredNodeId])

  useEffect(() => {
    pausedRef.current = physicsPaused
  }, [physicsPaused])

  useEffect(() => {
    themeRef.current = theme
  }, [theme])

  useEffect(() => {
    spreadRef.current = spreadScale
  }, [spreadScale])

  const visibleNodes = useMemo(() => {
    return graph.nodes.filter(
      (n) =>
        (filterKind === 'all' || n.kind === filterKind) &&
        (selectedCluster === 'all' || n.cluster === selectedCluster)
    )
  }, [graph.nodes, filterKind, selectedCluster])

  const visibleNodeIds = useMemo(
    () => new Set(visibleNodes.map((n) => n.id)),
    [visibleNodes]
  )

  const visibleEdges = useMemo(() => {
    return graph.edges.filter(
      (e) => visibleNodeIds.has(e.source) && visibleNodeIds.has(e.target)
    )
  }, [graph.edges, visibleNodeIds])

  const visibleEdgesRef = useRef(visibleEdges)
  visibleEdgesRef.current = visibleEdges

  // 初始化或更新物理节点（更大簇距与黄金螺旋初始散开，避免中心扎堆）
  useEffect(() => {
    const prevMap = new Map(simNodesRef.current.map((n) => [n.id, n]))
    const clusterIds = Array.from(new Set(visibleNodes.map((n) => n.cluster)))
    const clusterCenters = new Map<string, { cx: number; cy: number }>()
    clusterIds.forEach((cid, idx) => {
      const angle = (idx / Math.max(1, clusterIds.length)) * Math.PI * 2 - Math.PI / 3
      const dist = clusterIds.length > 1 ? 215 : 0
      clusterCenters.set(cid, {
        cx: Math.cos(angle) * dist,
        cy: Math.sin(angle) * dist
      })
    })

    const clusterCounters = new Map<string, number>()
    const nextNodes: SimNode[] = visibleNodes.map((n, i) => {
      const center = clusterCenters.get(n.cluster) ?? { cx: 0, cy: 0 }
      const existing = prevMap.get(n.id)
      const localIdx = clusterCounters.get(n.cluster) ?? 0
      clusterCounters.set(n.cluster, localIdx + 1)

      const angle = localIdx * 2.39996
      const r = 60 + Math.sqrt(localIdx + 1) * 44
      return {
        ...n,
        x: existing ? existing.x : center.cx + Math.cos(angle) * r,
        y: existing ? existing.y : center.cy + Math.sin(angle) * r,
        vx: existing ? existing.vx : (Math.random() - 0.5) * 1.2,
        vy: existing ? existing.vy : (Math.random() - 0.5) * 1.2,
        radius: n.kind === 'entity' ? Math.min(10.5, 5.4 + n.weight * 0.9) : 6.2,
        phase: existing ? existing.phase : i * 0.73,
        clusterCx: center.cx,
        clusterCy: center.cy
      }
    })

    simNodesRef.current = nextNodes

    if (!selectedIdRef.current && nextNodes.length > 0) {
      const preferred =
        nextNodes.find((n) => n.label === 'Refresh Token') ??
        nextNodes.find((n) => n.kind === 'entity') ??
        nextNodes[0]
      setSelectedNodeId(preferred.id)
    }
  }, [visibleNodes])

  const scatterNodes = () => {
    for (const n of simNodesRef.current) {
      const ang = Math.random() * Math.PI * 2
      const speed = 7 + Math.random() * 9
      n.vx += Math.cos(ang) * speed
      n.vy += Math.sin(ang) * speed
    }
    if (physicsPaused) setPhysicsPaused(false)
  }

  const adjustZoom = (factor: number) => {
    const t = transformRef.current
    const nextScale = Math.max(0.45, Math.min(2.6, t.scale * factor))
    transformRef.current = { ...t, scale: nextScale }
  }

  // 60fps 实时力导向物理 + 星象仪盘面渲染循环
  useEffect(() => {
    const canvas = canvasRef.current
    const container = containerRef.current
    if (!canvas || !container) return

    let rafId = 0
    let width = 800
    let height = 600

    const resize = () => {
      const rect = container.getBoundingClientRect()
      width = rect.width
      height = rect.height
      const dpr = window.devicePixelRatio || 1
      canvas.width = width * dpr
      canvas.height = height * dpr
      canvas.style.width = `${width}px`
      canvas.style.height = `${height}px`
    }
    resize()
    const obs = new ResizeObserver(resize)
    obs.observe(container)

    const tick = (now: number) => {
      const nodes = simNodesRef.current
      const edges = visibleEdgesRef.current
      const nodeMap = new Map(nodes.map((n) => [n.id, n]))
      const draggedId = dragNodeRef.current.nodeId
      const spreadMul = spreadRef.current === 'wide' ? 1.28 : 0.92

      // 1. 实时物理步进（强化近距避让与舒展弹簧距离）
      if (!pausedRef.current && nodes.length > 0) {
        const minComfortableDist = 66 * spreadMul

        for (let i = 0; i < nodes.length; i++) {
          for (let j = i + 1; j < nodes.length; j++) {
            const a = nodes[i]
            const b = nodes[j]
            const dx = b.x - a.x
            const dy = b.y - a.y
            const distSq = Math.max(36, dx * dx + dy * dy)
            if (distSq > 260000) continue
            const dist = Math.sqrt(distSq)

            // 库仑斥力 + 近距软碰撞排斥，防止中心扎堆
            let force = Math.min(4.6, (3400 * spreadMul) / distSq)
            if (dist < minComfortableDist) {
              force += (minComfortableDist - dist) * 0.045
            }
            const fx = (dx / dist) * force
            const fy = (dy / dist) * force
            a.vx -= fx
            a.vy -= fy
            b.vx += fx
            b.vy += fy
          }
        }

        // 连线弹簧引力（适度拉长自然长度，给标签留出安全走廊）
        for (const e of edges) {
          const a = nodeMap.get(e.source)
          const b = nodeMap.get(e.target)
          if (!a || !b) continue
          const dx = b.x - a.x
          const dy = b.y - a.y
          const dist = Math.sqrt(dx * dx + dy * dy) || 1
          const restLen = (e.relation === 'mentions' ? 132 : 158) * spreadMul
          const pull = (dist - restLen) * 0.0095
          const fx = (dx / dist) * pull
          const fy = (dy / dist) * pull
          a.vx += fx
          a.vy += fy
          b.vx -= fx
          b.vy -= fy
        }

        // 聚簇轻归位 + 微呼吸浮动
        for (const n of nodes) {
          if (n.id === draggedId) {
            n.vx = 0
            n.vy = 0
            continue
          }
          const breezeX = Math.sin(now * 0.00072 + n.phase) * 0.035
          const breezeY = Math.cos(now * 0.00065 + n.phase * 1.3) * 0.035
          n.vx += (n.clusterCx * spreadMul - n.x) * 0.0028 + breezeX
          n.vy += (n.clusterCy * spreadMul - n.y) * 0.0028 + breezeY
          n.vx *= 0.86
          n.vy *= 0.86
          n.x += n.vx
          n.y += n.vy
        }
      }

      // 2. 绘制 Canvas 帧（天文星象仪盘面 + 玻璃珠节点 + 碰撞避让标签胶囊）
      const ctx = canvas.getContext('2d')
      if (ctx) {
        const dpr = window.devicePixelRatio || 1
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

        const curTheme = themeRef.current
        const isLight = curTheme === 'light'
        const selId = selectedIdRef.current
        const hovId = hoveredIdRef.current
        const activeFocusId = hovId ?? selId
        const t = transformRef.current

        const activeNeighborIds = new Set<string>()
        if (activeFocusId) {
          activeNeighborIds.add(activeFocusId)
          for (const e of edges) {
            if (e.source === activeFocusId) activeNeighborIds.add(e.target)
            if (e.target === activeFocusId) activeNeighborIds.add(e.source)
          }
        }

        // 背景底色 + 温和径向仪盘光晕
        ctx.fillStyle = isLight ? '#F4F3EE' : '#090A0E'
        ctx.fillRect(0, 0, width, height)

        const cx =
          width / 2 +
          t.x -
          (selId && !inspectorCollapsedRef.current ? 130 : 0)
        const cy = height / 2 + t.y

        const bgGlow = ctx.createRadialGradient(cx, cy, 20, cx, cy, Math.max(width, height) * 0.58)
        if (isLight) {
          bgGlow.addColorStop(0, 'rgba(255, 255, 255, 0.78)')
          bgGlow.addColorStop(1, 'rgba(235, 232, 224, 0.45)')
        } else {
          bgGlow.addColorStop(0, 'rgba(124, 140, 255, 0.05)')
          bgGlow.addColorStop(1, 'rgba(9, 10, 14, 0)')
        }
        ctx.fillStyle = bgGlow
        ctx.fillRect(0, 0, width, height)

        ctx.save()
        ctx.translate(cx, cy)
        ctx.scale(t.scale, t.scale)

        // 天文星象仪十字测绘线与角度刻度盘
        ctx.strokeStyle = isLight ? 'rgba(15, 23, 42, 0.05)' : 'rgba(255, 255, 255, 0.03)'
        ctx.lineWidth = 1 / t.scale
        ctx.beginPath()
        ctx.moveTo(-480, 0)
        ctx.lineTo(480, 0)
        ctx.moveTo(0, -480)
        ctx.lineTo(0, 480)
        ctx.stroke()

        for (const [idx, r] of [125, 240, 360].entries()) {
          ctx.beginPath()
          ctx.arc(0, 0, r, 0, Math.PI * 2)
          ctx.strokeStyle = isLight
            ? 'rgba(15, 23, 42, 0.075)'
            : 'rgba(255, 255, 255, 0.045)'
          ctx.lineWidth = 1 / t.scale
          ctx.stroke()

          // 最外环画 24 等分天文刻度齿
          if (idx === 2) {
            ctx.strokeStyle = isLight
              ? 'rgba(15, 23, 42, 0.14)'
              : 'rgba(255, 255, 255, 0.1)'
            for (let deg = 0; deg < 360; deg += 15) {
              const rad = (deg * Math.PI) / 180
              const tickLen = deg % 45 === 0 ? 9 : 4
              ctx.beginPath()
              ctx.moveTo(Math.cos(rad) * (r - tickLen), Math.sin(rad) * (r - tickLen))
              ctx.lineTo(Math.cos(rad) * r, Math.sin(rad) * r)
              ctx.stroke()
            }
          }

          // 缓慢游走的星轨光弧
          const arcStart = now * 0.00012 * (idx % 2 === 0 ? 1 : -1) + idx * 2.1
          ctx.beginPath()
          ctx.arc(0, 0, r, arcStart, arcStart + 0.5)
          ctx.strokeStyle = isLight
            ? 'rgba(79, 70, 229, 0.22)'
            : 'rgba(124, 140, 255, 0.22)'
          ctx.lineWidth = 1.4 / t.scale
          ctx.stroke()
        }

        // 先绘制非高亮背景弧线，再绘制高亮弧线，避免遮挡关系混乱
        const drawEdgesPass = (highlightPass: boolean) => {
          for (let eIdx = 0; eIdx < edges.length; eIdx++) {
            const edge = edges[eIdx]
            const a = nodeMap.get(edge.source)
            const b = nodeMap.get(edge.target)
            if (!a || !b) continue
            const isHighlighted =
              Boolean(activeFocusId) &&
              (edge.source === activeFocusId || edge.target === activeFocusId)
            if (isHighlighted !== highlightPass) continue

            // 使用轻微弧线避免多条边在中心交叉成一团黑线
            const dx = b.x - a.x
            const dy = b.y - a.y
            const dist = Math.hypot(dx, dy) || 1
            const bend = ((eIdx % 2 === 0 ? 1 : -1) * Math.min(22, dist * 0.09))
            const mx = (a.x + b.x) / 2 - (dy / dist) * bend
            const my = (a.y + b.y) / 2 + (dx / dist) * bend

            ctx.beginPath()
            ctx.moveTo(a.x, a.y)
            ctx.quadraticCurveTo(mx, my, b.x, b.y)
            if (activeFocusId) {
              ctx.strokeStyle = isHighlighted
                ? isLight
                  ? 'rgba(79, 70, 229, 0.58)'
                  : 'rgba(129, 140, 248, 0.65)'
                : isLight
                  ? 'rgba(15, 23, 42, 0.07)'
                  : 'rgba(255, 255, 255, 0.05)'
              ctx.lineWidth = (isHighlighted ? 1.55 : 0.8) / t.scale
            } else {
              ctx.strokeStyle = isLight
                ? 'rgba(15, 23, 42, 0.16)'
                : 'rgba(255, 255, 255, 0.11)'
              ctx.lineWidth = 0.9 / t.scale
            }
            ctx.stroke()

            // 高亮弧线上的二次贝塞尔流动星光脉冲
            if (isHighlighted) {
              const s = (now * 0.0005 + eIdx * 0.17) % 1
              const inv = 1 - s
              const px = inv * inv * a.x + 2 * inv * s * mx + s * s * b.x
              const py = inv * inv * a.y + 2 * inv * s * my + s * s * b.y
              ctx.beginPath()
              ctx.arc(px, py, 2.4 / Math.max(0.75, t.scale), 0, Math.PI * 2)
              ctx.fillStyle = isLight ? '#4F46E5' : '#C7D2FE'
              ctx.fill()
            }
          }
        }
        drawEdgesPass(false)
        drawEdgesPass(true)

        // 绘制节点（分背景层与聚焦前景层，带玻璃珠高光与柔影）
        const pulse = 0.5 + 0.5 * Math.sin(now * 0.004)
        const drawNodeShape = (node: SimNode) => {
          const color = getClusterColor(node.cluster, node.kind, curTheme)
          const isSelected = node.id === selId
          const isHovered = node.id === hovId
          const isNeighbor = activeNeighborIds.has(node.id)
          const dimmed = Boolean(activeFocusId && !isNeighbor)

          if (isSelected || isHovered) {
            const haloR = node.radius + 7 + (isSelected ? pulse * 4 : 1.5)
            ctx.beginPath()
            ctx.arc(node.x, node.y, haloR, 0, Math.PI * 2)
            ctx.fillStyle = `${color}24`
            ctx.fill()

            ctx.save()
            ctx.setLineDash([3 / t.scale, 3 / t.scale])
            ctx.lineDashOffset = -now * 0.015
            ctx.beginPath()
            ctx.arc(node.x, node.y, node.radius + 4.5, 0, Math.PI * 2)
            ctx.strokeStyle = `${color}CC`
            ctx.lineWidth = 1.2 / t.scale
            ctx.stroke()
            ctx.restore()
          }

          ctx.globalAlpha = dimmed ? 0.5 : 1
          ctx.save()
          ctx.shadowColor = isLight ? 'rgba(15, 23, 42, 0.2)' : 'rgba(0, 0, 0, 0.6)'
          ctx.shadowBlur = isSelected ? 10 : 5
          ctx.shadowOffsetY = 2

          ctx.fillStyle = color
          if (node.kind === 'document') {
            const r = node.radius + 0.8
            ctx.beginPath()
            ctx.moveTo(node.x, node.y - r)
            ctx.lineTo(node.x + r, node.y)
            ctx.lineTo(node.x, node.y + r)
            ctx.lineTo(node.x - r, node.y)
            ctx.closePath()
            ctx.fill()
            ctx.shadowColor = 'transparent'
            ctx.strokeStyle = isLight ? 'rgba(255,255,255,0.85)' : 'rgba(255,255,255,0.35)'
            ctx.lineWidth = 1 / t.scale
            ctx.stroke()
          } else {
            ctx.beginPath()
            ctx.arc(node.x, node.y, node.radius, 0, Math.PI * 2)
            ctx.fill()
            ctx.shadowColor = 'transparent'

            // 玻璃珠顶部微高光与外圈边缘描边
            ctx.strokeStyle = isLight ? 'rgba(255,255,255,0.85)' : 'rgba(255,255,255,0.28)'
            ctx.lineWidth = 1 / t.scale
            ctx.stroke()

            ctx.beginPath()
            ctx.arc(
              node.x - node.radius * 0.28,
              node.y - node.radius * 0.28,
              node.radius * 0.34,
              0,
              Math.PI * 2
            )
            ctx.fillStyle = 'rgba(255, 255, 255, 0.38)'
            ctx.fill()
          }
          ctx.restore()
          ctx.globalAlpha = 1
        }

        const orderedNodes = [...nodes].sort((a, b) => {
          const score = (n: SimNode) =>
            n.id === selId ? 4 : n.id === hovId ? 3 : activeNeighborIds.has(n.id) ? 2 : 1
          return score(a) - score(b)
        })
        for (const node of orderedNodes) {
          drawNodeShape(node)
        }

        // 最后一层：按优先级执行 2D 标签碰撞检测 + 轻拟物胶囊底板渲染
        const placedBoxes: LabelBox[] = []
        // 先把所有圆点自身占据的小区域加入障碍，避免文字压到邻居圆点上
        for (const n of nodes) {
          const padR = n.radius + 3
          placedBoxes.push({
            x: n.x - padR,
            y: n.y - padR,
            w: padR * 2,
            h: padR * 2
          })
        }

        const labelQueue = [...nodes].sort((a, b) => {
          const prio = (n: SimNode) =>
            (n.id === selId ? 1000 : 0) +
            (n.id === hovId ? 900 : 0) +
            (activeNeighborIds.has(n.id) ? 300 : 0) +
            n.weight * 10
          return prio(b) - prio(a)
        })

        const fontSize = 11.5 / Math.max(0.85, Math.min(1.25, t.scale))
        const pillH = fontSize + 6
        const padX = 6

        for (const node of labelQueue) {
          const isSelected = node.id === selId
          const isHovered = node.id === hovId
          const isNeighbor = activeNeighborIds.has(node.id)
          const dimmed = Boolean(activeFocusId && !isNeighbor)

          ctx.font = `${isSelected || isHovered ? 600 : 500} ${fontSize}px -apple-system, "PingFang SC", "Segoe UI", sans-serif`
          const textW = ctx.measureText(node.label).width
          const pillW = textW + padX * 2
          const gap = node.radius + 5

          // 四个方向候选项：右侧 -> 左侧 -> 下方居中 -> 上方居中
          const candidates: LabelBox[] = [
            { x: node.x + gap, y: node.y - pillH / 2, w: pillW, h: pillH },
            { x: node.x - gap - pillW, y: node.y - pillH / 2, w: pillW, h: pillH },
            { x: node.x - pillW / 2, y: node.y + gap, w: pillW, h: pillH },
            { x: node.x - pillW / 2, y: node.y - gap - pillH, w: pillW, h: pillH }
          ]

          let chosen: LabelBox | null = null
          for (const cand of candidates) {
            // 排除自己节点原本的障碍盒（因为 cand 已经偏移出去了）
            const collides = placedBoxes.some((b) => {
              const isSelfNodeBox =
                Math.abs(b.x + b.w / 2 - node.x) < 1 &&
                Math.abs(b.y + b.h / 2 - node.y) < 1
              if (isSelfNodeBox) return false
              return boxesOverlap(cand, b, 3)
            })
            if (!collides) {
              chosen = cand
              break
            }
          }

          // 选中或悬停的节点即使拥挤也必须强制显示
          if (!chosen && (isSelected || isHovered)) {
            chosen = candidates[0]
          }
          // 普通非邻接节点如果四个方向都冲突，优先让位，保持盘面整洁
          if (!chosen) continue

          placedBoxes.push(chosen)

          const color = getClusterColor(node.cluster, node.kind, curTheme)
          ctx.save()
          ctx.globalAlpha = dimmed ? 0.56 : 1

          if (isSelected || isHovered || isNeighbor) {
            drawRoundedRectPath(ctx, chosen.x, chosen.y, chosen.w, chosen.h, 5)
            ctx.fillStyle = isSelected
              ? isLight
                ? 'rgba(255, 255, 255, 0.96)'
                : 'rgba(20, 23, 32, 0.94)'
              : isLight
                ? 'rgba(255, 255, 255, 0.86)'
                : 'rgba(17, 19, 26, 0.82)'
            ctx.fill()
            ctx.strokeStyle = isSelected
              ? color
              : isLight
                ? 'rgba(15, 23, 42, 0.12)'
                : 'rgba(255, 255, 255, 0.12)'
            ctx.lineWidth = (isSelected ? 1.2 : 0.8) / t.scale
            ctx.stroke()
          }

          ctx.fillStyle = isSelected
            ? isLight
              ? '#09090B'
              : '#FFFFFF'
            : isNeighbor
              ? isLight
                ? '#18181B'
                : '#E2E8F0'
              : isLight
                ? 'rgba(39, 39, 42, 0.85)'
                : 'rgba(203, 213, 225, 0.8)'
          ctx.textBaseline = 'middle'
          ctx.fillText(node.label, chosen.x + padX, chosen.y + chosen.h / 2 + 0.5)
          ctx.restore()
        }

        ctx.restore()
      }

      rafId = requestAnimationFrame(tick)
    }

    rafId = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(rafId)
      obs.disconnect()
    }
  }, [])

  const screenToGraph = (clientX: number, clientY: number) => {
    const rect = canvasRef.current?.getBoundingClientRect()
    if (!rect) return { gx: 0, gy: 0 }
    const t = transformRef.current
    const cx =
      rect.width / 2 +
      t.x -
      (selectedIdRef.current && !inspectorCollapsedRef.current ? 130 : 0)
    const cy = rect.height / 2 + t.y
    return {
      gx: (clientX - rect.left - cx) / t.scale,
      gy: (clientY - rect.top - cy) / t.scale
    }
  }

  const findNodeAt = (clientX: number, clientY: number): SimNode | null => {
    const { gx, gy } = screenToGraph(clientX, clientY)
    let best: SimNode | null = null
    let bestDist = 20 / transformRef.current.scale
    for (const n of simNodesRef.current) {
      const d = Math.hypot(n.x - gx, n.y - gy)
      if (d < bestDist) {
        bestDist = d
        best = n
      }
    }
    return best
  }

  const activeFocusId = hoveredNodeId ?? selectedNodeId

  const activeNeighborIds = useMemo(() => {
    const set = new Set<string>()
    if (!activeFocusId) return set
    set.add(activeFocusId)
    for (const e of visibleEdges) {
      if (e.source === activeFocusId) set.add(e.target)
      if (e.target === activeFocusId) set.add(e.source)
    }
    return set
  }, [activeFocusId, visibleEdges])

  const selectedNode = useMemo(
    () => visibleNodes.find((n) => n.id === selectedNodeId) ?? null,
    [visibleNodes, selectedNodeId]
  )

  const neighborNodes = useMemo(() => {
    if (!selectedNode) return []
    return visibleNodes.filter(
      (n) => n.id !== selectedNode.id && activeNeighborIds.has(n.id)
    )
  }, [visibleNodes, selectedNode, activeNeighborIds])

  return (
    <div ref={containerRef} className="relative h-full w-full overflow-hidden bg-[var(--wp-space)]">
      <canvas
        ref={canvasRef}
        className={`block h-full w-full ${
          hoveredNodeId ? 'cursor-pointer' : 'cursor-grab active:cursor-grabbing'
        }`}
        onMouseDown={(e) => {
          const hit = findNodeAt(e.clientX, e.clientY)
          if (hit) {
            dragNodeRef.current = {
              nodeId: hit.id,
              moved: false,
              startScreenX: e.clientX,
              startScreenY: e.clientY
            }
            return
          }
          panRef.current = {
            active: true,
            startX: e.clientX,
            startY: e.clientY,
            origX: transformRef.current.x,
            origY: transformRef.current.y,
            moved: false
          }
        }}
        onMouseMove={(e) => {
          if (dragNodeRef.current.nodeId) {
            const dx = e.clientX - dragNodeRef.current.startScreenX
            const dy = e.clientY - dragNodeRef.current.startScreenY
            if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
              dragNodeRef.current.moved = true
            }
            const { gx, gy } = screenToGraph(e.clientX, e.clientY)
            const target = simNodesRef.current.find(
              (n) => n.id === dragNodeRef.current.nodeId
            )
            if (target) {
              target.x = gx
              target.y = gy
              target.vx = 0
              target.vy = 0
            }
            return
          }

          if (panRef.current.active) {
            const dx = e.clientX - panRef.current.startX
            const dy = e.clientY - panRef.current.startY
            if (Math.abs(dx) > 3 || Math.abs(dy) > 3) panRef.current.moved = true
            transformRef.current = {
              ...transformRef.current,
              x: panRef.current.origX + dx,
              y: panRef.current.origY + dy
            }
            return
          }

          const hit = findNodeAt(e.clientX, e.clientY)
          const nextHover = hit?.id ?? null
          if (nextHover !== hoveredIdRef.current) {
            setHoveredNodeId(nextHover)
          }
        }}
        onMouseUp={(e) => {
          if (dragNodeRef.current.nodeId) {
            const clickedId = dragNodeRef.current.nodeId
            dragNodeRef.current.nodeId = null
            setSelectedNodeId(clickedId)
            return
          }
          if (panRef.current.active) {
            const wasMoved = panRef.current.moved
            panRef.current.active = false
            if (!wasMoved) {
              const hit = findNodeAt(e.clientX, e.clientY)
              setSelectedNodeId(hit ? hit.id : null)
            }
          }
        }}
        onMouseLeave={() => {
          dragNodeRef.current.nodeId = null
          panRef.current.active = false
          setHoveredNodeId(null)
        }}
        onWheel={(e) => {
          e.preventDefault()
          const rect = canvasRef.current?.getBoundingClientRect()
          if (!rect) return
          const t = transformRef.current
          const factor = e.deltaY < 0 ? 1.12 : 0.89
          const nextScale = Math.max(0.45, Math.min(2.6, t.scale * factor))
          const ratio = nextScale / t.scale
          const centerOffsetX =
            rect.width / 2 -
            (selectedIdRef.current && !inspectorCollapsedRef.current ? 130 : 0)
          const centerOffsetY = rect.height / 2
          const mouseX = e.clientX - rect.left - centerOffsetX
          const mouseY = e.clientY - rect.top - centerOffsetY
          transformRef.current = {
            x: mouseX - (mouseX - t.x) * ratio,
            y: mouseY - (mouseY - t.y) * ratio,
            scale: nextScale
          }
        }}
      />

      {/* 左上角悬浮星象仪控制台 */}
      <div
        className="wp-tactile-card pointer-events-auto absolute left-4 top-4 flex flex-wrap items-center gap-1 rounded-xl p-1 backdrop-blur-md"
        style={{ backgroundColor: 'var(--wp-hud)' }}
      >
        {(
          [
            { key: 'all', label: `全部 (${graph.nodes.length})` },
            {
              key: 'entity',
              label: `概念实体 (${graph.nodes.filter((n) => n.kind === 'entity').length})`
            },
            {
              key: 'document',
              label: `文档 (${graph.nodes.filter((n) => n.kind === 'document').length})`
            }
          ] as const
        ).map((tab) => (
          <button
            key={tab.key}
            onClick={() => setFilterKind(tab.key)}
            className={`rounded-lg px-2.5 py-1 text-[11.5px] transition tabular-nums ${
              filterKind === tab.key
                ? 'bg-[var(--wp-active)] font-medium text-[var(--wp-text-strong)] shadow-2xs'
                : 'text-[var(--wp-text-muted)] hover:text-[var(--wp-text-strong)]'
            }`}
          >
            {tab.label}
          </button>
        ))}

        <div className="mx-1 h-3.5 w-[1px] bg-[var(--wp-border-strong)]" />

        <button
          onClick={() => setSpreadScale((s) => (s === 'wide' ? 'cozy' : 'wide'))}
          title="切换星图节点间距：舒展 / 紧凑"
          className="rounded-lg px-2 py-1 font-mono text-[10.5px] text-[var(--wp-text-secondary)] transition hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
        >
          {spreadScale === 'wide' ? '舒展' : '紧凑'}
        </button>

        <button
          onClick={() => setPhysicsPaused((v) => !v)}
          title={physicsPaused ? '恢复实时物理运动' : '暂停物理运动'}
          className="rounded-lg p-1.5 text-[var(--wp-text-muted)] transition hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
        >
          {physicsPaused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
        </button>
        <button
          onClick={scatterNodes}
          title="星图重新散开排布"
          className="rounded-lg p-1.5 text-[var(--wp-text-muted)] transition hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
        >
          <Shuffle className="h-3.5 w-3.5" />
        </button>
        <button
          onClick={() => adjustZoom(1.18)}
          title="放大星图"
          className="rounded-lg p-1.5 text-[var(--wp-text-muted)] transition hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
        >
          <ZoomIn className="h-3.5 w-3.5" />
        </button>
        <button
          onClick={() => adjustZoom(0.84)}
          title="缩小星图"
          className="rounded-lg p-1.5 text-[var(--wp-text-muted)] transition hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
        >
          <ZoomOut className="h-3.5 w-3.5" />
        </button>
        <button
          onClick={() => {
            transformRef.current = { x: 0, y: 0, scale: 0.96 }
          }}
          title="重置星图视角"
          className="rounded-lg p-1.5 text-[var(--wp-text-muted)] transition hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
        >
          <RotateCcw className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* 左下角交互式知识集筛选图例标尺 */}
      <div
        className="wp-tactile-card pointer-events-auto absolute bottom-4 left-4 flex max-w-[calc(100%-340px)] flex-wrap items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] text-[var(--wp-text-muted)] backdrop-blur-md"
        style={{ backgroundColor: 'var(--wp-hud)' }}
      >
        <button
          type="button"
          onClick={() => setSelectedCluster('all')}
          className={`rounded px-1.5 py-0.5 transition ${
            selectedCluster === 'all'
              ? 'bg-[var(--wp-active)] font-medium text-[var(--wp-text-strong)]'
              : 'hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]'
          }`}
        >
          全星域
        </button>
        {collections.map((c) => {
          const active = selectedCluster === c.id
          return (
            <button
              key={c.id}
              type="button"
              onClick={() => setSelectedCluster((prev) => (prev === c.id ? 'all' : c.id))}
              title={`点击仅查看「${c.name}」星图簇`}
              className={`flex items-center gap-1.5 rounded px-1.5 py-0.5 transition ${
                active
                  ? 'bg-[var(--wp-active)] font-medium text-[var(--wp-text-strong)] ring-1 ring-[var(--wp-accent)]/40'
                  : 'hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]'
              }`}
            >
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: c.color }}
              />
              {c.name}
            </button>
          )
        })}
        <span className="px-1 font-mono text-[10.5px] text-[var(--wp-text-faint)]">
          · 点击知识集筛选 / 滚轮缩放
        </span>
      </div>

      {/* 右侧实体星图检视抽屉（支持折叠释放画布） */}
      {selectedNode && inspectorCollapsed && (
        <div
          className="wp-tactile-card absolute right-4 top-4 flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-[12px] backdrop-blur-xl"
          style={{ backgroundColor: 'var(--wp-hud)' }}
        >
          <span
            className="h-2 w-2 rounded-full"
            style={{
              backgroundColor: getClusterColor(
                selectedNode.cluster,
                selectedNode.kind,
                theme
              )
            }}
          />
          <span className="max-w-[140px] truncate font-medium text-[var(--wp-text-strong)]">
            {selectedNode.label}
          </span>
          <button
            type="button"
            onClick={() => setInspectorCollapsed(false)}
            title="展开节点检视抽屉"
            className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-[var(--wp-accent-text)] transition hover:bg-[var(--wp-accent-soft)]"
          >
            <PanelRightOpen className="h-3.5 w-3.5" />
            <span>检视</span>
          </button>
          <button
            type="button"
            onClick={() => setSelectedNodeId(null)}
            title="退出聚光聚焦"
            className="rounded p-0.5 text-[var(--wp-text-muted)] transition hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {selectedNode && !inspectorCollapsed && (
        <div
          className="wp-tactile-card absolute bottom-4 right-4 top-4 flex w-[290px] flex-col rounded-xl p-4 backdrop-blur-xl"
          style={{ backgroundColor: 'var(--wp-hud)' }}
        >
          <div className="border-b border-[var(--wp-border)] pb-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[11px] text-[var(--wp-text-muted)]">
                <span
                  className="h-2.5 w-2.5 rounded-full"
                  style={{
                    backgroundColor: getClusterColor(
                      selectedNode.cluster,
                      selectedNode.kind,
                      theme
                    )
                  }}
                />
                <span>{selectedNode.kind === 'entity' ? '核心概念实体' : '本地知识文档'}</span>
              </div>
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={() => setInspectorCollapsed(true)}
                  title="折叠右侧抽屉以查看完整星图"
                  className="rounded p-1 text-[var(--wp-text-muted)] transition hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
                >
                  <PanelRightClose className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedNodeId(null)}
                  title="退出聚光聚焦，浏览全图"
                  className="rounded p-1 text-[var(--wp-text-muted)] transition hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
            <div className="mt-1.5 text-[15px] font-semibold text-[var(--wp-text-strong)]">
              {selectedNode.label}
            </div>
            {selectedNode.description && (
              <p className="mt-1.5 text-[12px] leading-relaxed text-[var(--wp-text-muted)]">
                {selectedNode.description}
              </p>
            )}
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto py-3.5">
            {selectedNode.aliases.length > 0 && (
              <div>
                <div className="mb-1.5 flex items-center gap-1.5 text-[11px] text-[var(--wp-text-muted)]">
                  <Tag className="h-3 w-3" />
                  歧义消解别名
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {selectedNode.aliases.map((alias) => (
                    <span
                      key={alias}
                      className="rounded-md border border-[var(--wp-border)] bg-[var(--wp-elevated)] px-2 py-0.5 font-mono text-[11px] text-[var(--wp-text-secondary)]"
                    >
                      {alias}
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div>
              <div className="mb-1.5 flex items-center gap-1.5 text-[11px] text-[var(--wp-text-muted)] tabular-nums">
                <FileText className="h-3 w-3" />
                关联文档 ({selectedNode.docIds.length})
              </div>
              <div className="space-y-1">
                {selectedNode.docIds.map((dId) => {
                  const docNode = graph.nodes.find((n) => n.id === `doc:${dId}`)
                  return (
                    <button
                      key={dId}
                      onClick={() => onOpenDocument(dId)}
                      className="flex w-full items-center justify-between rounded-md border border-transparent px-2 py-1 text-left text-[12px] text-[var(--wp-text)] transition hover:border-[var(--wp-border)] hover:bg-[var(--wp-elevated)] hover:text-[var(--wp-text-strong)]"
                    >
                      <span className="truncate">{docNode?.label ?? dId}</span>
                      <span className="text-[10.5px] text-[var(--wp-accent-text)]">打开 →</span>
                    </button>
                  )
                })}
              </div>
            </div>

            <div>
              <div className="mb-1.5 text-[11px] text-[var(--wp-text-muted)] tabular-nums">
                一跳邻接星图 ({neighborNodes.length})
              </div>
              <div className="flex flex-wrap gap-1.5">
                {neighborNodes.slice(0, 12).map((nb) => (
                  <button
                    key={nb.id}
                    onClick={() => setSelectedNodeId(nb.id)}
                    className="rounded-md border border-[var(--wp-border)] bg-[var(--wp-elevated)] px-2 py-0.5 text-[11px] text-[var(--wp-text-secondary)] shadow-2xs transition hover:border-[var(--wp-accent)]/60 hover:text-[var(--wp-text-strong)]"
                  >
                    {nb.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <button
            onClick={() => onLaunchRagWithNode(selectedNode.id, selectedNode.label)}
            className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--wp-accent)] py-2 text-[12.5px] font-medium text-[var(--wp-accent-ink)] shadow-xs transition hover:opacity-90"
          >
            <Sparkles className="h-3.5 w-3.5" />
            限定此星图子图进行 RAG 检索
          </button>
        </div>
      )}
    </div>
  )
}
