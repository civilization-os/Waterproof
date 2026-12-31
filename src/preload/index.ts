import { contextBridge, ipcRenderer } from 'electron'
import type {
  ChangeRequest,
  CollabHostStatus,
  DiscoveredProjectBeacon,
  McpCallLog,
  McpServerStatus,
  WaterproofApi,
  WorkspaceListSnapshot
} from '../core/types'

const api: WaterproofApi = {
  workspace: {
    list: () => ipcRenderer.invoke('workspace:list'),
    switch: (workspaceId) => ipcRenderer.invoke('workspace:switch', workspaceId),
    create: (input) => ipcRenderer.invoke('workspace:create', input),
    update: (workspaceId, patch) => ipcRenderer.invoke('workspace:update', workspaceId, patch),
    delete: (workspaceId) => ipcRenderer.invoke('workspace:delete', workspaceId),
    getMembers: (workspaceId) => ipcRenderer.invoke('workspace:getMembers', workspaceId),
    getOpLog: (workspaceId, limit) => ipcRenderer.invoke('workspace:getOpLog', workspaceId, limit),
    onChanged: (cb) => {
      const listener = (_: Electron.IpcRendererEvent, payload: WorkspaceListSnapshot) => cb(payload)
      ipcRenderer.on('workspace:changed', listener)
      return () => ipcRenderer.removeListener('workspace:changed', listener)
    }
  },
  identity: {
    get: () => ipcRenderer.invoke('identity:get'),
    update: (patch) => ipcRenderer.invoke('identity:update', patch)
  },
  collab: {
    getHostStatus: () => ipcRenderer.invoke('collab:getHostStatus'),
    listDiscovered: () => ipcRenderer.invoke('collab:listDiscovered'),
    refreshDiscovery: () => ipcRenderer.invoke('collab:refreshDiscovery'),
    probeEndpoint: (input) => ipcRenderer.invoke('collab:probeEndpoint', input),
    joinProject: (input) => ipcRenderer.invoke('collab:joinProject', input),
    syncWorkspace: (workspaceId) => ipcRenderer.invoke('collab:syncWorkspace', workspaceId),
    leaveWorkspace: (workspaceId) => ipcRenderer.invoke('collab:leaveWorkspace', workspaceId),
    approveMember: (workspaceId, memberId, role) =>
      ipcRenderer.invoke('collab:approveMember', workspaceId, memberId, role),
    rejectMember: (workspaceId, memberId) =>
      ipcRenderer.invoke('collab:rejectMember', workspaceId, memberId),
    setMemberRole: (workspaceId, memberId, role) =>
      ipcRenderer.invoke('collab:setMemberRole', workspaceId, memberId, role),
    removeMember: (workspaceId, memberId) =>
      ipcRenderer.invoke('collab:removeMember', workspaceId, memberId),
    onDiscoveredChanged: (cb) => {
      const listener = (_: Electron.IpcRendererEvent, beacons: DiscoveredProjectBeacon[]) =>
        cb(beacons)
      ipcRenderer.on('collab:discovered-changed', listener)
      return () => ipcRenderer.removeListener('collab:discovered-changed', listener)
    },
    onHostStatusChanged: (cb) => {
      const listener = (_: Electron.IpcRendererEvent, status: CollabHostStatus) => cb(status)
      ipcRenderer.on('collab:host-status-changed', listener)
      return () => ipcRenderer.removeListener('collab:host-status-changed', listener)
    }
  },
  cr: {
    list: (workspaceId) => ipcRenderer.invoke('cr:list', workspaceId),
    create: (workspaceId, input) => ipcRenderer.invoke('cr:create', workspaceId, input),
    comment: (workspaceId, crId, body) =>
      ipcRenderer.invoke('cr:comment', workspaceId, crId, body),
    review: (workspaceId, crId, input) =>
      ipcRenderer.invoke('cr:review', workspaceId, crId, input),
    onChanged: (cb) => {
      const listener = (
        _: Electron.IpcRendererEvent,
        payload: { workspaceId: string; list: ChangeRequest[] }
      ) => cb(payload)
      ipcRenderer.on('cr:changed', listener)
      return () => ipcRenderer.removeListener('cr:changed', listener)
    }
  },
  kb: {
    getSnapshot: () => ipcRenderer.invoke('kb:getSnapshot'),
    getDocChunks: (docId) => ipcRenderer.invoke('kb:getDocChunks', docId),
    getDocVersions: (docId) => ipcRenderer.invoke('kb:getDocVersions', docId),
    tagDocVersion: (docId, versionId, tag) =>
      ipcRenderer.invoke('kb:tagDocVersion', docId, versionId, tag),
    restoreDocVersion: (docId, versionId) =>
      ipcRenderer.invoke('kb:restoreDocVersion', docId, versionId),
    createCollection: (name, description, mcpExposed) =>
      ipcRenderer.invoke('kb:createCollection', name, description, mcpExposed),
    deleteCollection: (collectionId) =>
      ipcRenderer.invoke('kb:deleteCollection', collectionId),
    createFolder: (collectionId, folderPath) =>
      ipcRenderer.invoke('kb:createFolder', collectionId, folderPath),
    renameFolder: (collectionId, oldFolderPath, newFolderPath) =>
      ipcRenderer.invoke('kb:renameFolder', collectionId, oldFolderPath, newFolderPath),
    deleteFolder: (collectionId, folderPath) =>
      ipcRenderer.invoke('kb:deleteFolder', collectionId, folderPath),
    moveDocument: (docId, targetFolderPath) =>
      ipcRenderer.invoke('kb:moveDocument', docId, targetFolderPath),
    moveDocumentTo: (docId, targetCollectionId, targetFolderPath) =>
      ipcRenderer.invoke('kb:moveDocumentTo', docId, targetCollectionId, targetFolderPath),
    renameDocument: (docId, newTitle, newFileName) =>
      ipcRenderer.invoke('kb:renameDocument', docId, newTitle, newFileName),
    saveAsset: (fileName, dataBase64OrDataUrl, mimeTypeHint) =>
      ipcRenderer.invoke('kb:saveAsset', fileName, dataBase64OrDataUrl, mimeTypeHint),
    readAsset: (relativePath) => ipcRenderer.invoke('kb:readAsset', relativePath),
    toggleCollectionMcp: (collectionId, exposed) =>
      ipcRenderer.invoke('kb:toggleCollectionMcp', collectionId, exposed),
    upsertDocument: (input) => ipcRenderer.invoke('kb:upsertDocument', input),
    deleteDocument: (docId) => ipcRenderer.invoke('kb:deleteDocument', docId),
    importFilesDialog: (collectionId, targetFolder) =>
      ipcRenderer.invoke('kb:importFilesDialog', collectionId, targetFolder),
    importFolderDialog: (collectionId, targetFolder) =>
      ipcRenderer.invoke('kb:importFolderDialog', collectionId, targetFolder),
    resetDemoData: () => ipcRenderer.invoke('kb:resetDemoData'),
    clearAllData: () => ipcRenderer.invoke('kb:clearAllData'),
    getTrash: () => ipcRenderer.invoke('kb:getTrash'),
    restoreTrashItem: (trashId) => ipcRenderer.invoke('kb:restoreTrashItem', trashId),
    purgeTrashItem: (trashId) => ipcRenderer.invoke('kb:purgeTrashItem', trashId),
    emptyTrash: () => ipcRenderer.invoke('kb:emptyTrash'),
    onChanged: (cb) => {
      const listener = () => cb()
      ipcRenderer.on('kb:changed', listener)
      return () => ipcRenderer.removeListener('kb:changed', listener)
    }
  },
  rag: {
    search: (options) => ipcRenderer.invoke('rag:search', options),
    getProfile: () => ipcRenderer.invoke('rag:getProfile'),
    updateProfile: (partial) => ipcRenderer.invoke('rag:updateProfile', partial)
  },
  mcp: {
    getState: () => ipcRenderer.invoke('mcp:getState'),
    toggleServer: (enabled) => ipcRenderer.invoke('mcp:toggleServer', enabled),
    toggleTool: (toolName, enabled) => ipcRenderer.invoke('mcp:toggleTool', toolName, enabled),
    updateConfig: (partial) => ipcRenderer.invoke('mcp:updateConfig', partial),
    clearLogs: () => ipcRenderer.invoke('mcp:clearLogs'),
    runSelfTest: (query) => ipcRenderer.invoke('mcp:runSelfTest', query),
    onLogAdded: (cb) => {
      const listener = (_: Electron.IpcRendererEvent, log: McpCallLog) => cb(log)
      ipcRenderer.on('mcp:log-added', listener)
      return () => ipcRenderer.removeListener('mcp:log-added', listener)
    },
    onStatusChanged: (cb) => {
      const listener = (_: Electron.IpcRendererEvent, status: McpServerStatus) => cb(status)
      ipcRenderer.on('mcp:status-changed', listener)
      return () => ipcRenderer.removeListener('mcp:status-changed', listener)
    }
  },
  app: {
    platform: process.platform,
    setTheme: (resolvedTheme, preference) =>
      ipcRenderer.invoke('app:setTheme', resolvedTheme, preference),
    getUpdateState: () => ipcRenderer.invoke('app:getUpdateState'),
    checkForUpdates: () => ipcRenderer.invoke('app:checkForUpdates'),
    downloadUpdate: () => ipcRenderer.invoke('app:downloadUpdate'),
    quitAndInstallUpdate: () => ipcRenderer.invoke('app:quitAndInstallUpdate'),
    openExternal: (url) => ipcRenderer.invoke('app:openExternal', url),
    testNetworkProxy: () => ipcRenderer.invoke('app:testNetworkProxy'),
    onUpdateChanged: (cb) => {
      const listener = (
        _: Electron.IpcRendererEvent,
        payload: Parameters<Parameters<WaterproofApi['app']['onUpdateChanged']>[0]>[0]
      ) => cb(payload)
      ipcRenderer.on('app:update-changed', listener)
      return () => ipcRenderer.removeListener('app:update-changed', listener)
    }
  },
  models: {
    getState: () => ipcRenderer.invoke('models:getState'),
    setTier: (tier) => ipcRenderer.invoke('models:setTier', tier),
    setMirror: (mirror) => ipcRenderer.invoke('models:setMirror', mirror),
    setLlmDisambiguation: (enabled) =>
      ipcRenderer.invoke('models:setLlmDisambiguation', enabled),
    downloadModel: (modelId) => ipcRenderer.invoke('models:downloadModel', modelId),
    downloadTierBundle: (tier) => ipcRenderer.invoke('models:downloadTierBundle', tier),
    cancelDownload: (modelId) => ipcRenderer.invoke('models:cancelDownload', modelId),
    deleteModel: (modelId) => ipcRenderer.invoke('models:deleteModel', modelId),
    importCustomGguf: (role) => ipcRenderer.invoke('models:importCustomGguf', role),
    reindexAllDocuments: () => ipcRenderer.invoke('models:reindexAllDocuments'),
    onDownloadProgress: (cb) => {
      const listener = (
        _: Electron.IpcRendererEvent,
        payload: Parameters<Parameters<WaterproofApi['models']['onDownloadProgress']>[0]>[0]
      ) => cb(payload)
      ipcRenderer.on('models:download-progress', listener)
      return () => ipcRenderer.removeListener('models:download-progress', listener)
    },
    onEngineChanged: (cb) => {
      const listener = (
        _: Electron.IpcRendererEvent,
        status: Parameters<Parameters<WaterproofApi['models']['onEngineChanged']>[0]>[0]
      ) => cb(status)
      ipcRenderer.on('models:engine-changed', listener)
      return () => ipcRenderer.removeListener('models:engine-changed', listener)
    }
  }
}

contextBridge.exposeInMainWorld('waterproof', api)
