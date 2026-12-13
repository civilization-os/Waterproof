import fs from 'node:fs'
import path from 'node:path'
import { build } from 'esbuild'

const outDir = path.resolve('resources', 'bin')
fs.mkdirSync(outDir, { recursive: true })

// 1. 打包独立 MCP stdio 入口 (CJS, 内置除原生二进制外所有依赖)
await build({
  entryPoints: [path.resolve('src', 'mcp', 'stdio.ts')],
  outfile: path.join(outDir, 'waterproof-mcp.cjs'),
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  minify: true,
  sourcemap: false,
  banner: {
    js: '// Waterproof standalone MCP stdio server (bundled for Electron ELECTRON_RUN_AS_NODE)'
  }
})

// 2. 打包独立 llama.cpp 推理 Worker (ESM, external node-llama-cpp 以便加载解压原生 prebuilt)
await build({
  entryPoints: [path.resolve('src', 'llama', 'worker.ts')],
  outfile: path.join(outDir, 'llama-worker.mjs'),
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  external: ['node-llama-cpp'],
  minify: false,
  sourcemap: false,
  banner: {
    js: '// Waterproof isolated llama.cpp inference worker'
  }
})

// Windows CLI 包装器：借助安装包内自带的 Electron 运行时以纯 Node 模式静默启动 stdio MCP
const cmdContent = `@echo off
setlocal
set "ELECTRON_RUN_AS_NODE=1"
"%~dp0..\\..\\Waterproof.exe" "%~dp0waterproof-mcp.cjs" %*
`
fs.writeFileSync(path.join(outDir, 'waterproof-mcp.cmd'), cmdContent, 'utf-8')
console.log('[build-stdio-cli] Generated waterproof-mcp.cjs, waterproof-mcp.cmd, and llama-worker.mjs')
