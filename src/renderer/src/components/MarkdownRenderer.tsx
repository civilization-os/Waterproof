import React, { useEffect, useId, useMemo, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import rehypeHighlight from 'rehype-highlight'
import mermaid from 'mermaid'
import {
  Copy,
  Check,
  Code2,
  Eye,
  Info,
  Lightbulb,
  AlertTriangle,
  ShieldAlert,
  Maximize2,
  X
} from 'lucide-react'

interface MarkdownRendererProps {
  content: string
  onEntityClick?: (entityName: string) => void
  compact?: boolean
}

/**
 * 预处理 Markdown：
 * 1. 将代码块之外的 \[...\] / \(...\) 统一转换为 $$...$$ / $...$，兼容常见学术与 AI LaTeX 写法。
 * 2. 将 [[实体]] / [[实体|别名]] 转换为可点击的实体跳转链接。
 */
function preprocessMarkdown(raw: string): string {
  const lines = raw.split(/\r?\n/)
  let inFence = false
  const outLines = lines.map((line) => {
    if (/^\s*```/.test(line)) {
      inFence = !inFence
      return line
    }
    if (inFence) return line

    // 避开行内反引号片段
    const segments = line.split(/(`[^`]*`)/g)
    return segments
      .map((seg, idx) => {
        if (idx % 2 === 1) return seg
        let s = seg
        // 转换 \[ ... \] 和 \( ... \)
        s = s.replace(/\\\[(.+?)\\\]/g, (_m, inner) => `$$${inner}$$`)
        s = s.replace(/\\\((.+?)\\\)/g, (_m, inner) => `$${inner}$`)
        // 转换 [[Entity]] 或 [[Entity|Alias]]
        s = s.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, target, alias) => {
          const cleanTarget = String(target).trim()
          const display = String(alias || target).trim()
          return `[${display}](waterproof-entity://${encodeURIComponent(cleanTarget)})`
        })
        return s
      })
      .join('')
  })

  // 处理跨行的 \[ ... \] 块级公式
  let result = outLines.join('\n')
  result = result.replace(/(^|\n)\\\[\s*\n([\s\S]*?)\n\\\](\n|$)/g, '$1$$\n$2\n$$$3')
  return result
}

function getCurrentTheme(): 'dark' | 'light' {
  return document.documentElement.getAttribute('data-theme') === 'light'
    ? 'light'
    : 'dark'
}

