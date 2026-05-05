import { clipboard, contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("atlas", {
  platform: process.platform,
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node
  },
  app: {
    windowAction: (action: string) => ipcRenderer.invoke("app:window-action", action)
  },
  workspace: {
    openFolder: () => ipcRenderer.invoke("workspace:open-folder"),
    refresh: () => ipcRenderer.invoke("workspace:refresh"),
    readFile: (filePath: string) => ipcRenderer.invoke("workspace:read-file", filePath),
    writeFile: (filePath: string, content: string) => ipcRenderer.invoke("workspace:write-file", filePath, content),
    saveFileAs: (content: string, suggestedName: string) => ipcRenderer.invoke("workspace:save-file-as", content, suggestedName),
    createFile: (args: unknown) => ipcRenderer.invoke("workspace:create-file", args),
    createFolder: (args: unknown) => ipcRenderer.invoke("workspace:create-folder", args),
    createWorkspaceFolder: (folderPath: string) => ipcRenderer.invoke("workspace:create-workspace-folder", folderPath),
    createFolderPath: (folderPath: string) => ipcRenderer.invoke("workspace:create-folder-path", folderPath),
    writeGeneratedFile: (args: unknown) => ipcRenderer.invoke("workspace:write-generated-file", args),
    renamePath: (targetPath: string, newName: string) => ipcRenderer.invoke("workspace:rename-path", targetPath, newName),
    deletePath: (targetPath: string) => ipcRenderer.invoke("workspace:delete-path", targetPath),
    searchText: (query: string) => ipcRenderer.invoke("workspace:search-text", query)
  },
  terminal: {
    create: (args: unknown) => ipcRenderer.invoke("terminal:create", args),
    write: (sessionId: string, data: string) => ipcRenderer.invoke("terminal:write", sessionId, data),
    resize: (sessionId: string, cols: number, rows: number) => ipcRenderer.invoke("terminal:resize", sessionId, cols, rows),
    close: (sessionId: string) => ipcRenderer.invoke("terminal:close", sessionId),
    onData: (callback: (event: unknown) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, payload: unknown) => { callback(payload); };
      ipcRenderer.on("terminal:data", listener);
      return () => { ipcRenderer.removeListener("terminal:data", listener); };
    },
    onExit: (callback: (event: unknown) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, payload: unknown) => { callback(payload); };
      ipcRenderer.on("terminal:exit", listener);
      return () => { ipcRenderer.removeListener("terminal:exit", listener); };
    }
  },
  model: {
    getState: () => ipcRenderer.invoke("model:get-state"),
    browseModel: () => ipcRenderer.invoke("model:browse-model"),
    browseServerBinary: () => ipcRenderer.invoke("model:browse-server-binary"),
    start: (args: unknown) => ipcRenderer.invoke("model:start", args),
    stop: () => ipcRenderer.invoke("model:stop"),
    onState: (callback: (state: unknown) => void) => {
      const listener = (_event: Electron.IpcRendererEvent, payload: unknown) => {
        callback(payload);
      };
      ipcRenderer.on("model:state", listener);
      return () => {
        ipcRenderer.removeListener("model:state", listener);
      };
    }
  },
  chat: {
    send: (args: unknown) => ipcRenderer.invoke("chat:send", args)
  },
  extensions: {
    list: () => ipcRenderer.invoke("extensions:list"),
    createExample: () => ipcRenderer.invoke("extensions:create-example"),
    createSdkDocs: () => ipcRenderer.invoke("extensions:create-sdk-docs"),
    createMarkdownFormatter: () => ipcRenderer.invoke("extensions:create-markdown-formatter"),
    installFromZip: () => ipcRenderer.invoke("extensions:install-zip"),
    installFromFolder: () => ipcRenderer.invoke("extensions:install-folder"),
    exportAsZip: (id: string) => ipcRenderer.invoke("extensions:export-zip", id),
    createGeneratedFolder: (folderName: string) =>
      ipcRenderer.invoke("extensions:create-generated-folder", folderName),
    writeGeneratedFile: (args: unknown) =>
      ipcRenderer.invoke("extensions:write-generated-file", args),
    openFolder: () => ipcRenderer.invoke("extensions:open-folder"),
    setEnabled: (id: string, enabled: boolean) =>
      ipcRenderer.invoke("extensions:set-enabled", id, enabled),
    readManifest: (id: string) =>
      ipcRenderer.invoke("extensions:read-manifest", id),
    writeManifest: (id: string, content: string) =>
      ipcRenderer.invoke("extensions:write-manifest", id, content),
    runCommand: (commandId: string, args?: unknown) =>
      ipcRenderer.invoke("extensions:run-command", commandId, args),
    deleteExtension: (id: string) =>
      ipcRenderer.invoke("extensions:delete", id)
  },
  clipboard: {
    readText: () => clipboard.readText(),
    writeText: (text: string) => clipboard.writeText(text)
  }
});