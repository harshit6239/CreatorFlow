/**
 * This file will automatically be loaded by webpack and run in the "renderer" context.
 * To learn more about the differences between the "main" and the "renderer" context in
 * Electron, visit:
 *
 * https://electronjs.org/docs/latest/tutorial/process-model
 *
 * By default, Node.js integration in this file is disabled. When enabling Node.js integration
 * in a renderer process, please be aware of potential security implications. You can read
 * more about security risks here:
 *
 * https://electronjs.org/docs/tutorial/security
 *
 * To enable Node.js integration in this file, open up `main.js` and enable the `nodeIntegration`
 * flag:
 *
 * ```
 *  // Create the browser window.
 *  mainWindow = new BrowserWindow({
 *    width: 800,
 *    height: 600,
 *    webPreferences: {
 *      nodeIntegration: true
 *    }
 *  });
 * ```
 */

import "./index.css";

type FileEventPayload = {
    event: string;
    path: string;
    relativePath: string;
    timestamp: string;
};

type SidecarStatusPayload = {
    status: "starting" | "ready";
};

type ProjectResolvedPayload = {
    id: string;
    name: string;
    root_path: string;
};

type PipelineStepPayload = Record<string, unknown>;

type PipelineSummaryPayload = {
    id: string;
    project_id: string;
    name: string;
    trigger_json?: {
        type?: string;
        pattern?: string;
    };
    steps_json?: PipelineStepPayload[];
    enabled: boolean;
};

type RunResponsePayload = {
    id: string;
    pipeline_id: string;
    status: string;
};

type ApiRequestOptions = {
    path: string;
    method?: string;
    body?: unknown;
    headers?: Record<string, string>;
};

declare global {
    interface Window {
        electronAPI?: {
            chooseDirectory: () => Promise<string | null>;
            onDirectorySelected: (
                callback: (directory: string | null) => void
            ) => () => void;
            onFileEvent: (
                callback: (payload: FileEventPayload) => void
            ) => () => void;
            onSidecarStatus: (
                callback: (payload: SidecarStatusPayload) => void
            ) => () => void;
            onProjectResolved: (
                callback: (payload: ProjectResolvedPayload | null) => void
            ) => () => void;
            refreshProject: () => Promise<ProjectResolvedPayload | null>;
            apiBaseUrl?: string;
            apiRequest?: (options: ApiRequestOptions) => Promise<unknown>;
        };
    }
}

type PipelineRunInput = {
    path: string;
    preset: string;
};

type UIState = {
    directory: string | null;
    project: ProjectResolvedPayload | null;
    pipelines: PipelineSummaryPayload[];
    pipelineLoading: boolean;
    pipelineError: string | null;
    runMessages: Record<string, string>;
    runErrors: Record<string, string>;
};

const state: UIState = {
    directory: null,
    project: null,
    pipelines: [],
    pipelineLoading: false,
    pipelineError: null,
    runMessages: {},
    runErrors: {},
};

const runInputs: Record<string, PipelineRunInput> = {};
const pendingRuns = new Set<string>();

let apiBaseUrl = "http://localhost:8000";
let bridge: typeof window.electronAPI | undefined;

let projectInfoElement: HTMLElement | null = null;
let projectForm: HTMLFormElement | null = null;
let projectNameInput: HTMLInputElement | null = null;
let projectRootInput: HTMLInputElement | null = null;
let projectFeedbackElement: HTMLElement | null = null;

let pipelineForm: HTMLFormElement | null = null;
let pipelineNameInput: HTMLInputElement | null = null;
let pipelinePatternInput: HTMLInputElement | null = null;
let pipelinePresetInput: HTMLInputElement | null = null;
let pipelineFeedbackElement: HTMLElement | null = null;
let pipelineListElement: HTMLElement | null = null;

const hiddenStyle = "display:none";

const setFeedback = (
    element: HTMLElement | null,
    message: string | null,
    variant: "info" | "success" | "error" = "info"
): void => {
    if (!element) return;
    if (!message) {
        element.textContent = "";
        element.dataset.variant = "info";
        element.setAttribute("style", hiddenStyle);
        return;
    }

    element.textContent = message;
    element.dataset.variant = variant;
    element.removeAttribute("style");
};

const setProjectFeedback = (
    message: string | null,
    variant: "info" | "success" | "error" = "info"
): void => setFeedback(projectFeedbackElement, message, variant);

const setPipelineFeedback = (
    message: string | null,
    variant: "info" | "success" | "error" = "info"
): void => setFeedback(pipelineFeedbackElement, message, variant);

