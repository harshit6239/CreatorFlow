"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";

import { JsonEditor } from "@/components/json-editor";
import { ProjectNav } from "@/components/project-nav";
import { api, type ApiError } from "@/lib/api";

type Pipeline = {
    id: string;
    project_id: string;
    name: string;
    trigger_json: Record<string, unknown>;
    steps_json: Array<Record<string, unknown>>;
    enabled: boolean;
};

type RunResponse = {
    id: string;
    status: string;
};

type StatusMessage = {
    type: "success" | "error";
    message: string;
};

type SchemaExample = {
    title: string;
    description: string;
    json: string;
};

const normalizeParam = (value: string | string[] | undefined): string => {
    if (!value) return "";
    return Array.isArray(value) ? value[0] ?? "" : value;
};

const formatJson = (value: unknown): string => {
    try {
        return JSON.stringify(value ?? null, null, 2);
    } catch {
        return typeof value === "string" ? value : "{}";
    }
};

const parseApiError = (detail: unknown): string => {
    if (!detail) return "Request failed";
    if (Array.isArray(detail)) return detail.join("\n");
    if (typeof detail === "string") return detail;
    try {
        return JSON.stringify(detail, null, 2);
    } catch {
        return "Request failed";
    }
};

const fetchPipelines = async (projectId: string): Promise<Pipeline[]> => {
    if (!projectId) {
        return [];
    }
    const { data } = await api.get<Pipeline[]>("/pipelines", {
        params: { project_id: projectId },
    });
    return data;
};

const patchPipeline = async (params: {
    pipelineId: string;
    payload: Partial<Pick<Pipeline, "trigger_json" | "steps_json">>;
}): Promise<Pipeline> => {
    const { data } = await api.patch<Pipeline>(
        `/pipelines/${params.pipelineId}`,
        params.payload
    );
    return data;
};

const triggerPipelineRun = async (params: {
    pipelineId: string;
    path?: string;
}): Promise<RunResponse> => {
    const payload =
        params.path && params.path.trim().length > 0
            ? { path: params.path.trim() }
            : {};
    const { data } = await api.post<RunResponse>("/runs", {
        pipeline_id: params.pipelineId,
        payload,
    });
    return data;
};

const TRIGGER_SCHEMA_EXAMPLES: SchemaExample[] = [
    {
        title: "Manual trigger (default)",
        description:
            "Runs when the pipeline is started from the UI or API. No config block is required; the backend fills in defaults if omitted.",
        json: `{
    "type": "manual"
}`,
    },
    {
        title: "Scheduled trigger",
        description:
            "Use a cron-style schedule and optional timezone so the worker can enqueue runs automatically.",
        json: `{
    "type": "schedule",
    "config": {
        "cron": "0 */2 * * *",
        "timezone": "UTC"
    }
}`,
    },
    {
        title: "External signal trigger",
        description:
            "Reserve a type name and configuration keys that your agent understands (for example a webhook signature or bucket key).",
        json: `{
    "type": "webhook",
    "config": {
        "secret": "env:PIPELINE_WEBHOOK_SECRET",
        "event": "asset.updated"
    },
    "metadata": {
        "source": "content-api"
    }
}`,
    },
];

const STEP_SCHEMA_EXAMPLES: SchemaExample[] = [
    {
        title: "Linear processing",
        description:
            "Two sequential steps. Each step exposes a type string that the worker resolves and an optional config payload forwarded to that handler.",
        json: `[
    {
        "type": "fetch",
        "name": "Download source",
        "config": {
            "url": "https://example.com/assets.zip"
        }
    },
    {
        "type": "render",
        "name": "Render frames",
        "config": {
            "preset": "4k",
            "retries": 2
        }
    }
]`,
    },
    {
        title: "Conditional follow-up",
        description:
            "Attach a when block when you need to gate execution. The structure of the filter object is interpreted by your worker implementation.",
        json: `[
    {
        "type": "ingest",
        "config": {
            "path": "s3://creatorflow/uploads/latest.json"
        }
    },
    {
        "type": "notify",
        "name": "Send webhook",
        "when": {
            "after": "ingest",
            "status": "success"
        },
        "config": {
            "url": "https://hooks.example.dev/pipeline",
            "payload": {
                "template": "pipelineComplete"
            }
        }
    }
]`,
    },
];

