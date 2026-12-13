import React, { useEffect, useMemo, useRef, useState } from 'react'
import { RotateCcw, Sparkles, FileText, Tag, Pause, Play, Shuffle } from 'lucide-react'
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
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(
    initialSelectedNodeId ?? null
  )
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null)
  const [physicsPaused, setPhysicsPaused] = useState(false)

  // 实时物理模拟与渲染状态全部保存在 ref 中，避免 60fps 帧循环触发 React 重渲染
  const simNodesRef = useRef<SimNode[]>([])
  const transformRef = useRef({ x: 0, y: 0, scale: 1 })
  const selectedIdRef = useRef<string | null>(selectedNodeId)
  const hoveredIdRef = useRef<string | null>(hoveredNodeId)
  const pausedRef = useRef(physicsPaused)
  const themeRef = useRef(theme)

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
    hoveredIdRef.current = hoveredNodeId
  }, [hoveredNodeId])

  useEffect(() => {
    pausedRef.current = physicsPaused
  }, [physicsPaused])

  useEffect(() => {
    themeRef.current = theme
  }, [theme])

  const visibleNodes = useMemo(() => {
    return graph.nodes.filter((n) => filterKind === 'all' || n.kind === filterKind)
  }, [graph.nodes, filterKind])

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

  // 初始化或更新物理节点（尽量保留已有坐标，实现平滑过渡）
  useEffect(() => {
    const prevMap = new Map(simNodesRef.current.map((n) => [n.id, n]))
    const clusterIds = Array.from(new Set(visibleNodes.map((n) => n.cluster)))
    const clusterCenters = new Map<string, { cx: number; cy: number }>()
    clusterIds.forEach((cid, idx) => {
      const angle = (idx / Math.max(1, clusterIds.length)) * Math.PI * 2 - Math.PI / 4
      const dist = clusterIds.length > 1 ? 160 : 0
      clusterCenters.set(cid, {
        cx: Math.cos(angle) * dist,
        cy: Math.sin(angle) * dist
      })
    })

    const nextNodes: SimNode[] = visibleNodes.map((n, i) => {
      const center = clusterCenters.get(n.cluster) ?? { cx: 0, cy: 0 }
      const existing = prevMap.get(n.id)
      const angle = (i * 2.39996) % (Math.PI * 2)
      const r = 45 + Math.sqrt(i + 1) * 26
      return {
        ...n,
        x: existing ? existing.x : center.cx + Math.cos(angle) * r,
        y: existing ? existing.y : center.cy + Math.sin(angle) * r,
        vx: existing ? existing.vx : (Math.random() - 0.5) * 1.6,
        vy: existing ? existing.vy : (Math.random() - 0.5) * 1.6,
        radius: n.kind === 'entity' ? Math.min(9.5, 4.8 + n.weight * 0.9) : 5.5,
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
      const speed = 6 + Math.random() * 8
      n.vx += Math.cos(ang) * speed
      n.vy += Math.sin(ang) * speed
    }
    if (physicsPaused) setPhysicsPaused(false)
  }

  // 60fps 实时力导向物理 + 星轨动效渲染循环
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

      // 1. 实时物理步进
      if (!pausedRef.current && nodes.length > 0) {
        // 节点间库仑斥力
        for (let i = 0; i < nodes.length; i++) {
          for (let j = i + 1; j < nodes.length; j++) {
            const a = nodes[i]
            const b = nodes[j]
            const dx = b.x - a.x
            const dy = b.y - a.y
            const distSq = Math.max(40, dx * dx + dy * dy)
            if (distSq > 160000) continue
            const dist = Math.sqrt(distSq)
            const force = Math.min(2.8, 1200 / distSq)
            const fx = (dx / dist) * force
            const fy = (dy / dist) * force
            a.vx -= fx
            a.vy -= fy
            b.vx += fx
            b.vy += fy
          }
        }

        // 连线弹簧引力
        for (const e of edges) {
          const a = nodeMap.get(e.source)
          const b = nodeMap.get(e.target)
          if (!a || !b) continue
          const dx = b.x - a.x
          const dy = b.y - a.y
          const dist = Math.sqrt(dx * dx + dy * dy) || 1
          const restLen = e.relation === 'mentions' ? 92 : 112
          const pull = (dist - restLen) * 0.012
          const fx = (dx / dist) * pull
          const fy = (dy / dist) * pull
          a.vx += fx
          a.vy += fy
          b.vx -= fx
          b.vy -= fy
        }

        // 聚簇归位 + 星体微呼吸扰动（让星图在稳态下依然像星空般轻轻呼吸）
        for (const n of nodes) {
          if (n.id === draggedId) {
            n.vx = 0
            n.vy = 0
            continue
          }
          const breezeX = Math.sin(now * 0.00075 + n.phase) * 0.045
          const breezeY = Math.cos(now * 0.00068 + n.phase * 1.3) * 0.045
          n.vx += (n.clusterCx - n.x) * 0.0045 + breezeX
          n.vy += (n.clusterCy - n.y) * 0.0045 + breezeY
          n.vx *= 0.86
          n.vy *= 0.86
          n.x += n.vx
          n.y += n.vy
        }
      }

      // 2. 绘制 Canvas 帧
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

        ctx.fillStyle = isLight ? '#F7F6F3' : '#090A0D'
        ctx.fillRect(0, 0, width, height)

        const cx = width / 2 + t.x - (selId ? 110 : 0)
        const cy = height / 2 + t.y

        ctx.save()
        ctx.translate(cx, cy)
        ctx.scale(t.scale, t.scale)

        // 天文同心星轨（缓慢旋转的虚线弧段 + 静态细环）
        for (const [idx, r] of [115, 220, 330].entries()) {
          ctx.beginPath()
          ctx.arc(0, 0, r, 0, Math.PI * 2)
          ctx.strokeStyle = isLight
            ? 'rgba(15, 23, 42, 0.055)'
            : 'rgba(255, 255, 255, 0.032)'
          ctx.lineWidth = 1 / t.scale
          ctx.stroke()

          // 缓慢游走的星轨光弧
          const arcStart = now * 0.00012 * (idx % 2 === 0 ? 1 : -1) + idx * 2.1
          ctx.beginPath()
          ctx.arc(0, 0, r, arcStart, arcStart + 0.45)
          ctx.strokeStyle = isLight
            ? 'rgba(79, 70, 229, 0.14)'
            : 'rgba(124, 140, 255, 0.14)'
          ctx.lineWidth = 1.2 / t.scale
          ctx.stroke()
        }

        // 绘制连线与活跃星光流粒子
        for (let eIdx = 0; eIdx < edges.length; eIdx++) {
          const edge = edges[eIdx]
          const a = nodeMap.get(edge.source)
          const b = nodeMap.get(edge.target)
          if (!a || !b) continue
          const isHighlighted =
            Boolean(activeFocusId) &&
            (edge.source === activeFocusId || edge.target === activeFocusId)

          ctx.beginPath()
          ctx.moveTo(a.x, a.y)
          ctx.lineTo(b.x, b.y)
          if (activeFocusId) {
            ctx.strokeStyle = isHighlighted
              ? isLight
                ? 'rgba(79, 70, 229, 0.52)'
                : 'rgba(124, 140, 255, 0.56)'
              : isLight
                ? 'rgba(15, 23, 42, 0.04)'
                : 'rgba(255, 255, 255, 0.028)'
            ctx.lineWidth = (isHighlighted ? 1.35 : 0.7) / t.scale
          } else {
            ctx.strokeStyle = isLight
              ? 'rgba(15, 23, 42, 0.12)'
              : 'rgba(255, 255, 255, 0.08)'
            ctx.lineWidth = 0.85 / t.scale
          }
          ctx.stroke()

          // 高亮边上的流动星光粒子
          if (isHighlighted) {
            const flow = ((now * 0.00055 + eIdx * 0.19) % 1)
            const px = a.x + (b.x - a.x) * flow
            const py = a.y + (b.y - a.y) * flow
            ctx.beginPath()
            ctx.arc(px, py, 2.2 / Math.max(0.7, t.scale), 0, Math.PI * 2)
            ctx.fillStyle = isLight ? '#4F46E5' : '#A5B4FC'
            ctx.fill()
          }
        }

        // 绘制节点与呼吸光环
        const pulse = 0.5 + 0.5 * Math.sin(now * 0.004)
        for (const node of nodes) {
          const color = getClusterColor(node.cluster, node.kind, curTheme)
          const isSelected = node.id === selId
          const isHovered = node.id === hovId
          const isNeighbor = activeNeighborIds.has(node.id)
          const dimmed = Boolean(activeFocusId && !isNeighbor)

          if (isSelected || isHovered) {
            const haloR = node.radius + 6 + (isSelected ? pulse * 4 : 1)
            ctx.beginPath()
            ctx.arc(node.x, node.y, haloR, 0, Math.PI * 2)
            ctx.fillStyle = `${color}22`
            ctx.fill()

            ctx.beginPath()
            ctx.arc(node.x, node.y, node.radius + 3.5 + pulse * 1.2, 0, Math.PI * 2)
            ctx.strokeStyle = `${color}99`
            ctx.lineWidth = 1 / t.scale
            ctx.stroke()
          }

          ctx.globalAlpha = dimmed ? 0.24 : 1
          ctx.fillStyle = color
          if (node.kind === 'document') {
            const r = node.radius + 0.5
            ctx.beginPath()
            ctx.moveTo(node.x, node.y - r)
            ctx.lineTo(node.x + r, node.y)
            ctx.lineTo(node.x, node.y + r)
            ctx.lineTo(node.x - r, node.y)
            ctx.closePath()
            ctx.fill()
          } else {
            ctx.beginPath()
            ctx.arc(node.x, node.y, node.radius, 0, Math.PI * 2)
            ctx.fill()
          }

          if (!dimmed || node.weight >= 1.5) {
            ctx.font = `${isSelected ? 600 : 400} ${11.5 / Math.max(0.85, Math.min(1.2, t.scale))}px -apple-system, "PingFang SC", sans-serif`
            ctx.fillStyle = isSelected
              ? isLight
                ? '#09090B'
                : '#FFFFFF'
              : isNeighbor
                ? isLight
                  ? '#27272A'
                  : '#D6DAE6'
                : isLight
                  ? 'rgba(39, 39, 42, 0.78)'
                  : 'rgba(203, 208, 222, 0.72)'
            ctx.fillText(node.label, node.x + node.radius + 6, node.y + 3.5)
          }
          ctx.globalAlpha = 1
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
    const cx = rect.width / 2 + t.x - (selectedIdRef.current ? 110 : 0)
    const cy = rect.height / 2 + t.y
    return {
      gx: (clientX - rect.left - cx) / t.scale,
      gy: (clientY - rect.top - cy) / t.scale
    }
  }

  const findNodeAt = (clientX: number, clientY: number): SimNode | null => {
    const { gx, gy } = screenToGraph(clientX, clientY)
    let best: SimNode | null = null
    let bestDist = 18 / transformRef.current.scale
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
            const wasMoved = dragNodeRef.current.moved
            dragNodeRef.current.nodeId = null
            if (!wasMoved) {
              setSelectedNodeId(clickedId)
            } else {
              // 松手时也选中该节点
              setSelectedNodeId(clickedId)
            }
            return
          }
          if (panRef.current.active) {
            const wasMoved = panRef.current.moved
            panRef.current.active = false
            if (!wasMoved) {
              const hit = findNodeAt(e.clientX, e.clientY)
              if (hit) setSelectedNodeId(hit.id)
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
          const centerOffsetX = rect.width / 2 - (selectedIdRef.current ? 110 : 0)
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

      {/* 左上角悬浮筛选与物理控制条 */}
      <div
        className="pointer-events-auto absolute left-4 top-4 flex items-center gap-1 rounded-lg border border-[var(--wp-border)] p-1 shadow-sm backdrop-blur-md"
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
            className={`rounded-md px-2.5 py-1 text-[11.5px] transition tabular-nums ${
              filterKind === tab.key
                ? 'bg-[var(--wp-active)] font-medium text-[var(--wp-text-strong)]'
                : 'text-[var(--wp-text-muted)] hover:text-[var(--wp-text-strong)]'
            }`}
          >
            {tab.label}
          </button>
        ))}
        <div className="mx-1 h-3.5 w-[1px] bg-[var(--wp-border-strong)]" />
        <button
          onClick={() => setPhysicsPaused((v) => !v)}
          title={physicsPaused ? '恢复实时物理运动' : '暂停物理运动'}
          className="rounded-md p-1 text-[var(--wp-text-muted)] transition hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
        >
          {physicsPaused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
        </button>
        <button
          onClick={scatterNodes}
          title="星图重新散开聚拢"
          className="rounded-md p-1 text-[var(--wp-text-muted)] transition hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
        >
          <Shuffle className="h-3.5 w-3.5" />
        </button>
        <button
          onClick={() => {
            transformRef.current = { x: 0, y: 0, scale: 1 }
          }}
          title="重置星图视角"
          className="rounded-md p-1 text-[var(--wp-text-muted)] transition hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
        >
          <RotateCcw className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* 左下角极简图例 */}
      <div
        className="pointer-events-none absolute bottom-4 left-4 flex items-center gap-3 rounded-md border border-[var(--wp-border)] px-3 py-1.5 text-[11px] text-[var(--wp-text-muted)] backdrop-blur-sm"
        style={{ backgroundColor: 'var(--wp-hud)' }}
      >
        {collections.map((c) => (
          <span key={c.id} className="flex items-center gap-1.5">
            <span
              className="h-2 w-2 rounded-full"
              style={{ backgroundColor: c.color }}
            />
            {c.name}
          </span>
        ))}
        <span className="text-[var(--wp-text-faint)]">
          · 拖拽节点弹性牵引 / 拖拽空白平移 / 滚轮缩放
        </span>
      </div>

      {/* 右侧悬浮检视抽屉 */}
      {selectedNode && (
        <div
          className="absolute bottom-4 right-4 top-4 flex w-[285px] flex-col rounded-xl border border-[var(--wp-border-strong)] p-4 shadow-lg backdrop-blur-xl"
          style={{ backgroundColor: 'var(--wp-hud)' }}
        >
          <div className="border-b border-[var(--wp-border)] pb-3">
            <div className="flex items-center gap-2 text-[11px] text-[var(--wp-text-muted)]">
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
              <span>{selectedNode.kind === 'entity' ? '核心概念实体' : '本地知识文档'}</span>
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
                      className="rounded bg-[var(--wp-hover)] px-2 py-0.5 font-mono text-[11px] text-[var(--wp-text-secondary)]"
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
                      className="flex w-full items-center justify-between rounded px-2 py-1 text-left text-[12px] text-[var(--wp-text)] transition hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
                    >
                      <span className="truncate">{docNode?.label ?? dId}</span>
                      <span className="text-[10.5px] text-[var(--wp-text-muted)]">打开 →</span>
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
                    className="rounded border border-[var(--wp-border)] bg-[var(--wp-hover)] px-2 py-0.5 text-[11px] text-[var(--wp-text-secondary)] transition hover:border-[var(--wp-accent)]/50 hover:text-[var(--wp-text-strong)]"
                  >
                    {nb.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <button
            onClick={() => onLaunchRagWithNode(selectedNode.id, selectedNode.label)}
            className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--wp-accent-soft)] py-2 text-[12.5px] font-medium text-[var(--wp-accent-text)] transition hover:opacity-90"
          >
            <Sparkles className="h-3.5 w-3.5" />
            限定此星图子图进行 RAG 检索
          </button>
        </div>
      )}
    </div>
  )
}