const setFormDisabled = (
    form: HTMLFormElement | null,
    disabled: boolean
): void => {
    if (!form) return;
    const elements = Array.from(form.elements) as Array<
        HTMLInputElement | HTMLButtonElement
    >;
    for (const control of elements) {
        control.disabled = disabled;
    }
};

const renderProjectInfo = (): void => {
    if (!projectInfoElement) return;

    if (!state.project) {
        projectInfoElement.innerHTML =
            '<p class="empty-state">No project associated with this folder. Create one below to connect the watcher.</p>';
        return;
    }

    const project = state.project;
    projectInfoElement.innerHTML = `
        <div class="project-summary">
            <div class="project-summary__title">${project.name}</div>
            <div class="project-summary__path">${project.root_path}</div>
        </div>
    `;
};

const describeTrigger = (pipeline: PipelineSummaryPayload): string => {
    const pattern = pipeline.trigger_json?.pattern;
    const type = pipeline.trigger_json?.type;
    if (type && pattern) {
        return `${type} • ${pattern}`;
    }
    if (pattern) {
        return `Pattern: ${pattern}`;
    }
    return "Manual trigger";
};

const renderPipelineSection = (): void => {
    if (!pipelineListElement) return;

    pipelineListElement.innerHTML = "";
    const hasProject = Boolean(state.project);
    setFormDisabled(pipelineForm, !hasProject);

    if (!hasProject) {
        pipelineListElement.innerHTML =
            '<p class="empty-state">Link a project to create timelines and trigger runs.</p>';
        return;
    }

    if (state.pipelineLoading) {
        pipelineListElement.innerHTML =
            '<p class="muted">Loading timelines…</p>';
        return;
    }

    if (state.pipelineError) {
        pipelineListElement.innerHTML = `
            <p class="form-feedback" data-variant="error">${state.pipelineError}</p>
        `;
        return;
    }

    if (state.pipelines.length === 0) {
        pipelineListElement.innerHTML =
            '<p class="empty-state">No timelines yet. Use the form above to add one.</p>';
        return;
    }

    const fragment = document.createDocumentFragment();

    for (const pipeline of state.pipelines) {
        if (!runInputs[pipeline.id]) {
            runInputs[pipeline.id] = {
                path: state.directory ?? "",
                preset: "",
            };
        }

        const card = document.createElement("article");
        card.className = "pipeline-card";

        const header = document.createElement("header");
        header.className = "pipeline-card__header";

        const title = document.createElement("h3");
        title.textContent = pipeline.name;
        header.appendChild(title);

        const meta = document.createElement("p");
        meta.className = "pipeline-meta";
        meta.textContent = describeTrigger(pipeline);
        header.appendChild(meta);

        card.appendChild(header);

        const runForm = document.createElement("form");
        runForm.className = "run-form";

        const runState = runInputs[pipeline.id];

        const pathInput = document.createElement("input");
        pathInput.type = "text";
        pathInput.placeholder = "C:/projects/scene.blend";
        pathInput.value = runState.path;
        pathInput.addEventListener("input", (event) => {
            runState.path = (event.target as HTMLInputElement).value;
        });

        const presetInput = document.createElement("input");
        presetInput.type = "text";
        presetInput.placeholder = "Preset (optional)";
        presetInput.value = runState.preset;
        presetInput.addEventListener("input", (event) => {
            runState.preset = (event.target as HTMLInputElement).value;
        });

        const submitButton = document.createElement("button");
        submitButton.type = "submit";
        submitButton.className = "primary-button";
        submitButton.textContent = pendingRuns.has(pipeline.id)
            ? "Queueing…"
            : "Trigger run";
        submitButton.disabled = pendingRuns.has(pipeline.id);

        const statusMessage = document.createElement("p");
        const errorMessage = state.runErrors[pipeline.id];
        const infoMessage = state.runMessages[pipeline.id];
        if (errorMessage) {
            statusMessage.className = "form-feedback";
            statusMessage.dataset.variant = "error";
            statusMessage.textContent = errorMessage;
        } else if (infoMessage) {
            statusMessage.className = "form-feedback";
            statusMessage.dataset.variant = "success";
            statusMessage.textContent = infoMessage;
        } else {
            statusMessage.className = "form-feedback";
            statusMessage.setAttribute("style", hiddenStyle);
        }

        runForm.appendChild(pathInput);
        runForm.appendChild(presetInput);
        runForm.appendChild(submitButton);
        runForm.appendChild(statusMessage);

        runForm.addEventListener("submit", (event) => {
            event.preventDefault();
            void triggerRun(pipeline.id);
        });

        card.appendChild(runForm);
        fragment.appendChild(card);
    }

    pipelineListElement.appendChild(fragment);
};