export default function ProjectPipelinesPage() {
    const params = useParams<{ id: string }>();
    const projectId = normalizeParam(params?.id);
    const queryClient = useQueryClient();

    const pipelinesQuery = useQuery({
        queryKey: ["pipelines", projectId],
        queryFn: () => fetchPipelines(projectId),
        enabled: Boolean(projectId),
    });

    const [triggerDrafts, setTriggerDrafts] = useState<Record<string, string>>(
        {}
    );
    const [stepsDrafts, setStepsDrafts] = useState<Record<string, string>>({});
    const [payloadDrafts, setPayloadDrafts] = useState<Record<string, string>>(
        {}
    );
    const [jsonErrors, setJsonErrors] = useState<
        Record<string, { trigger?: string; steps?: string }>
    >({});
    const [statusMessages, setStatusMessages] = useState<
        Record<string, StatusMessage | null>
    >({});
    const [runMessages, setRunMessages] = useState<
        Record<string, StatusMessage | null>
    >({});
    const [savingPipelineId, setSavingPipelineId] = useState<string | null>(
        null
    );
    const [runningPipelineId, setRunningPipelineId] = useState<string | null>(
        null
    );

    const updateMutation = useMutation({
        mutationFn: patchPipeline,
        onSuccess: async (updated) => {
            await queryClient.invalidateQueries({
                queryKey: ["pipelines", projectId],
            });
            setTriggerDrafts((prev) => ({
                ...prev,
                [updated.id]: formatJson(updated.trigger_json),
            }));
            setStepsDrafts((prev) => ({
                ...prev,
                [updated.id]: formatJson(updated.steps_json),
            }));
        },
    });

    const runMutation = useMutation({
        mutationFn: triggerPipelineRun,
    });

    const pipelines = pipelinesQuery.data ?? [];
    const hasPipelines = pipelines.length > 0;

    const getTriggerValue = (pipeline: Pipeline) =>
        triggerDrafts[pipeline.id] ?? formatJson(pipeline.trigger_json);

    const getStepsValue = (pipeline: Pipeline) =>
        stepsDrafts[pipeline.id] ?? formatJson(pipeline.steps_json);

    const handleSave = async (pipeline: Pipeline) => {
        const triggerText = getTriggerValue(pipeline);
        const stepsText = getStepsValue(pipeline);

        setStatusMessages((prev) => ({ ...prev, [pipeline.id]: null }));

        let parsedTrigger: unknown;
        let parsedSteps: unknown;

        try {
            parsedTrigger = triggerText.trim() ? JSON.parse(triggerText) : {};
        } catch {
            setJsonErrors((prev) => ({
                ...prev,
                [pipeline.id]: {
                    ...prev[pipeline.id],
                    trigger: "Trigger JSON must be valid JSON",
                },
            }));
            return;
        }

        try {
            parsedSteps = stepsText.trim() ? JSON.parse(stepsText) : [];
            if (!Array.isArray(parsedSteps)) {
                throw new Error("steps_json must be an array");
            }
        } catch {
            setJsonErrors((prev) => ({
                ...prev,
                [pipeline.id]: {
                    ...prev[pipeline.id],
                    steps: "Steps JSON must be an array of objects",
                },
            }));
            return;
        }

        setJsonErrors((prev) => ({
            ...prev,
            [pipeline.id]: {},
        }));

        try {
            setSavingPipelineId(pipeline.id);
            const result = await updateMutation.mutateAsync({
                pipelineId: pipeline.id,
                payload: {
                    trigger_json: parsedTrigger as Record<string, unknown>,
                    steps_json: parsedSteps as Array<Record<string, unknown>>,
                },
            });
            setStatusMessages((prev) => ({
                ...prev,
                [pipeline.id]: { type: "success", message: "Saved" },
            }));
            setTriggerDrafts((prev) => ({
                ...prev,
                [pipeline.id]: formatJson(result.trigger_json),
            }));
            setStepsDrafts((prev) => ({
                ...prev,
                [pipeline.id]: formatJson(result.steps_json),
            }));
        } catch (error) {
            const apiError = (error as { response?: { data?: ApiError } })
                .response?.data?.detail;
            const message =
                parseApiError(apiError) || "Failed to save pipeline";
            setStatusMessages((prev) => ({
                ...prev,
                [pipeline.id]: { type: "error", message },
            }));
        } finally {
            setSavingPipelineId(null);
        }
    };

    const handleRun = async (pipeline: Pipeline) => {
        setRunMessages((prev) => ({ ...prev, [pipeline.id]: null }));
        try {
            setRunningPipelineId(pipeline.id);
            const result = await runMutation.mutateAsync({
                pipelineId: pipeline.id,
                path: payloadDrafts[pipeline.id],
            });
            setRunMessages((prev) => ({
                ...prev,
                [pipeline.id]: {
                    type: "success",
                    message: `Run ${result.id} queued (${result.status})`,
                },
            }));
        } catch (error) {
            const apiError = (error as { response?: { data?: ApiError } })
                .response?.data?.detail;
            const message = parseApiError(apiError) || "Failed to run pipeline";
            setRunMessages((prev) => ({
                ...prev,
                [pipeline.id]: { type: "error", message },
            }));
        } finally {
            setRunningPipelineId(null);
        }
    };

    return (
        <div className="mx-auto flex max-w-5xl flex-col gap-6 px-6 py-10">
            <div>
                <Link
                    href={`/projects/${projectId}`}
                    className="text-xs font-medium uppercase tracking-wide text-zinc-500 hover:text-zinc-700"
                >
                    ← Back to assets
                </Link>
            </div>

            {projectId ? (
                <ProjectNav
                    projectId={projectId}
                    active="pipelines"
                />
            ) : null}

            <section className="overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm">
                <div className="border-b border-zinc-100 px-6 py-5">
                    <h1 className="text-lg font-semibold text-zinc-900">
                        Pipelines
                    </h1>
                    <p className="mt-1 text-sm text-zinc-500">
                        Inspect and tweak trigger/step configuration, then queue
                        ad-hoc runs for testing.
                    </p>
                </div>

                <div className="space-y-8 px-6 py-6">
                    {pipelinesQuery.isLoading ? (
                        <div className="space-y-4">
                            {Array.from({ length: 2 }).map((_, index) => (
                                <div
                                    key={index}
                                    className="h-40 animate-pulse rounded-xl bg-zinc-100"
                                />
                            ))}
                        </div>
                    ) : null}

                    {pipelinesQuery.isError ? (
                        <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                            Unable to load pipelines right now.
                        </div>
                    ) : null}

                    {!pipelinesQuery.isLoading && !hasPipelines ? (
                        <div className="rounded-lg border border-dashed border-zinc-300 bg-zinc-50 px-5 py-10 text-center text-sm text-zinc-500">
                            No pipelines yet. Create one via the API to
                            configure automation for this project.
                        </div>
                    ) : null}

                    {pipelines.map((pipeline) => {
                        const triggerValue = getTriggerValue(pipeline);
                        const stepsValue = getStepsValue(pipeline);
                        const jsonError = jsonErrors[pipeline.id] ?? {};
                        const status = statusMessages[pipeline.id];
                        const runStatus = runMessages[pipeline.id];
                        const isSaving =
                            updateMutation.isPending &&
                            savingPipelineId === pipeline.id;
                        const isQueueing =
                            runMutation.isPending &&
                            runningPipelineId === pipeline.id;
                        return (
                            <article
                                key={pipeline.id}
                                className="space-y-6 rounded-xl border border-zinc-200 bg-white p-5 shadow-sm"
                            >
                                <header className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                                    <div>
                                        <h2 className="text-base font-semibold text-zinc-900">
                                            {pipeline.name}
                                        </h2>
                                        <p className="text-xs uppercase tracking-wide text-zinc-400">
                                            {pipeline.enabled
                                                ? "Enabled"
                                                : "Disabled"}
                                        </p>
                                    </div>
                                    <div className="flex gap-2">
                                        <button
                                            type="button"
                                            onClick={() => handleSave(pipeline)}
                                            disabled={updateMutation.isPending}
                                            className="inline-flex items-center rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:cursor-not-allowed disabled:bg-emerald-300"
                                        >
                                            {isSaving ? "Saving…" : "Save JSON"}
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setTriggerDrafts((prev) => ({
                                                    ...prev,
                                                    [pipeline.id]: formatJson(
                                                        pipeline.trigger_json
                                                    ),
                                                }));
                                                setStepsDrafts((prev) => ({
                                                    ...prev,
                                                    [pipeline.id]: formatJson(
                                                        pipeline.steps_json
                                                    ),
                                                }));
                                                setJsonErrors((prev) => ({
                                                    ...prev,
                                                    [pipeline.id]: {},
                                                }));
                                                setStatusMessages((prev) => ({
                                                    ...prev,
                                                    [pipeline.id]: null,
                                                }));
                                                setRunMessages((prev) => ({
                                                    ...prev,
                                                    [pipeline.id]: null,
                                                }));
                                            }}
                                            className="inline-flex items-center rounded-md border border-zinc-200 px-3 py-1.5 text-xs font-medium text-zinc-600 hover:bg-zinc-50"
                                        >
                                            Reset
                                        </button>
                                    </div>
                                </header>

                                <section className="rounded-lg border border-zinc-200 bg-zinc-50 p-4">
                                    <div className="flex flex-col gap-1">
                                        <h3 className="text-sm font-semibold text-zinc-800">
                                            JSON schema reference
                                        </h3>
                                        <p className="text-xs text-zinc-500">
                                            Pipelines are validated on save and
                                            normalised before they reach the
                                            worker. Use the guidance below to
                                            understand every field that the API
                                            accepts.
                                        </p>
                                    </div>
                                    <div className="mt-4 space-y-6 text-xs text-zinc-600">
                                        <div>
                                            <h4 className="text-sm font-semibold text-zinc-700">
                                                Trigger JSON
                                            </h4>
                                            <p className="mt-1">
                                                Provide a single object
                                                describing what should enqueue
                                                the pipeline. The backend
                                                defaults to a manual trigger
                                                when this block is missing or
                                                empty.
                                            </p>
                                            <ul className="mt-2 list-disc space-y-1 ps-5">
                                                <li>
                                                    <span className="font-semibold">
                                                        type
                                                    </span>{" "}
                                                    — required string (max 128
                                                    characters) that your agent
                                                    uses to decide how to listen
                                                    for executions.
                                                </li>
                                                <li>
                                                    <span className="font-semibold">
                                                        config
                                                    </span>{" "}
                                                    — optional object for
                                                    trigger-specific settings
                                                    (for example cron
                                                    expressions, authentication
                                                    secrets, or lookup keys).
                                                </li>
                                                <li>
                                                    <span className="font-semibold">
                                                        metadata
                                                    </span>{" "}
                                                    — any extra fields are
                                                    preserved and returned; use
                                                    them to store bookkeeping
                                                    data such as source
                                                    identifiers.
                                                </li>
                                            </ul>
                                            <p className="mt-2">
                                                Everything else you include is
                                                left untouched so the worker can
                                                apply its own conventions.
                                            </p>
                                            <div className="mt-3 grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                                                {TRIGGER_SCHEMA_EXAMPLES.map(
                                                    (example) => (
                                                        <figure
                                                            key={example.title}
                                                            className="flex flex-col gap-2 rounded-md border border-zinc-200 bg-white p-3 shadow-sm"
                                                        >
                                                            <figcaption className="text-sm font-semibold text-zinc-800">
                                                                {example.title}
                                                            </figcaption>
                                                            <p className="text-xs text-zinc-500">
                                                                {
                                                                    example.description
                                                                }
                                                            </p>
                                                            <pre className="overflow-x-auto rounded bg-zinc-900 p-3 text-[11px] leading-relaxed text-zinc-100">
                                                                {example.json}
                                                            </pre>
                                                        </figure>
                                                    )
                                                )}
                                            </div>
                                        </div>

                                        <div className="h-px w-full bg-zinc-200" />

                                        <div>
                                            <h4 className="text-sm font-semibold text-zinc-700">
                                                Steps JSON
                                            </h4>
                                            <p className="mt-1">
                                                Supply an ordered array. Each
                                                object becomes an execution step
                                                and is validated before saving
                                                to guarantee required fields are
                                                present.
                                            </p>
                                            <ul className="mt-2 list-disc space-y-1 ps-5">
                                                <li>
                                                    <span className="font-semibold">
                                                        type
                                                    </span>{" "}
                                                    — required string (max 128
                                                    characters) that routes to
                                                    an implementation inside
                                                    your worker or agent.
                                                </li>
                                                <li>
                                                    <span className="font-semibold">
                                                        name
                                                    </span>{" "}
                                                    — optional label surfaced in
                                                    the UI and run logs.
                                                    Defaults to the step type.
                                                </li>
                                                <li>
                                                    <span className="font-semibold">
                                                        config
                                                    </span>{" "}
                                                    — optional object for
                                                    handler arguments (paths,
                                                    presets, API keys, etc.).
                                                </li>
                                                <li>
                                                    <span className="font-semibold">
                                                        when
                                                    </span>{" "}
                                                    — optional object. Leave it
                                                    empty to run unconditionally
                                                    or encode your own
                                                    predicates that the worker
                                                    understands.
                                                </li>
                                                <li>
                                                    Additional custom keys are
                                                    allowed and returned
                                                    untouched, so you can add
                                                    IDs, caching hints, or other
                                                    coordination metadata.
                                                </li>
                                            </ul>
                                            <p className="mt-2">
                                                Steps are persisted exactly as
                                                provided after validation, which
                                                makes it safe to extend the
                                                schema without backend changes.
                                            </p>
                                            <div className="mt-3 grid gap-3 md:grid-cols-2">
                                                {STEP_SCHEMA_EXAMPLES.map(
                                                    (example) => (
                                                        <figure
                                                            key={example.title}
                                                            className="flex flex-col gap-2 rounded-md border border-zinc-200 bg-white p-3 shadow-sm"
                                                        >
                                                            <figcaption className="text-sm font-semibold text-zinc-800">
                                                                {example.title}
                                                            </figcaption>
                                                            <p className="text-xs text-zinc-500">
                                                                {
                                                                    example.description
                                                                }
                                                            </p>
                                                            <pre className="overflow-x-auto rounded bg-zinc-900 p-3 text-[11px] leading-relaxed text-zinc-100">
                                                                {example.json}
                                                            </pre>
                                                        </figure>
                                                    )
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                </section>

                                <div className="grid gap-6 lg:grid-cols-2">
                                    <JsonEditor
                                        label="Trigger JSON"
                                        value={triggerValue}
                                        onChange={(value) => {
                                            setTriggerDrafts((prev) => ({
                                                ...prev,
                                                [pipeline.id]: value,
                                            }));
                                            setJsonErrors((prev) => ({
                                                ...prev,
                                                [pipeline.id]: {
                                                    ...prev[pipeline.id],
                                                    trigger: undefined,
                                                },
                                            }));
                                        }}
                                        minRows={12}
                                        description="Describes when the pipeline executes."
                                        error={jsonError.trigger}
                                    />
                                    <JsonEditor
                                        label="Steps JSON"
                                        value={stepsValue}
                                        onChange={(value) => {
                                            setStepsDrafts((prev) => ({
                                                ...prev,
                                                [pipeline.id]: value,
                                            }));
                                            setJsonErrors((prev) => ({
                                                ...prev,
                                                [pipeline.id]: {
                                                    ...prev[pipeline.id],
                                                    steps: undefined,
                                                },
                                            }));
                                        }}
                                        minRows={12}
                                        description="Ordered execution steps."
                                        error={jsonError.steps}
                                    />
                                </div>

                                <div className="flex flex-col gap-3 rounded-lg border border-zinc-200 bg-zinc-50 p-4">
                                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                                        <div>
                                            <h3 className="text-sm font-semibold text-zinc-800">
                                                Run now
                                            </h3>
                                            <p className="text-xs text-zinc-500">
                                                Optional payload path will be
                                                forwarded to the run worker.
                                            </p>
                                        </div>
                                        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                                            <input
                                                type="text"
                                                value={
                                                    payloadDrafts[
                                                        pipeline.id
                                                    ] ?? ""
                                                }
                                                onChange={(event) => {
                                                    setPayloadDrafts(
                                                        (prev) => ({
                                                            ...prev,
                                                            [pipeline.id]:
                                                                event.target
                                                                    .value,
                                                        })
                                                    );
                                                }}
                                                className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm text-zinc-900 shadow-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-200"
                                                placeholder="Optional: /path/to/input.json"
                                            />
                                            <button
                                                className="inline-flex items-center rounded-md bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-zinc-800 disabled:cursor-not-allowed disabled:bg-zinc-400"
                                                disabled={runMutation.isPending}
                                                onClick={() =>
                                                    handleRun(pipeline)
                                                }
                                                type="button"
                                            >
                                                {isQueueing
                                                    ? "Queueing…"
                                                    : "Run now"}
                                            </button>
                                        </div>
                                    </div>
                                    {runStatus ? (
                                        <p
                                            className={`whitespace-pre-wrap text-xs ${
                                                runStatus.type === "error"
                                                    ? "text-red-600"
                                                    : "text-zinc-600"
                                            }`}
                                        >
                                            {runStatus.message}
                                        </p>
                                    ) : null}
                                </div>

                                {status ? (
                                    <p
                                        className={`whitespace-pre-wrap text-xs ${
                                            status.type === "error"
                                                ? "text-red-600"
                                                : "text-emerald-600"
                                        }`}
                                    >
                                        {status.message}
                                    </p>
                                ) : null}
                            </article>
                        );
                    })}
                </div>
            </section>
        </div>
    );
}
