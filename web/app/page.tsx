"use client";

import Link from "next/link";
import type { FormEvent } from "react";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { clsx } from "clsx";

import { api, type ApiError } from "@/lib/api";
import { useProjectFormStore } from "@/lib/stores/project-form";

type Project = {
    id: string;
    name: string;
    root_path: string;
    created_at: string;
};

const PROJECTS_QUERY_KEY = ["projects"] as const;
const EMPTY_PROJECTS: Project[] = [];

type Pipeline = {
    id: string;
    project_id: string;
    name: string;
    trigger_json: {
        type?: string;
        pattern?: string;
    };
    steps_json: Array<Record<string, unknown>>;
    enabled: boolean;
};

type RunResponse = {
    id: string;
    pipeline_id: string;
    status: string;
};

const PIPELINES_QUERY_KEY = ["pipelines"] as const;
const EMPTY_PIPELINES: Pipeline[] = [];

type AxiosErrorLike = {
    response?: {
        data?: ApiError;
    };
};

const isAxiosErrorLike = (value: unknown): value is AxiosErrorLike => {
    if (typeof value !== "object" || value === null) {
        return false;
    }

    return "response" in value;
};

const fetchProjects = async (): Promise<Project[]> => {
    const { data } = await api.get<Project[]>("/projects");
    return data;
};

type CreateProjectPayload = {
    name: string;
    root_path: string;
};

const createProject = async (
    payload: CreateProjectPayload
): Promise<Project> => {
    const { data } = await api.post<Project>("/projects", payload);
    return data;
};

const fetchPipelines = async (projectId: string): Promise<Pipeline[]> => {
    const { data } = await api.get<Pipeline[]>("/pipelines", {
        params: { project_id: projectId },
    });
    return data;
};

type CreatePipelinePayload = {
    project_id: string;
    name: string;
    trigger_pattern: string;
    preset?: string;
};

const createPipeline = async (
    payload: CreatePipelinePayload
): Promise<Pipeline> => {
    const trigger_json = {
        type: "on_file_saved",
        pattern: payload.trigger_pattern,
    };

    const steps_json = [
        {
            type: "render_blend",
            ...(payload.preset ? { preset: payload.preset } : {}),
        },
    ];

    const { data } = await api.post<Pipeline>("/pipelines", {
        project_id: payload.project_id,
        name: payload.name,
        trigger_json,
        steps_json,
        enabled: true,
    });

    return data;
};

type TriggerRunPayload = {
    pipeline_id: string;
    path: string;
    preset?: string;
};

const triggerRun = async (payload: TriggerRunPayload): Promise<RunResponse> => {
    const runPayload: Record<string, unknown> = {
        path: payload.path,
    };

    if (payload.preset) {
        runPayload.preset = payload.preset;
    }

    const { data } = await api.post<RunResponse>("/runs", {
        pipeline_id: payload.pipeline_id,
        payload: runPayload,
    });

    return data;
};

const deleteProject = async (projectId: string): Promise<void> => {
    await api.delete(`/projects/${projectId}`);
};

const deletePipeline = async (pipelineId: string): Promise<void> => {
    await api.delete(`/pipelines/${pipelineId}`);
};