const parseResponse = async (response: Response): Promise<unknown> => {
    const text = await response.text();
    if (!text) {
        return null;
    }

    try {
        return JSON.parse(text);
    } catch (error) {
        console.warn("[agent] Failed to parse JSON response", error);
        return null;
    }
};

type RequestOptions = {
    method?: string;
    headers?: Record<string, string>;
    body?: unknown;
};

const request = async <T>(
    path: string,
    options: RequestOptions = {}
): Promise<T> => {
    const method = options.method ?? "GET";
    const headers: Record<string, string> = {
        "Content-Type": "application/json",
        Accept: "application/json",
        ...(options.headers ?? {}),
    };

    const rawBody = options.body;
    const normalizedBody: string | undefined =
        rawBody === undefined
            ? undefined
            : typeof rawBody === "string"
              ? rawBody
              : JSON.stringify(rawBody);

    try {
        if (bridge?.apiRequest) {
            const response = await bridge.apiRequest({
                path,
                method,
                headers,
                body:
                    method === "GET" || normalizedBody === undefined
                        ? undefined
                        : normalizedBody,
            });
            return (response ?? null) as T;
        }

        const url = `${apiBaseUrl}${path}`;
        const response = await fetch(url, {
            method,
            headers,
            body:
                method === "GET" || normalizedBody === undefined
                    ? undefined
                    : normalizedBody,
        });

        if (!response.ok) {
            const data = (await parseResponse(response)) as {
                detail?: unknown;
                error?: unknown;
            } | null;
            const detail = data?.detail ?? data?.error;
            const message = Array.isArray(detail)
                ? detail.join(", ")
                : typeof detail === "string"
                  ? detail
                  : `Request failed (${response.status})`;
            throw new Error(message);
        }

        return (await parseResponse(response)) as T;
    } catch (error) {
        if (error instanceof Error) {
            throw error;
        }
        throw new Error("Network request failed");
    }
};

const refreshPipelines = async (): Promise<void> => {
    if (!state.project) {
        state.pipelines = [];
        state.pipelineError = null;
        renderPipelineSection();
        return;
    }

    state.pipelineLoading = true;
    renderPipelineSection();

    try {
        const pipelines = await request<PipelineSummaryPayload[]>(
            `/pipelines?project_id=${encodeURIComponent(state.project.id)}`
        );

        const knownIds = new Set(Object.keys(runInputs));
        state.pipelines = pipelines;
        state.pipelineError = null;

        for (const pipeline of pipelines) {
            if (!runInputs[pipeline.id]) {
                runInputs[pipeline.id] = {
                    path: state.directory ?? "",
                    preset: "",
                };
            }
            knownIds.delete(pipeline.id);
        }

        for (const staleId of knownIds) {
            delete runInputs[staleId];
            delete state.runErrors[staleId];
            delete state.runMessages[staleId];
        }
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        state.pipelines = [];
        state.pipelineError = message || "Failed to load timelines.";
    } finally {
        state.pipelineLoading = false;
        renderPipelineSection();
    }
};

const handleProjectSubmit = async (): Promise<void> => {
    if (!projectForm || !projectNameInput || !projectRootInput) {
        return;
    }

    const name = projectNameInput.value.trim();
    const rootPath = projectRootInput.value.trim();

    if (!name || !rootPath) {
        setProjectFeedback("Project name and root path are required.", "error");
        return;
    }

    const submitButton = projectForm.querySelector(
        'button[type="submit"]'
    ) as HTMLButtonElement | null;
    const defaultLabel = submitButton?.textContent ?? "Create project";

    if (submitButton) {
        submitButton.disabled = true;
        submitButton.textContent = "Creating…";
    }

    setProjectFeedback("Creating project…", "info");

    try {
        const created = await request<ProjectResolvedPayload>("/projects", {
            method: "POST",
            body: {
                name,
                root_path: rootPath,
            },
        });

        setProjectFeedback(`Project "${created.name}" created.`, "success");
        projectNameInput.value = "";
        projectRootInput.value = created.root_path;
        await bridge?.refreshProject?.();
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        setProjectFeedback(message || "Failed to create project.", "error");
    } finally {
        if (submitButton) {
            submitButton.disabled = false;
            submitButton.textContent = defaultLabel;
        }
    }
};

