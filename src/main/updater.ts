import { app, net, shell } from 'electron'
import { autoUpdater } from 'electron-updater'
import type { AppUpdateState } from '../core/types'

const GITHUB_OWNER = 'civilization-os'
const GITHUB_REPO = 'Waterproof'
const RELEASES_PAGE_URL = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases`
const LATEST_RELEASE_API = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`

function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split(/[-+]/)[0].split('.').map(Number)
  const pb = b.replace(/^v/i, '').split(/[-+]/)[0].split('.').map(Number)
  const len = Math.max(pa.length, pb.length)
  for (let i = 0; i < len; i++) {
    const na = pa[i] || 0
    const nb = pb[i] || 0
    if (na > nb) return 1
    if (na < nb) return -1
  }
  return 0
}

function formatReleaseNotes(notes: unknown): string | undefined {
  if (!notes) return undefined
  if (typeof notes === 'string') {
    return notes.replace(/<[^>]+>/g, '').trim()
  }
  if (Array.isArray(notes)) {
    const joined = notes
      .map((item) => {
        if (item && typeof item === 'object' && 'note' in item) {
          return String((item as { note?: string }).note ?? '')
        }
        return ''
      })
      .filter(Boolean)
      .join('\n')
      .replace(/<[^>]+>/g, '')
      .trim()
    return joined || undefined
  }
  return undefined
}

/**
 * 桌面端软件更新管理器：
 * - 已打包运行态使用 electron-updater 对接 GitHub Releases (latest.yml + blockmap + exe)
 * - 开发运行态通过 GitHub Releases API 检查最新版本并支持跳转发布页
 */
export class AppUpdaterManager {
  private state: AppUpdateState
  private onChange?: (state: AppUpdateState) => void
  private onBeforeInstall?: () => void
  private initialized = false

  constructor(callbacks?: {
    onChange?: (state: AppUpdateState) => void
    onBeforeInstall?: () => void
  }) {
    this.onChange = callbacks?.onChange
    this.onBeforeInstall = callbacks?.onBeforeInstall
    this.state = {
      currentVersion: app.getVersion(),
      status: 'idle',
      releaseUrl: RELEASES_PAGE_URL
    }
  }

  public getState(): AppUpdateState {
    return { ...this.state }
  }

  private setState(patch: Partial<AppUpdateState>): AppUpdateState {
    this.state = {
      ...this.state,
      currentVersion: app.getVersion(),
      ...patch
    }
    this.onChange?.(this.getState())
    return this.getState()
  }

  public init() {
    if (this.initialized || !app.isPackaged) return
    this.initialized = true

    autoUpdater.autoDownload = false
    autoUpdater.autoInstallOnAppQuit = true
    autoUpdater.allowDowngrade = false

    autoUpdater.on('checking-for-update', () => {
      this.setState({
        status: 'checking',
        error: undefined,
        message: '正在向 GitHub Releases 查询最新版本...'
      })
    })

    autoUpdater.on('update-available', (info) => {
      this.setState({
        status: 'available',
        latestVersion: info.version,
        releaseNotes: formatReleaseNotes(info.releaseNotes),
        releaseUrl: `${RELEASES_PAGE_URL}/tag/v${info.version.replace(/^v/i, '')}`,
        checkedAt: new Date().toISOString(),
        error: undefined,
        message: `发现新版本 v${info.version}，可点击下载安装。`
      })
    })

    autoUpdater.on('update-not-available', (info) => {
      this.setState({
        status: 'not-available',
        latestVersion: info.version,
        checkedAt: new Date().toISOString(),
        error: undefined,
        message: `当前已是最新版本 v${this.state.currentVersion}`
      })
    })

    autoUpdater.on('download-progress', (progress) => {
      this.setState({
        status: 'downloading',
        downloadProgress: Math.round(progress.percent),
        transferredMB: Number((progress.transferred / 1024 / 1024).toFixed(1)),
        totalMB: Number((progress.total / 1024 / 1024).toFixed(1)),
        error: undefined,
        message: `正在下载更新包 ${Math.round(progress.percent)}%...`
      })
    })

    autoUpdater.on('update-downloaded', (info) => {
      this.setState({
        status: 'downloaded',
        latestVersion: info.version,
        downloadProgress: 100,
        error: undefined,
        message: `新版本 v${info.version} 已下载就绪，重启即可完成升级。`
      })
    })

    autoUpdater.on('error', (err) => {
      const raw = err?.message || String(err)
      const friendly = /404|Cannot find latest\.yml|No published versions/i.test(raw)
        ? 'GitHub 仓库暂未发布带 latest.yml 的 Release 版本（请先推送 v* 标签触发 CI/CD 发布）'
        : raw
      this.setState({
        status: 'error',
        checkedAt: new Date().toISOString(),
        error: friendly,
        message: undefined
      })
    })
  }

