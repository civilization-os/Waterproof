# Waterproof Windows 安装包设计规范与构建说明

## 1. 业界标准安装包特性（非默认 One-Click 配置）

本项目未采用简陋的一键直装（`oneClick: true`），而是通过 [electron-builder.yml](../electron-builder.yml) 与定制脚本 [build/installer.nsh](../build/installer.nsh) 实现符合 Windows 桌面端标准规范的 NSIS 安装向导：

| 规范项 | 配置与实现说明 |
| --- | --- |
| **多步交互式安装向导** | `oneClick: false`、`allowToChangeInstallationDirectory: true`，支持用户自由选择安装磁盘与目录（如 `D:\Program Files\Waterproof`） |
| **安装作用域可选** | `perMachine: false` + `allowElevation: true`，默认无需管理员权限即可为当前用户安装，也可在向导中提权为本机所有用户安装 |
| **多语言许可协议页** | 通过 `build/license_zh_CN.txt` 与 `build/license_en_US.txt`（UTF-8 BOM）按系统语言自动展示本地知识库隐私边界与 MIT 开源许可 |
| **多分辨率图标与品牌向导位图** | 由 [scripts/generate-win-assets.py](../scripts/generate-win-assets.py) 生成含 `16~256px` 的 `build/icon.ico`、侧边栏 `164×314` BMP 与顶部横幅 `150×57` BMP |
| **后台托盘进程冲突防护** | `customInit` 自动检测后台运行的 `Waterproof.exe`（可能正在提供 MCP 服务），弹窗确认后温和结束旧进程再覆盖安装 |
| **卸载无打扰保护** | `deleteAppDataOnUninstall: false`，卸载仅清理程序与注册表项，不弹窗打扰也不删除 `%APPDATA%\waterproof-kb`；数据清空与重置统一在应用「设置」中操作 |
| **独立打包版 stdio MCP 入口** | 通过 [scripts/build-stdio-cli.mjs](../scripts/build-stdio-cli.mjs) 将 `src/mcp/stdio.ts` 打包为单文件 `resources/bin/waterproof-mcp.cjs`，并附带 `waterproof-mcp.cmd`（基于 `ELECTRON_RUN_AS_NODE=1`），终端用户**无需全局安装 Node.js** 即可在 Cursor / Claude Desktop 中拉起 `stdio` MCP |
| **系统集成与协议注册** | 注册 `waterproof://` URI 深链协议、写入 `App Paths\waterproof-mcp.cmd` 与“应用与功能”完整元数据，主进程启用 `requestSingleInstanceLock` 单实例锁 |

---

## 2. 本地打包命令（Windows PowerShell）

```powershell
# 1. （可选）重新生成 .ico 图标与 NSIS 向导位图
pnpm build:assets

# 2. 完整打包：编译主进程/渲染进程 + 打包独立 stdio CLI + 生成 Windows NSIS 安装包
pnpm dist:win

# 如处于国内网络环境，推荐带上镜像环境变量加快 electron-builder 缓存拉取：
$env:ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"
$env:ELECTRON_BUILDER_BINARIES_MIRROR="https://npmmirror.com/mirrors/electron-builder-binaries/"
pnpm dist:win
```

输出产物位于 `release/` 目录：
- `release/Waterproof-Setup-<version>-win-x64.exe`：标准 Windows x64 安装包
- `release/win-unpacked/`：免安装解包目录（可用于直接测试或制作绿色版）

---

## 3. 代码签名（Authenticode）接入说明

当前本地构建产物为未签名安装包（首次在他人电脑运行可能触发 Windows SmartScreen 提示）。正式对外发布时，只需在环境变量中注入代码签名证书即可自动由 `electron-builder` 完成签名：

```powershell
$env:CSC_LINK="C:\path\to\codesign-cert.pfx"
$env:CSC_KEY_PASSWORD="<证书密码>"
pnpm dist:win
```

---

## 4. GitHub Actions CI/CD 自动构建与应用内更新

已配置 [.github/workflows/ci-release.yml](../.github/workflows/ci-release.yml) 并与 [electron-builder.yml](../electron-builder.yml) 中的 `publish`（GitHub Releases）联动：

1. **常规推送（`push` 到 `main` / `pull_request`）**：
   - 自动在 `windows-latest` 执行 `pnpm typecheck`、`pnpm test`、`pnpm build`、`pnpm build:stdio` 与打包校验，并把测试安装包上传到 Workflow Artifacts。
2. **正式发版（推送 `v*` 标签，例如 `v1.0.1`，或手动触发勾选 `publish_release`）**：
   - 自动把标签版本号同步到 `package.json`，生成 `Waterproof-Setup-<version>-win-x64.exe`、`.blockmap` 与 `latest.yml`，并自动创建 GitHub Release 上传附件。
3. **桌面端应用内检查与更新**：
   - 主进程通过 [updater.ts](../src/main/updater.ts)（`electron-updater` + GitHub Releases API 兼容回退）与「设置 → 版本与 GitHub Release 更新」联动，支持检查新版本、显示下载进度及重启一键安装。