const handlePipelineSubmit = async (): Promise<void> => {
    if (!pipelineForm || !pipelineNameInput || !pipelinePatternInput) {
        return;
    }

    if (!state.project) {
        setPipelineFeedback(
            "Link a project before creating timelines.",
            "error"
        );
        return;
    }

    const name = pipelineNameInput.value.trim();
    const pattern = pipelinePatternInput.value.trim();
    const presetValue = pipelinePresetInput?.value.trim() ?? "";

    if (!name || !pattern) {
        setPipelineFeedback(
            "Timeline name and watch pattern are required.",
            "error"
        );
        return;
    }

    const submitButton = pipelineForm.querySelector(
        'button[type="submit"]'
    ) as HTMLButtonElement | null;
    const defaultLabel = submitButton?.textContent ?? "Create timeline";

    if (submitButton) {
        submitButton.disabled = true;
        submitButton.textContent = "Creating…";
    }

    setPipelineFeedback("Creating timeline…", "info");

    try {
        await request<PipelineSummaryPayload>("/pipelines", {
            method: "POST",
            body: {
                project_id: state.project.id,
                name,
                trigger_json: {
                    type: "on_file_saved",
                    pattern,
                },
                steps_json: [
                    {
                        type: "render_blend",
                        ...(presetValue ? { preset: presetValue } : {}),
                    },
                ],
                enabled: true,
            },
        });

        setPipelineFeedback(`Timeline "${name}" created.`, "success");
        pipelineNameInput.value = "";
        if (!presetValue && pipelinePresetInput) {
            pipelinePresetInput.value = "";
        }
        await refreshPipelines();
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        setPipelineFeedback(message || "Failed to create timeline.", "error");
    } finally {
        if (submitButton) {
            submitButton.disabled = false;
            submitButton.textContent = defaultLabel;
        }
    }
};

const triggerRun = async (pipelineId: string): Promise<void> => {
    const inputs = runInputs[pipelineId] ?? {
        path: state.directory ?? "",
        preset: "",
    };

    const pathValue = inputs.path.trim();
    const presetValue = inputs.preset.trim();

    if (!pathValue) {
        state.runErrors[pipelineId] = "Provide the asset path to render.";
        state.runMessages[pipelineId] = "";
        renderPipelineSection();
        return;
    }

    const payload = {
        pipeline_id: pipelineId,
        payload: {
            path: pathValue,
            ...(presetValue ? { preset: presetValue } : {}),
        },
    };

    state.runErrors[pipelineId] = "";
    state.runMessages[pipelineId] = "Queuing run…";
    pendingRuns.add(pipelineId);
    renderPipelineSection();

    try {
        const run = await request<RunResponsePayload>("/runs", {
            method: "POST",
            body: payload,
        });

        state.runMessages[pipelineId] = `Run ${run.id.slice(0, 8)} queued.`;
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        state.runErrors[pipelineId] = message || "Failed to queue run.";
        state.runMessages[pipelineId] = "";
    } finally {
        pendingRuns.delete(pipelineId);
        renderPipelineSection();
    }
};

const handleDirectoryChange = (directory: string | null): void => {
    state.directory = directory;

    if (projectRootInput && directory) {
        projectRootInput.value = directory;
    }

    for (const pipelineId of Object.keys(runInputs)) {
        if (!runInputs[pipelineId].path) {
            runInputs[pipelineId].path = directory ?? "";
        }
    }

    renderPipelineSection();
};

const applyProjectFromBridge = (
    project: ProjectResolvedPayload | null
): void => {
    state.project = project;

    if (!project) {
        Object.keys(runInputs).forEach((key) => delete runInputs[key]);
        state.runErrors = {};
        state.runMessages = {};
        setProjectFeedback(
            "No project associated with this folder yet.",
            "info"
        );
        renderProjectInfo();
        renderPipelineSection();
        return;
    }

    if (projectRootInput && !projectRootInput.value) {
        projectRootInput.value = project.root_path;
    }

    setProjectFeedback(`Linked to "${project.name}".`, "success");
    renderProjectInfo();
    void refreshPipelines();
};

const formatEventText = (payload: FileEventPayload): string => {
    const time = new Date(payload.timestamp).toLocaleTimeString();
    const label =
        payload.relativePath && payload.relativePath.length > 0
            ? payload.relativePath
            : payload.path;
    return `[${time}] ${payload.event.toUpperCase()} — ${label}`;
};

const updateFolderPath = (
    element: HTMLElement | null,
    directory: string | null
) => {
    if (!element) return;
    element.textContent = directory ?? "No folder selected";
};