  public async checkForUpdates(silent = false): Promise<AppUpdateState> {
    this.init()

    if (!app.isPackaged) {
      return this.checkViaGitHubApi(silent)
    }

    try {
      this.setState({
        status: 'checking',
        error: undefined,
        message: '正在向 GitHub Releases 查询最新版本...'
      })
      await autoUpdater.checkForUpdates()
      return this.getState()
    } catch (err) {
      if (silent) {
        return this.setState({ status: 'idle', error: undefined, message: undefined })
      }
      const raw = err instanceof Error ? err.message : String(err)
      return this.setState({
        status: 'error',
        checkedAt: new Date().toISOString(),
        error: /404|latest\.yml/i.test(raw)
          ? 'GitHub 仓库暂未发布正式 Release 更新清单 (latest.yml)'
          : raw
      })
    }
  }

  private async checkViaGitHubApi(silent: boolean): Promise<AppUpdateState> {
    try {
      this.setState({
        status: 'checking',
        error: undefined,
        message: '正在通过 GitHub Releases API 检查版本...'
      })
      const res = await net.fetch(LATEST_RELEASE_API, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': `${GITHUB_REPO}-Updater`
        }
      })
      if (res.status === 404) {
        return this.setState({
          status: 'not-available',
          checkedAt: new Date().toISOString(),
          message: '仓库暂未发布任何 GitHub Release（本地开发模式已连接检查通道）'
        })
      }
      if (!res.ok) {
        throw new Error(`GitHub API HTTP ${res.status}`)
      }
      const json = (await res.json()) as {
        tag_name?: string
        html_url?: string
        body?: string
      }
      const remoteVer = (json.tag_name || '').replace(/^v/i, '')
      const curVer = app.getVersion()
      if (remoteVer && compareSemver(remoteVer, curVer) > 0) {
        return this.setState({
          status: 'available',
          latestVersion: remoteVer,
          releaseNotes: json.body?.slice(0, 500),
          releaseUrl: json.html_url || RELEASES_PAGE_URL,
          checkedAt: new Date().toISOString(),
          message: `发现 GitHub 新版本 v${remoteVer}（当前为开发运行态，可打开 Release 下载安装包）`
        })
      }
      return this.setState({
        status: 'not-available',
        latestVersion: remoteVer || curVer,
        releaseUrl: json.html_url || RELEASES_PAGE_URL,
        checkedAt: new Date().toISOString(),
        message: `当前已是最新版本 v${curVer}`
      })
    } catch (err) {
      if (silent) {
        return this.setState({ status: 'idle', error: undefined, message: undefined })
      }
      return this.setState({
        status: 'error',
        checkedAt: new Date().toISOString(),
        error: err instanceof Error ? err.message : String(err)
      })
    }
  }

  public async downloadUpdate(): Promise<AppUpdateState> {
    if (!app.isPackaged) {
      await shell.openExternal(this.state.releaseUrl)
      return this.getState()
    }
    try {
      this.setState({
        status: 'downloading',
        downloadProgress: 0,
        error: undefined,
        message: '正在准备下载更新包...'
      })
      await autoUpdater.downloadUpdate()
      return this.getState()
    } catch (err) {
      return this.setState({
        status: 'error',
        error: err instanceof Error ? err.message : String(err)
      })
    }
  }

  public async quitAndInstall(): Promise<void> {
    if (!app.isPackaged) {
      await shell.openExternal(this.state.releaseUrl)
      return
    }
    this.onBeforeInstall?.()
    autoUpdater.quitAndInstall(false, true)
  }
}