export default function Home() {
    const queryClient = useQueryClient();
    const { name, rootPath, setName, setRootPath, reset } =
        useProjectFormStore();
    const [formError, setFormError] = useState<string | null>(null);
    const [projectActionError, setProjectActionError] = useState<string | null>(
        null
    );
    const [projectActionSuccess, setProjectActionSuccess] = useState<
        string | null
    >(null);
    const [selectedProjectId, setSelectedProjectId] = useState<string | null>(
        null
    );
    const [pipelineName, setPipelineName] = useState<string>("");
    const [triggerPattern, setTriggerPattern] = useState<string>("*.blend");
    const [pipelinePreset, setPipelinePreset] = useState<string>("");
    const [pipelineFormError, setPipelineFormError] = useState<string | null>(
        null
    );
    const [pipelineFormSuccess, setPipelineFormSuccess] = useState<
        string | null
    >(null);
    const [runInputs, setRunInputs] = useState<
        Record<string, { path: string; preset: string }>
    >({});
    const [runMessages, setRunMessages] = useState<Record<string, string>>({});
    const [runErrors, setRunErrors] = useState<Record<string, string>>({});

    const projectsQuery = useQuery({
        queryKey: PROJECTS_QUERY_KEY,
        queryFn: fetchProjects,
    });

    const mutation = useMutation<Project, unknown, CreateProjectPayload>({
        mutationFn: createProject,
        onMutate: () => {
            setFormError(null);
            setProjectActionError(null);
            setProjectActionSuccess(null);
        },
        onSuccess: (project) => {
            queryClient.invalidateQueries({ queryKey: PROJECTS_QUERY_KEY });
            setSelectedProjectId(project.id);
            setPipelineFormError(null);
            setPipelineFormSuccess(null);
            setPipelineName("");
            setPipelinePreset("");
            setTriggerPattern("*.blend");
            setProjectActionSuccess(`Project "${project.name}" created.`);
            reset();
        },
        onError: (error: unknown) => {
            if (isAxiosErrorLike(error)) {
                const detail = error.response?.data?.detail;
                if (typeof detail === "string") {
                    setFormError(detail);
                    return;
                }
            }
            setFormError("Could not create project. Please try again.");
        },
    });

    const pipelineMutation = useMutation<
        Pipeline,
        unknown,
        CreatePipelinePayload
    >({
        mutationFn: createPipeline,
        onMutate: () => {
            setPipelineFormError(null);
            setPipelineFormSuccess(null);
        },
        onSuccess: (pipeline, variables) => {
            setPipelineFormSuccess(`Timeline "${pipeline.name}" created.`);
            queryClient.invalidateQueries({
                queryKey: [...PIPELINES_QUERY_KEY, variables.project_id],
            });
            setPipelineName("");
            setPipelinePreset("");
        },
        onError: (error: unknown) => {
            if (isAxiosErrorLike(error)) {
                const detail = error.response?.data?.detail;
                if (typeof detail === "string") {
                    setPipelineFormError(detail);
                    return;
                }
            }
            if (error instanceof Error) {
                setPipelineFormError(error.message);
            } else {
                setPipelineFormError(
                    "Could not create timeline. Please try again."
                );
            }
        },
    });

    type DeleteProjectVariables = { id: string; name: string };

    const deleteProjectMutation = useMutation<
        void,
        unknown,
        DeleteProjectVariables
    >({
        mutationFn: ({ id }) => deleteProject(id),
        onMutate: () => {
            setProjectActionError(null);
            setProjectActionSuccess(null);
        },
        onSuccess: (_, variables) => {
            setProjectActionSuccess(`Deleted project "${variables.name}".`);
            queryClient.invalidateQueries({ queryKey: PROJECTS_QUERY_KEY });
            queryClient.invalidateQueries({
                queryKey: PIPELINES_QUERY_KEY,
                exact: false,
            });
            if (selectedProjectId === variables.id) {
                setSelectedProjectId(null);
            }
            setRunInputs({});
            setRunMessages({});
            setRunErrors({});
            setPipelineFormError(null);
            setPipelineFormSuccess(null);
            setPipelineName("");
            setPipelinePreset("");
            setTriggerPattern("*.blend");
        },
        onError: (error) => {
            let message = "Could not delete project. Please try again.";
            if (isAxiosErrorLike(error)) {
                const detail = error.response?.data?.detail;
                if (typeof detail === "string") {
                    message = detail;
                }
            } else if (error instanceof Error) {
                message = error.message;
            }
            setProjectActionError(message);
        },
    });

    type DeletePipelineVariables = {
        id: string;
        projectId: string;
        name: string;
    };

    const deletePipelineMutation = useMutation<
        void,
        unknown,
        DeletePipelineVariables
    >({
        mutationFn: ({ id }) => deletePipeline(id),
        onMutate: () => {
            setPipelineFormError(null);
            setPipelineFormSuccess(null);
        },
        onSuccess: (_, variables) => {
            setPipelineFormSuccess(`Timeline "${variables.name}" deleted.`);
            queryClient.invalidateQueries({
                queryKey: [...PIPELINES_QUERY_KEY, variables.projectId],
            });
            setRunInputs((previous) => {
                const next = { ...previous };
                delete next[variables.id];
                return next;
            });
            setRunMessages((previous) => {
                const next = { ...previous };
                delete next[variables.id];
                return next;
            });
            setRunErrors((previous) => {
                const next = { ...previous };
                delete next[variables.id];
                return next;
            });
        },
        onError: (error) => {
            let message = "Could not delete timeline. Please try again.";
            if (isAxiosErrorLike(error)) {
                const detail = error.response?.data?.detail;
                if (typeof detail === "string") {
                    message = detail;
                }
            } else if (error instanceof Error) {
                message = error.message;
            }
            setPipelineFormError(message);
        },
    });

    const runMutation = useMutation<RunResponse, unknown, TriggerRunPayload>({
        mutationFn: triggerRun,
        onMutate: (variables: TriggerRunPayload) => {
            const pipelineId = variables.pipeline_id;
            setRunErrors((previous) => ({ ...previous, [pipelineId]: "" }));
            setRunMessages((previous) => ({
                ...previous,
                [pipelineId]: "Queuing run…",
            }));
        },
        onSuccess: (run) => {
            setRunMessages((previous) => ({
                ...previous,
                [run.pipeline_id]: `Run ${run.id.slice(0, 8)} queued.`,
            }));
        },
        onError: (error: unknown, variables) => {
            let message = "Failed to queue run.";
            if (isAxiosErrorLike(error)) {
                const detail = error.response?.data?.detail;
                if (typeof detail === "string") {
                    message = detail;
                }
            } else if (error instanceof Error) {
                message = error.message;
            }

            setRunErrors((previous) => ({
                ...previous,
                [variables.pipeline_id]: message,
            }));
            setRunMessages((previous) => ({
                ...previous,
                [variables.pipeline_id]: "",
            }));
        },
    });

    const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (!name.trim() || !rootPath.trim()) {
            setFormError("Name and root path are required.");
            return;
        }

        mutation.mutate({ name: name.trim(), root_path: rootPath.trim() });
    };

    const projects = projectsQuery.data ?? EMPTY_PROJECTS;

    const activeProjectId = useMemo(() => {
        if (projects.length === 0) {
            return null;
        }

        if (
            selectedProjectId &&
            projects.some((project) => project.id === selectedProjectId)
        ) {
            return selectedProjectId;
        }

        return projects[0].id;
    }, [projects, selectedProjectId]);

    const pipelinesQuery = useQuery<Pipeline[]>({
        queryKey: [...PIPELINES_QUERY_KEY, activeProjectId],
        queryFn: () => fetchPipelines(activeProjectId as string),
        enabled: Boolean(activeProjectId),
    });

    const pipelines = pipelinesQuery.data ?? EMPTY_PIPELINES;

    const selectedProject = activeProjectId
        ? projects.find((project) => project.id === activeProjectId) ?? null
        : null;

    const handleProjectSelect = (projectId: string) => {
        setSelectedProjectId(projectId);
        if (projectId === activeProjectId) {
            return;
        }
        setPipelineFormError(null);
        setPipelineFormSuccess(null);
        setPipelineName("");
        setPipelinePreset("");
        setTriggerPattern("*.blend");
        setRunInputs({});
        setRunMessages({});
        setRunErrors({});
    };

    const handleProjectDelete = (project: Project) => {
        const confirmed = window.confirm(
            `Delete project "${project.name}" and all related data?`
        );
        if (!confirmed) {
            return;
        }

        deleteProjectMutation.mutate({ id: project.id, name: project.name });
    };

    const handlePipelineSubmit = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (!activeProjectId) {
            setPipelineFormError(
                "Select a project before creating a timeline."
            );
            return;
        }

        if (!pipelineName.trim()) {
            setPipelineFormError("Timeline name is required.");
            return;
        }

        if (!triggerPattern.trim()) {
            setPipelineFormError("Trigger pattern is required.");
            return;
        }

        pipelineMutation.mutate({
            project_id: activeProjectId,
            name: pipelineName.trim(),
            trigger_pattern: triggerPattern.trim(),
            preset: pipelinePreset.trim() || undefined,
        });
    };

    const handleRunInputChange = (
        pipelineId: string,
        field: "path" | "preset",
        value: string
    ) => {
        setRunInputs((previous) => ({
            ...previous,
            [pipelineId]: {
                path:
                    field === "path" ? value : previous[pipelineId]?.path ?? "",
                preset:
                    field === "preset"
                        ? value
                        : previous[pipelineId]?.preset ?? "",
            },
        }));
    };

    const handleRunSubmit = (
        event: FormEvent<HTMLFormElement>,
        pipelineId: string
    ) => {
        event.preventDefault();
        const defaultPath = selectedProject?.root_path ?? "";
        const inputs = runInputs[pipelineId];
        const path = (inputs?.path ?? defaultPath).trim();
        const preset = (inputs?.preset ?? "").trim();

        if (!path) {
            setRunErrors((previous) => ({
                ...previous,
                [pipelineId]: "Asset path is required.",
            }));
            setRunMessages((previous) => ({
                ...previous,
                [pipelineId]: "",
            }));
            return;
        }

        runMutation.mutate({
            pipeline_id: pipelineId,
            path,
            preset: preset || undefined,
        });
    };

    const handlePipelineDelete = (pipeline: Pipeline) => {
        const confirmed = window.confirm(
            `Delete timeline "${pipeline.name}" and its runs?`
        );
        if (!confirmed) {
            return;
        }

        deletePipelineMutation.mutate({
            id: pipeline.id,
            projectId: pipeline.project_id,
            name: pipeline.name,
        });
    };

    return (
        <main className="mx-auto flex min-h-screen w-full max-w-4xl flex-col gap-10 px-6 py-12 sm:px-10">
            <header className="flex flex-col gap-2">
                <h1 className="text-3xl font-semibold text-gray-200">
                    CreatorFlow Projects
                </h1>
                <p className="text-sm text-zinc-300">
                    Manage creative workspaces and link them with automated
                    pipelines.
                </p>
            </header>

            <section className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm">
                <h2 className="text-lg font-medium text-zinc-900">
                    Add a project
                </h2>
                <form
                    className="mt-4 grid gap-4"
                    onSubmit={handleSubmit}
                >
                    <div className="grid gap-2">
                        <label
                            className="text-sm font-medium text-zinc-700"
                            htmlFor="name"
                        >
                            Name
                        </label>
                        <input
                            id="name"
                            name="name"
                            value={name}
                            onChange={(event) => setName(event.target.value)}
                            placeholder="Demo workspace"
                            className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 shadow-sm focus:border-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-200"
                            disabled={mutation.isPending}
                            required
                        />
                    </div>
                    <div className="grid gap-2">
                        <label
                            className="text-sm font-medium text-zinc-700"
                            htmlFor="root-path"
                        >
                            Root path
                        </label>
                        <input
                            id="root-path"
                            name="root_path"
                            value={rootPath}
                            onChange={(event) =>
                                setRootPath(event.target.value)
                            }
                            placeholder="/workspace/assets"
                            className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 shadow-sm focus:border-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-200"
                            disabled={mutation.isPending}
                            required
                        />
                    </div>
                    {formError ? (
                        <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                            {formError}
                        </p>
                    ) : null}
                    <button
                        type="submit"
                        className={clsx(
                            "inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-medium text-white transition",
                            mutation.isPending
                                ? "bg-zinc-400"
                                : "bg-zinc-900 hover:bg-zinc-800"
                        )}
                        disabled={mutation.isPending}
                    >
                        {mutation.isPending ? "Saving…" : "Create project"}
                    </button>
                </form>
            </section>

            <section className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm">
                <div className="flex items-center justify-between">
                    <h2 className="text-lg font-medium text-zinc-900">
                        Projects
                    </h2>
                    {projectsQuery.isFetching ? (
                        <span className="text-xs text-zinc-500">
                            Refreshing…
                        </span>
                    ) : null}
                </div>

                {projectsQuery.isLoading ? (
                    <p className="mt-4 text-sm text-zinc-500">
                        Loading projects…
                    </p>
                ) : null}

                {projectsQuery.isError ? (
                    <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                        Unable to load projects. Please refresh.
                    </p>
                ) : null}

                {projectActionError ? (
                    <p className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                        {projectActionError}
                    </p>
                ) : null}
                {projectActionSuccess ? (
                    <p className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700">
                        {projectActionSuccess}
                    </p>
                ) : null}

                {!projectsQuery.isLoading && projects.length === 0 ? (
                    <p className="mt-6 text-sm text-zinc-500">
                        No projects yet. Create one above to get started.
                    </p>
                ) : null}

                <ul className="mt-6 grid gap-3">
                    {projects.map((project: Project) => {
                        const isActive = project.id === activeProjectId;
                        const isDeleting =
                            deleteProjectMutation.isPending &&
                            deleteProjectMutation.variables?.id === project.id;

                        return (
                            <li
                                key={project.id}
                                className={clsx(
                                    "rounded-xl border px-4 py-3 shadow-sm transition",
                                    isActive
                                        ? "border-zinc-900 bg-zinc-100"
                                        : "border-zinc-100 bg-zinc-50 hover:border-zinc-200"
                                )}
                            >
                                <div className="flex flex-col gap-3">
                                    <div className="flex items-start justify-between gap-3">
                                        <div className="flex flex-col gap-1">
                                            <div className="flex items-center justify-between gap-2">
                                                <span className="text-sm font-medium text-zinc-900">
                                                    {project.name}
                                                </span>
                                                <span className="text-xs text-zinc-500">
                                                    {new Date(
                                                        project.created_at
                                                    ).toLocaleString()}
                                                </span>
                                            </div>
                                            <span className="text-xs text-zinc-500">
                                                {project.root_path}
                                            </span>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() =>
                                                handleProjectDelete(project)
                                            }
                                            className={clsx(
                                                "inline-flex items-center rounded-lg px-3 py-1 text-xs font-medium transition",
                                                "text-red-600 hover:bg-red-50 hover:text-red-700"
                                            )}
                                            disabled={isDeleting}
                                        >
                                            {isDeleting
                                                ? "Deleting…"
                                                : "Delete"}
                                        </button>
                                    </div>
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <div className="flex flex-wrap items-center gap-2">
                                            <button
                                                type="button"
                                                onClick={() =>
                                                    handleProjectSelect(
                                                        project.id
                                                    )
                                                }
                                                className={clsx(
                                                    "inline-flex items-center justify-center rounded-lg px-3 py-1 text-xs font-medium transition",
                                                    isActive
                                                        ? "bg-zinc-900 text-white"
                                                        : "border border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300 hover:text-zinc-900"
                                                )}
                                                disabled={isActive}
                                            >
                                                {isActive
                                                    ? "Selected"
                                                    : "Set active"}
                                            </button>
                                            <Link
                                                href={`/projects/${project.id}`}
                                                className="inline-flex items-center rounded-lg border border-zinc-200 px-3 py-1 text-xs font-medium text-zinc-700 transition hover:border-zinc-300 hover:text-zinc-900"
                                            >
                                                Open project
                                            </Link>
                                        </div>
                                        {isActive ? (
                                            <span className="inline-flex items-center rounded-full bg-zinc-900 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white">
                                                Active
                                            </span>
                                        ) : null}
                                    </div>
                                </div>
                            </li>
                        );
                    })}
                </ul>
            </section>

            <section className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm">
                <div className="flex flex-col gap-1">
                    <h2 className="text-lg font-medium text-zinc-900">
                        Timelines
                    </h2>
                    {projects.length === 0 ? (
                        <p className="text-sm text-zinc-500">
                            Create a project to configure timelines.
                        </p>
                    ) : selectedProject ? (
                        <p className="text-sm text-zinc-500">
                            Managing timelines for
                            <span className="ml-1 font-medium text-zinc-800">
                                {selectedProject.name}
                            </span>
                        </p>
                    ) : (
                        <p className="text-sm text-zinc-500">
                            Select a project above to manage timelines.
                        </p>
                    )}
                </div>

                {selectedProject ? (
                    <>
                        <p className="mt-3 text-xs text-zinc-500">
                            Project root:
                            <span className="ml-1 font-medium text-zinc-700">
                                {selectedProject.root_path}
                            </span>
                        </p>

                        <form
                            className="mt-4 grid gap-4 sm:grid-cols-2"
                            onSubmit={handlePipelineSubmit}
                        >
                            <div className="grid gap-2">
                                <label
                                    className="text-sm font-medium text-zinc-700"
                                    htmlFor="timeline-name"
                                >
                                    Timeline name
                                </label>
                                <input
                                    id="timeline-name"
                                    value={pipelineName}
                                    onChange={(event) =>
                                        setPipelineName(event.target.value)
                                    }
                                    placeholder="Daily renders"
                                    className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 shadow-sm focus:border-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-200"
                                    disabled={pipelineMutation.isPending}
                                    required
                                />
                            </div>
                            <div className="grid gap-2">
                                <label
                                    className="text-sm font-medium text-zinc-700"
                                    htmlFor="timeline-pattern"
                                >
                                    Trigger pattern
                                </label>
                                <input
                                    id="timeline-pattern"
                                    value={triggerPattern}
                                    onChange={(event) =>
                                        setTriggerPattern(event.target.value)
                                    }
                                    placeholder="*.blend"
                                    className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 shadow-sm focus:border-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-200"
                                    disabled={pipelineMutation.isPending}
                                    required
                                />
                            </div>
                            <div className="grid gap-2 sm:col-span-2">
                                <label
                                    className="text-sm font-medium text-zinc-700"
                                    htmlFor="timeline-preset"
                                >
                                    Preset (optional)
                                </label>
                                <input
                                    id="timeline-preset"
                                    value={pipelinePreset}
                                    onChange={(event) =>
                                        setPipelinePreset(event.target.value)
                                    }
                                    placeholder="high-quality"
                                    className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 shadow-sm focus:border-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-200"
                                    disabled={pipelineMutation.isPending}
                                />
                            </div>
                            {pipelineFormError ? (
                                <p className="sm:col-span-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                                    {pipelineFormError}
                                </p>
                            ) : null}
                            {pipelineFormSuccess ? (
                                <p className="sm:col-span-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700">
                                    {pipelineFormSuccess}
                                </p>
                            ) : null}
                            <div className="sm:col-span-2">
                                <button
                                    type="submit"
                                    className={clsx(
                                        "inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-medium text-white transition",
                                        pipelineMutation.isPending
                                            ? "bg-zinc-400"
                                            : "bg-zinc-900 hover:bg-zinc-800"
                                    )}
                                    disabled={pipelineMutation.isPending}
                                >
                                    {pipelineMutation.isPending
                                        ? "Saving…"
                                        : "Create timeline"}
                                </button>
                            </div>
                        </form>

                        <div className="mt-6 flex items-center justify-between">
                            <h3 className="text-sm font-medium text-zinc-900">
                                Existing timelines
                            </h3>
                            {pipelinesQuery.isFetching ? (
                                <span className="text-xs text-zinc-500">
                                    Refreshing…
                                </span>
                            ) : null}
                        </div>

                        {pipelinesQuery.isLoading ? (
                            <p className="mt-4 text-sm text-zinc-500">
                                Loading timelines…
                            </p>
                        ) : null}

                        {pipelinesQuery.isError ? (
                            <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                                Unable to load timelines. Please refresh.
                            </p>
                        ) : null}

                        {!pipelinesQuery.isLoading && pipelines.length === 0 ? (
                            <p className="mt-4 text-sm text-zinc-500">
                                No timelines yet. Create one above.
                            </p>
                        ) : null}

                        <ul className="mt-6 grid gap-4">
                            {pipelines.map((pipeline) => {
                                const inputState = runInputs[pipeline.id] ?? {
                                    path: selectedProject.root_path,
                                    preset: "",
                                };
                                const runMessage = runMessages[pipeline.id];
                                const runError = runErrors[pipeline.id];
                                const isRunPending =
                                    runMutation.isPending &&
                                    runMutation.variables?.pipeline_id ===
                                        pipeline.id;
                                const isDeleting =
                                    deletePipelineMutation.isPending &&
                                    deletePipelineMutation.variables?.id ===
                                        pipeline.id;

                                return (
                                    <li
                                        key={pipeline.id}
                                        className="rounded-xl border border-zinc-100 bg-zinc-50 p-4 shadow-sm"
                                    >
                                        <div className="flex flex-col gap-3">
                                            <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                                                <div className="flex flex-col">
                                                    <span className="text-sm font-medium text-zinc-900">
                                                        {pipeline.name}
                                                    </span>
                                                    <span className="text-xs text-zinc-500">
                                                        Trigger pattern:{" "}
                                                        {pipeline.trigger_json
                                                            ?.pattern ?? "—"}
                                                    </span>
                                                </div>
                                                <div className="flex items-center gap-2">
                                                    <span
                                                        className={clsx(
                                                            "text-xs font-medium",
                                                            pipeline.enabled
                                                                ? "text-emerald-600"
                                                                : "text-zinc-500"
                                                        )}
                                                    >
                                                        {pipeline.enabled
                                                            ? "Enabled"
                                                            : "Disabled"}
                                                    </span>
                                                    <button
                                                        type="button"
                                                        onClick={() =>
                                                            handlePipelineDelete(
                                                                pipeline
                                                            )
                                                        }
                                                        className={clsx(
                                                            "inline-flex items-center rounded-lg px-3 py-1 text-xs font-medium transition",
                                                            "text-red-600 hover:bg-red-50 hover:text-red-700"
                                                        )}
                                                        disabled={isDeleting}
                                                    >
                                                        {isDeleting
                                                            ? "Deleting…"
                                                            : "Delete"}
                                                    </button>
                                                </div>
                                            </div>

                                            <form
                                                className="grid gap-3 rounded-lg border border-zinc-200 bg-white p-3 sm:grid-cols-[minmax(0,1fr)] sm:gap-4"
                                                onSubmit={(event) =>
                                                    handleRunSubmit(
                                                        event,
                                                        pipeline.id
                                                    )
                                                }
                                            >
                                                <div className="grid gap-3 sm:grid-cols-2 sm:gap-4">
                                                    <div className="grid gap-1">
                                                        <label
                                                            className="text-xs font-medium text-zinc-600"
                                                            htmlFor={`run-path-${pipeline.id}`}
                                                        >
                                                            Asset path
                                                        </label>
                                                        <input
                                                            id={`run-path-${pipeline.id}`}
                                                            value={
                                                                inputState.path
                                                            }
                                                            onChange={(event) =>
                                                                handleRunInputChange(
                                                                    pipeline.id,
                                                                    "path",
                                                                    event.target
                                                                        .value
                                                                )
                                                            }
                                                            placeholder="/workspace/assets/scene.blend"
                                                            className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 shadow-sm focus:border-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-200"
                                                            disabled={
                                                                isRunPending ||
                                                                isDeleting
                                                            }
                                                            required
                                                        />
                                                    </div>
                                                    <div className="grid gap-1">
                                                        <label
                                                            className="text-xs font-medium text-zinc-600"
                                                            htmlFor={`run-preset-${pipeline.id}`}
                                                        >
                                                            Preset (optional)
                                                        </label>
                                                        <input
                                                            id={`run-preset-${pipeline.id}`}
                                                            value={
                                                                inputState.preset
                                                            }
                                                            onChange={(event) =>
                                                                handleRunInputChange(
                                                                    pipeline.id,
                                                                    "preset",
                                                                    event.target
                                                                        .value
                                                                )
                                                            }
                                                            placeholder="high-quality"
                                                            className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 shadow-sm focus:border-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-200"
                                                            disabled={
                                                                isRunPending ||
                                                                isDeleting
                                                            }
                                                        />
                                                    </div>
                                                </div>
                                                <div className="flex flex-col gap-2 sm:items-end">
                                                    <button
                                                        type="submit"
                                                        className={clsx(
                                                            "inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-medium text-white transition",
                                                            isRunPending ||
                                                                isDeleting
                                                                ? "bg-zinc-400"
                                                                : "bg-zinc-900 hover:bg-zinc-800"
                                                        )}
                                                        disabled={
                                                            isRunPending ||
                                                            isDeleting
                                                        }
                                                    >
                                                        {isRunPending
                                                            ? "Queuing…"
                                                            : "Trigger run"}
                                                    </button>
                                                    {runError ? (
                                                        <p className="text-xs text-red-600">
                                                            {runError}
                                                        </p>
                                                    ) : null}
                                                    {!runError && runMessage ? (
                                                        <p className="text-xs text-emerald-600">
                                                            {runMessage}
                                                        </p>
                                                    ) : null}
                                                </div>
                                            </form>
                                        </div>
                                    </li>
                                );
                            })}
                        </ul>
                    </>
                ) : null}
            </section>
        </main>
    );
}