const updateEventDetails = (element: HTMLElement | null, message: string) => {
    if (!element) return;
    element.textContent = message;
};

const updateSidecarStatus = (
    element: HTMLElement | null,
    status: "starting" | "ready"
) => {
    if (!element) return;
    const normalized = status === "ready" ? "ready" : "starting";
    element.dataset.state = normalized;
    element.textContent =
        normalized === "ready" ? "AI Sidecar: Ready" : "AI Sidecar: Starting…";
};

const bootstrap = (): void => {
    const folderPathElement = document.getElementById(
        "folder-path"
    ) as HTMLElement | null;
    const eventDetailsElement = document.getElementById(
        "event-details"
    ) as HTMLElement | null;
    const chooseFolderButton = document.getElementById(
        "choose-folder"
    ) as HTMLButtonElement | null;
    const sidecarStatusElement = document.getElementById(
        "sidecar-status"
    ) as HTMLElement | null;

    projectInfoElement = document.getElementById("project-info");
    projectForm = document.getElementById(
        "project-form"
    ) as HTMLFormElement | null;
    projectNameInput = document.getElementById(
        "project-name"
    ) as HTMLInputElement | null;
    projectRootInput = document.getElementById(
        "project-root"
    ) as HTMLInputElement | null;
    projectFeedbackElement = document.getElementById("project-feedback");

    pipelineForm = document.getElementById(
        "pipeline-form"
    ) as HTMLFormElement | null;
    pipelineNameInput = document.getElementById(
        "pipeline-name"
    ) as HTMLInputElement | null;
    pipelinePatternInput = document.getElementById(
        "pipeline-pattern"
    ) as HTMLInputElement | null;
    pipelinePresetInput = document.getElementById(
        "pipeline-preset"
    ) as HTMLInputElement | null;
    pipelineFeedbackElement = document.getElementById("pipeline-feedback");
    pipelineListElement = document.getElementById("pipeline-list");

    if (pipelinePatternInput && !pipelinePatternInput.value) {
        pipelinePatternInput.value = "*.blend";
    }

    setProjectFeedback(null);
    setPipelineFeedback(null);
    renderProjectInfo();
    renderPipelineSection();

    bridge = window.electronAPI;
    if (!bridge) {
        updateEventDetails(
            eventDetailsElement,
            "Electron preload bridge unavailable."
        );
        updateSidecarStatus(sidecarStatusElement, "starting");
        setProjectFeedback("Preload bridge unavailable.", "error");
        setPipelineFeedback("Preload bridge unavailable.", "error");
        setFormDisabled(projectForm, true);
        setFormDisabled(pipelineForm, true);
        return;
    }

    apiBaseUrl = bridge.apiBaseUrl ?? apiBaseUrl;

    bridge.onSidecarStatus((payload) => {
        updateSidecarStatus(sidecarStatusElement, payload.status);
    });

    bridge.onDirectorySelected((directory) => {
        updateFolderPath(folderPathElement, directory);
        handleDirectoryChange(directory);
        if (!directory) {
            updateEventDetails(
                eventDetailsElement,
                "No folder selected. Choose a directory to begin watching."
            );
        } else {
            updateEventDetails(
                eventDetailsElement,
                "Watching for file changes…"
            );
        }
    });

    bridge.onFileEvent((payload) => {
        updateEventDetails(eventDetailsElement, formatEventText(payload));
    });

    bridge.onProjectResolved((project) => {
        applyProjectFromBridge(project);
    });

    if (projectForm) {
        projectForm.addEventListener("submit", (event) => {
            event.preventDefault();
            void handleProjectSubmit();
        });
    }

    if (pipelineForm) {
        pipelineForm.addEventListener("submit", (event) => {
            event.preventDefault();
            void handlePipelineSubmit();
        });
    }

    if (chooseFolderButton) {
        chooseFolderButton.addEventListener("click", async () => {
            chooseFolderButton.setAttribute("disabled", "true");
            chooseFolderButton.textContent = "Opening…";
            try {
                const directory = await bridge?.chooseDirectory();
                if (directory) {
                    updateFolderPath(folderPathElement, directory);
                    handleDirectoryChange(directory);
                    updateEventDetails(
                        eventDetailsElement,
                        "Watching for file changes…"
                    );
                }
            } finally {
                chooseFolderButton.removeAttribute("disabled");
                chooseFolderButton.textContent = "Choose folder";
            }
        });
    }

    updateSidecarStatus(sidecarStatusElement, "starting");

    void bridge.refreshProject?.();
};

window.addEventListener("DOMContentLoaded", () => {
    bootstrap();
});
