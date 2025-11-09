import { contextBridge, ipcRenderer } from "electron";

type DirectorySelectedHandler = (directory: string | null) => void;
type FileEventHandler = (payload: {
    event: string;
    path: string;
    relativePath: string;
    timestamp: string;
}) => void;
type SidecarStatusHandler = (payload: { status: "starting" | "ready" }) => void;
type ProjectResolvedHandler = (
    payload: { id: string; name: string; root_path: string } | null
) => void;

type ApiRequestOptions = {
    path: string;
    method?: string;
    body?: unknown;
    headers?: Record<string, string>;
};

const API_BASE_URL = process.env.CREATORFLOW_API_URL ?? "http://localhost:8000";

const on = <T>(channel: string, listener: (payload: T) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: T) =>
        listener(payload);
    ipcRenderer.on(channel, handler);
    return () => ipcRenderer.removeListener(channel, handler);
};

contextBridge.exposeInMainWorld("electronAPI", {
    chooseDirectory: () =>
        ipcRenderer.invoke("dialog:choose-directory") as Promise<string | null>,
    onDirectorySelected: (callback: DirectorySelectedHandler) =>
        on("watcher:selected", callback),
    onFileEvent: (callback: FileEventHandler) => on("watcher:event", callback),
    onSidecarStatus: (callback: SidecarStatusHandler) =>
        on("sidecar:status", callback),
    onProjectResolved: (callback: ProjectResolvedHandler) =>
        on("watcher:project", callback),
    refreshProject: () =>
        ipcRenderer.invoke("watcher:refresh-project") as Promise<{
            id: string;
            name: string;
            root_path: string;
        } | null>,
    apiBaseUrl: API_BASE_URL,
    apiRequest: (options: ApiRequestOptions) =>
        ipcRenderer.invoke("api:request", options) as Promise<unknown>,
});