const MermaidDiagram: React.FC<{ code: string }> = ({ code }) => {
  const rawId = useId().replace(/[:]/g, '')
  const [svg, setSvg] = useState<string>('')
  const [error, setError] = useState<string | null>(null)
  const [showSource, setShowSource] = useState(false)
  const [copied, setCopied] = useState(false)
  const [zoomed, setZoomed] = useState(false)
  const [themeTick, setThemeTick] = useState(0)

  // 监听主题切换自动重绘 Mermaid
  useEffect(() => {
    const obs = new MutationObserver(() => setThemeTick((t) => t + 1))
    obs.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme']
    })
    return () => obs.disconnect()
  }, [])

  useEffect(() => {
    let cancelled = false
    const theme = getCurrentTheme()
    const isLight = theme === 'light'

    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme: isLight ? 'default' : 'dark',
      themeVariables: isLight
        ? {
            background: '#F8F7F5',
            primaryColor: '#EEF2FF',
            primaryBorderColor: '#4F46E5',
            primaryTextColor: '#18181B',
            lineColor: '#64748B',
            secondaryColor: '#ECFDF5',
            tertiaryColor: '#F1F5F9'
          }
        : {
            background: '#0E1014',
            primaryColor: '#1A1D29',
            primaryBorderColor: '#7C8CFF',
            primaryTextColor: '#ECEEF2',
            lineColor: '#6E768A',
            secondaryColor: '#122620',
            tertiaryColor: '#16181D'
          }
    })

    const renderId = `wp-mmd-${rawId}-${themeTick}`
    mermaid
      .render(renderId, code)
      .then((res) => {
        if (!cancelled) {
          setSvg(res.svg)
          setError(null)
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Mermaid 语法解析失败')
        }
      })

    return () => {
      cancelled = true
    }
  }, [code, rawId, themeTick])

  const handleCopy = async () => {
    await navigator.clipboard.writeText(code)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  return (
    <>
      <div className="my-4 overflow-hidden rounded-lg border border-[var(--wp-border)] bg-[var(--wp-code-bg)]">
        <div className="flex items-center justify-between border-b border-[var(--wp-border)] px-3 py-1.5 text-[11px] text-[var(--wp-text-muted)]">
          <span className="font-mono uppercase tracking-wider">Mermaid 图表</span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setShowSource((v) => !v)}
              className="flex items-center gap-1 rounded px-2 py-0.5 hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
            >
              {showSource ? <Eye className="h-3 w-3" /> : <Code2 className="h-3 w-3" />}
              {showSource ? '图表' : '源码'}
            </button>
            {svg && !showSource && (
              <button
                type="button"
                onClick={() => setZoomed(true)}
                title="放大查看"
                className="rounded p-1 hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
              >
                <Maximize2 className="h-3 w-3" />
              </button>
            )}
            <button
              type="button"
              onClick={handleCopy}
              className="flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
            >
              {copied ? (
                <Check className="h-3 w-3 text-[var(--wp-emerald)]" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
            </button>
          </div>
        </div>

        {showSource || error ? (
          <div className="p-3.5">
            {error && (
              <div className="mb-2 text-[11.5px] text-amber-500">
                图表渲染提示：{error}
              </div>
            )}
            <pre className="overflow-x-auto font-mono text-[12px] leading-relaxed text-[var(--wp-text-secondary)]">
              {code}
            </pre>
          </div>
        ) : svg ? (
          <div
            className="flex justify-center overflow-x-auto p-4 [&_svg]:max-w-full [&_svg]:h-auto"
            dangerouslySetInnerHTML={{ __html: svg }}
          />
        ) : (
          <div className="p-6 text-center text-[12px] text-[var(--wp-text-muted)]">
            正在渲染可视化图表...
          </div>
        )}
      </div>

      {zoomed && svg && (
        <div
          onClick={() => setZoomed(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-8 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-h-[88vh] max-w-[90vw] overflow-auto rounded-xl border border-[var(--wp-border-strong)] bg-[var(--wp-canvas)] p-6 shadow-2xl"
          >
            <button
              type="button"
              onClick={() => setZoomed(false)}
              className="absolute right-3 top-3 rounded-md p-1.5 text-[var(--wp-text-muted)] hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
            >
              <X className="h-4 w-4" />
            </button>
            <div
              className="min-w-[560px] [&_svg]:max-w-full"
              dangerouslySetInnerHTML={{ __html: svg }}
            />
          </div>
        </div>
      )}
    </>
  )
}

const CodeBlockWithCopy: React.FC<{
  language: string
  rawText: string
  children: React.ReactNode
}> = ({ language, rawText, children }) => {
  const [copied, setCopied] = useState(false)
  return (
    <div className="my-3.5 overflow-hidden rounded-lg border border-[var(--wp-border)] bg-[var(--wp-code-bg)]">
      <div className="flex items-center justify-between border-b border-[var(--wp-border)] px-3 py-1 text-[11px] text-[var(--wp-text-muted)]">
        <span className="font-mono uppercase">{language || 'code'}</span>
        <button
          type="button"
          onClick={async () => {
            await navigator.clipboard.writeText(rawText)
            setCopied(true)
            setTimeout(() => setCopied(false), 1500)
          }}
          className="flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-[var(--wp-hover)] hover:text-[var(--wp-text-strong)]"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 text-[var(--wp-emerald)]" />
              <span>已复制</span>
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" />
              <span>复制</span>
            </>
          )}
        </button>
      </div>
      <pre className="overflow-x-auto p-3.5 font-mono text-[12.5px] leading-relaxed">
        {children}
      </pre>
    </div>
  )
}

function extractPlainText(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(extractPlainText).join('')
  if (React.isValidElement(node)) {
    const props = node.props as { children?: React.ReactNode }
    return extractPlainText(props.children)
  }
  return ''
}

const CALLOUT_STYLES: Record<
  string,
  { label: string; border: string; bg: string; titleColor: string; icon: React.ReactNode }
> = {
  NOTE: {
    label: '说明',
    border: 'border-l-sky-500',
    bg: 'bg-sky-500/[0.07]',
    titleColor: 'text-sky-400',
    icon: <Info className="h-3.5 w-3.5" />
  },
  INFO: {
    label: '提示信息',
    border: 'border-l-sky-500',
    bg: 'bg-sky-500/[0.07]',
    titleColor: 'text-sky-400',
    icon: <Info className="h-3.5 w-3.5" />
  },
  TIP: {
    label: '最佳实践',
    border: 'border-l-emerald-500',
    bg: 'bg-emerald-500/[0.07]',
    titleColor: 'text-emerald-400',
    icon: <Lightbulb className="h-3.5 w-3.5" />
  },
  IMPORTANT: {
    label: '核心要点',
    border: 'border-l-indigo-500',
    bg: 'bg-indigo-500/[0.08]',
    titleColor: 'text-[var(--wp-accent-text)]',
    icon: <Lightbulb className="h-3.5 w-3.5" />
  },
  WARNING: {
    label: '注意',
    border: 'border-l-amber-500',
    bg: 'bg-amber-500/[0.08]',
    titleColor: 'text-amber-400',
    icon: <AlertTriangle className="h-3.5 w-3.5" />
  },
  CAUTION: {
    label: '高危警示',
    border: 'border-l-rose-500',
    bg: 'bg-rose-500/[0.08]',
    titleColor: 'text-rose-400',
    icon: <ShieldAlert className="h-3.5 w-3.5" />
  }
}

const assetDataUrlCache = new Map<string, string>()

const WorkspaceAssetImage: React.FC<{ src?: string; alt?: string }> = ({ src, alt }) => {
  const isWorkspaceAsset = Boolean(src && /^(?:\.\/)?assets\/[^/]+$/.test(src.trim()))
  const cleanKey = src?.trim().replace(/^\.\//, '') ?? ''
  const [resolvedSrc, setResolvedSrc] = useState<string | null>(() => {
    if (!isWorkspaceAsset) return src ?? null
    return assetDataUrlCache.get(cleanKey) ?? null
  })
  const [failed, setFailed] = useState(false)
  const [zoomed, setZoomed] = useState(false)

  useEffect(() => {
    if (!isWorkspaceAsset) {
      setResolvedSrc(src ?? null)
      setFailed(false)
      return
    }
    const cached = assetDataUrlCache.get(cleanKey)
    if (cached) {
      setResolvedSrc(cached)
      setFailed(false)
      return
    }
    let cancelled = false
    window.waterproof?.kb
      ?.readAsset?.(cleanKey)
      .then((res) => {
        if (cancelled) return
        if (res?.dataUrl) {
          assetDataUrlCache.set(cleanKey, res.dataUrl)
          setResolvedSrc(res.dataUrl)
          setFailed(false)
        } else {
          setFailed(true)
        }
      })
      .catch(() => {
        if (!cancelled) setFailed(true)
      })
    return () => {
      cancelled = true
    }
  }, [src, isWorkspaceAsset, cleanKey])

  if (failed || !resolvedSrc) {
    return (
      <span className="my-2 inline-flex items-center gap-1.5 rounded-md border border-dashed border-[var(--wp-border-strong)] bg-[var(--wp-sub)] px-3 py-1.5 font-mono text-[11.5px] text-[var(--wp-text-muted)]">
        {failed ? `图片加载失败：${alt || src}` : `加载工作区图片 ${alt || cleanKey}...`}
      </span>
    )
  }

  return (
    <>
      <span className="my-3 block">
        <img
          src={resolvedSrc}
          alt={alt || ''}
          onClick={() => setZoomed(true)}
          title="点击放大查看图片"
          className="max-h-[480px] max-w-full cursor-zoom-in rounded-lg border border-[var(--wp-border)] bg-[var(--wp-sub)] object-contain shadow-xs transition hover:border-[var(--wp-accent)]/50"
        />
        {alt && alt !== 'image' && (
          <span className="mt-1 block text-[11.5px] text-[var(--wp-text-faint)]">{alt}</span>
        )}
      </span>
      {zoomed && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-6 backdrop-blur-xs"
          onClick={() => setZoomed(false)}
        >
          <div
            className="relative max-h-[90vh] max-w-[90vw] overflow-auto rounded-xl border border-[var(--wp-border)] bg-[var(--wp-elevated)] p-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setZoomed(false)}
              className="absolute top-3 right-3 rounded-md bg-black/50 p-1 text-white hover:bg-black/75"
              aria-label="关闭大图预览"
            >
              <X className="h-4 w-4" />
            </button>
            <img
              src={resolvedSrc}
              alt={alt || ''}
              className="max-h-[82vh] max-w-[85vw] rounded object-contain"
            />
          </div>
        </div>
      )}
    </>
  )
}

export const MarkdownRenderer: React.FC<MarkdownRendererProps> = ({
  content,
  onEntityClick,
  compact = false
}) => {
  const prepared = useMemo(() => preprocessMarkdown(content), [content])

  return (
    <div className={`wp-prose ${compact ? 'text-[13.5px]' : ''}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[rehypeKatex, rehypeHighlight]}
        components={{
          h1({ children, ...props }) {
            return (
              <h1 data-wp-heading="true" className="scroll-mt-5" {...props}>
                {children}
              </h1>
            )
          },
          h2({ children, ...props }) {
            return (
              <h2 data-wp-heading="true" className="scroll-mt-5" {...props}>
                {children}
              </h2>
            )
          },
          h3({ children, ...props }) {
            return (
              <h3 data-wp-heading="true" className="scroll-mt-5" {...props}>
                {children}
              </h3>
            )
          },
          img({ src, alt }) {
            return <WorkspaceAssetImage src={src} alt={alt} />
          },
          a({ href, children }) {
            if (href?.startsWith('waterproof-entity://')) {
              const entity = decodeURIComponent(href.replace('waterproof-entity://', ''))
              return (
                <button
                  type="button"
                  onClick={() => onEntityClick?.(entity)}
                  className="mx-0.5 inline-flex items-center rounded bg-[var(--wp-accent-soft)] px-1.5 py-0.2 font-medium text-[var(--wp-accent-text)] transition hover:opacity-85"
                >
                  {children}
                </button>
              )
            }
            return (
              <a
                href={href}
                target="_blank"
                rel="noreferrer"
                className="text-[var(--wp-accent-text)] underline decoration-[var(--wp-accent)]/40 underline-offset-3 hover:decoration-[var(--wp-accent)]"
              >
                {children}
              </a>
            )
          },
          blockquote({ children }) {
            const plain = extractPlainText(children).trim()
            const match = plain.match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION|INFO)\]\s*/i)
            if (match) {
              const kind = match[1].toUpperCase()
              const style = CALLOUT_STYLES[kind] ?? CALLOUT_STYLES.NOTE
              const bodyText = plain.slice(match[0].length)
              return (
                <div
                  className={`my-3.5 rounded-r-lg border border-[var(--wp-border)] border-l-[3px] ${style.border} ${style.bg} px-4 py-3`}
                >
                  <div
                    className={`mb-1 flex items-center gap-1.5 text-[12px] font-semibold ${style.titleColor}`}
                  >
                    {style.icon}
                    <span>{style.label}</span>
                  </div>
                  <div className="text-[13px] leading-relaxed text-[var(--wp-text)]">
                    {bodyText}
                  </div>
                </div>
              )
            }
            return (
              <blockquote className="my-3.5 border-l-2 border-[var(--wp-accent)]/50 pl-4 text-[var(--wp-text-secondary)]">
                {children}
              </blockquote>
            )
          },
          code({ className, children, ...props }) {
            const match = /language-([^\s]+)/.exec(className || '')
            const lang = match?.[1]?.toLowerCase() ?? ''
            const rawText = extractPlainText(children).replace(/\n$/, '')
            const isBlock = Boolean(match) || rawText.includes('\n')

            if (!isBlock) {
              return (
                <code
                  className="rounded bg-[var(--wp-hover)] px-1.5 py-0.5 font-mono text-[12.5px] text-[var(--wp-accent-text)]"
                  {...props}
                >
                  {children}
                </code>
              )
            }

            if (lang === 'mermaid') {
              return <MermaidDiagram code={rawText} />
            }

            return (
              <CodeBlockWithCopy language={lang} rawText={rawText}>
                <code className={className} {...props}>
                  {children}
                </code>
              </CodeBlockWithCopy>
            )
          },
          pre({ children }) {
            // 代码块包装由上面 code() 组件统一接管，避免套双层 <pre>
            return <>{children}</>
          }
        }}
      >
        {prepared}
      </ReactMarkdown>
    </div>
  )
}
