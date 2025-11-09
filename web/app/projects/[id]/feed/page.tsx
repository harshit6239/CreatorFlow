"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useMemo, useState } from "react";

import { ProjectNav } from "@/components/project-nav";
import { api } from "@/lib/api";

type FigmaComment = {
    id?: string;
    message?: string;
    created_at?: string;
    resolved_at?: string | null;
    user_handle?: string | null;
    user_name?: string | null;
    link?: string | null;
};

type ProjectFeedback = {
    id: string;
    asset_id: string;
    source: string;
    text: string | null;
    summary: string | null;
    created_at: string;
    metadata: Record<string, unknown> & {
        comments?: FigmaComment[];
        node_id?: string | null;
    };
};

type TaskCreatePayload = {
    project_id: string;
    title: string;
    description?: string;
};

type ApiError = {
    detail?: string | string[];
};

type TaskResponse = {
    id: string;
    project_id: string;
    title: string;
    description: string | null;
    status: string;
    created_at: string;
};

const normalizeParam = (value: string | string[] | undefined): string => {
    if (!value) return "";
    return Array.isArray(value) ? value[0] ?? "" : value;
};

const fetchProjectFeedback = async (
    projectId: string
): Promise<ProjectFeedback[]> => {
    const response = await api.get<ProjectFeedback[]>(
        `/projects/${projectId}/feedback`
    );
    return response.data;
};

const createTask = async (
    payload: TaskCreatePayload
): Promise<TaskResponse> => {
    const response = await api.post<TaskResponse>("/tasks", payload);
    return response.data;
};

const buildTaskTitle = (feedback: ProjectFeedback): string => {
    const base = feedback.summary ?? feedback.text ?? "Feedback item";
    const trimmed = base.split("\n")[0].trim();
    return trimmed.length > 120 ? `${trimmed.slice(0, 117)}...` : trimmed;
};

const buildTaskDescription = (
    feedback: ProjectFeedback
): string | undefined => {
    const comments = Array.isArray(feedback.metadata?.comments)
        ? (feedback.metadata.comments as FigmaComment[])
        : [];
    const commentLines = comments
        .map((comment) => {
            const author =
                comment.user_name || comment.user_handle || "Reviewer";
            return `- ${author}: ${comment.message ?? "(no message)"}`;
        })
        .join("\n");
    const fallback = feedback.text ?? undefined;
    const combined = [commentLines, fallback]
        .filter((section) => section && section.trim().length > 0)
        .join("\n\n");
    return combined.length > 0 ? combined : undefined;
};

const formatRelativeTime = (isoDate: string): string => {
    const date = new Date(isoDate);
    if (Number.isNaN(date.getTime())) return isoDate;
    const diffMs = Date.now() - date.getTime();
    const seconds = Math.max(1, Math.floor(diffMs / 1000));
    const minutes = Math.floor(seconds / 60);
    const hours = Math.floor(minutes / 60);
    const days = Math.floor(hours / 24);

    if (days > 0) return `${days} day${days === 1 ? "" : "s"} ago`;
    if (hours > 0) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
    if (minutes > 0) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
    return `${seconds} second${seconds === 1 ? "" : "s"} ago`;
};

const formatSourceLabel = (source: string): string => {
    switch (source.toLowerCase()) {
        case "figma":
            return "Figma";
        default:
            return source;
    }
};

export default function ProjectFeedPage() {
    const params = useParams<{ id: string }>();
    const projectId = normalizeParam(params?.id);
    const [expanded, setExpanded] = useState<Record<string, boolean>>({});
    const [activeMessage, setActiveMessage] = useState<string | null>(null);
    const [errorMessage, setErrorMessage] = useState<string | null>(null);
    const [pendingId, setPendingId] = useState<string | null>(null);

    const {
        data: feedbackItems,
        isLoading,
        error,
        refetch,
    } = useQuery({
        queryKey: ["project-feedback", projectId],
        queryFn: () => fetchProjectFeedback(projectId),
        enabled: Boolean(projectId),
    });

    const { mutateAsync } = useMutation({
        mutationFn: createTask,
    });

    const handleToggleComments = (id: string) => {
        setExpanded((prev) => ({
            ...prev,
            [id]: !prev[id],
        }));
    };

    const handleCreateTask = async (item: ProjectFeedback) => {
        if (!projectId) return;
        try {
            setPendingId(item.id);
            setActiveMessage(null);
            setErrorMessage(null);
            const title = buildTaskTitle(item);
            const description = buildTaskDescription(item);
            await mutateAsync({
                project_id: projectId,
                title,
                description,
            });
            setActiveMessage("Task created from feedback");
            await refetch();
        } catch (err) {
            const apiError = (err as { response?: { data?: ApiError } })
                .response?.data?.detail;
            const formatted = Array.isArray(apiError)
                ? apiError.join("\n")
                : apiError || "Failed to create task";
            setErrorMessage(formatted);
        } finally {
            setPendingId(null);
        }
    };

    const emptyState = useMemo(() => {
        if (isLoading) return false;
        return (feedbackItems?.length ?? 0) === 0;
    }, [feedbackItems, isLoading]);

    return (
        <div className="mx-auto flex max-w-4xl flex-col gap-6 px-6 py-10">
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
                    active="feed"
                />
            ) : null}

            <section className="overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm">
                <div className="px-6 py-5">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                        <div>
                            <h1 className="text-lg font-semibold text-zinc-900">
                                Project feed
                            </h1>
                            <p className="text-sm text-zinc-500">
                                Figma comment threads are normalized into
                                feedback cards. Summaries are auto-generated
                                where possible.
                            </p>
                        </div>
                    </div>

                    {error ? (
                        <div className="mt-4 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                            Unable to load feedback right now. Please try again
                            shortly.
                        </div>
                    ) : null}

                    {errorMessage ? (
                        <div className="mt-4 whitespace-pre-wrap rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                            {errorMessage}
                        </div>
                    ) : null}

                    {activeMessage ? (
                        <div className="mt-4 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
                            {activeMessage}
                        </div>
                    ) : null}

                    {isLoading ? (
                        <div className="mt-6 space-y-4">
                            {Array.from({ length: 3 }).map((_, index) => (
                                <div
                                    key={index}
                                    className="h-24 animate-pulse rounded-xl bg-zinc-100"
                                />
                            ))}
                        </div>
                    ) : null}

                    {emptyState ? (
                        <div className="mt-8 rounded-xl border border-dashed border-zinc-300 bg-zinc-50 px-6 py-10 text-center">
                            <h2 className="text-base font-medium text-zinc-800">
                                No feedback yet
                            </h2>
                            <p className="mt-2 text-sm text-zinc-500">
                                Connect a Figma file and trigger a sync to see
                                reviewer comments grouped here.
                            </p>
                        </div>
                    ) : null}

                    {feedbackItems && feedbackItems.length > 0 ? (
                        <div className="mt-6 space-y-5">
                            {feedbackItems.map((item) => {
                                const comments = Array.isArray(
                                    item.metadata?.comments
                                )
                                    ? (item.metadata.comments as FigmaComment[])
                                    : [];
                                const showRaw = expanded[item.id] ?? false;
                                const nodeId =
                                    (item.metadata?.node_id as
                                        | string
                                        | undefined) ?? undefined;
                                return (
                                    <article
                                        key={item.id}
                                        className="rounded-xl border border-zinc-200 bg-white shadow-sm"
                                    >
                                        <div className="flex flex-col gap-3 px-5 py-4">
                                            <header className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                                                <div>
                                                    <span className="inline-flex items-center rounded-full bg-zinc-100 px-2.5 py-1 text-xs font-medium text-zinc-700">
                                                        {formatSourceLabel(
                                                            item.source
                                                        )}
                                                    </span>
                                                    <h2 className="mt-2 text-base font-semibold text-zinc-900">
                                                        {item.summary ??
                                                            item.text ??
                                                            "Feedback"}
                                                    </h2>
                                                    <p className="text-sm text-zinc-500">
                                                        {formatRelativeTime(
                                                            item.created_at
                                                        )}
                                                    </p>
                                                </div>

                                                <div className="flex gap-2">
                                                    <button
                                                        type="button"
                                                        onClick={() =>
                                                            handleToggleComments(
                                                                item.id
                                                            )
                                                        }
                                                        className="inline-flex items-center rounded-md border border-zinc-200 px-3 py-1.5 text-xs font-medium text-zinc-600 hover:bg-zinc-50"
                                                    >
                                                        {showRaw
                                                            ? "Hide raw"
                                                            : `View raw (${comments.length})`}
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() =>
                                                            handleCreateTask(
                                                                item
                                                            )
                                                        }
                                                        disabled={
                                                            pendingId ===
                                                            item.id
                                                        }
                                                        className="inline-flex items-center rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:cursor-not-allowed disabled:bg-emerald-300"
                                                    >
                                                        {pendingId === item.id
                                                            ? "Creating..."
                                                            : "Create task"}
                                                    </button>
                                                </div>
                                            </header>

                                            {item.summary ? (
                                                <p className="text-sm text-zinc-700">
                                                    {item.summary}
                                                </p>
                                            ) : null}

                                            {nodeId ? (
                                                <p className="text-xs text-zinc-400">
                                                    Node: {nodeId}
                                                </p>
                                            ) : null}

                                            {showRaw && comments.length > 0 ? (
                                                <div className="space-y-3 rounded-lg border border-zinc-200 bg-zinc-50 px-4 py-3 text-sm text-zinc-700">
                                                    {comments.map((comment) => (
                                                        <div
                                                            key={
                                                                comment.id ??
                                                                comment.created_at
                                                            }
                                                            className="space-y-1"
                                                        >
                                                            <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500">
                                                                <span>
                                                                    {comment.user_name ||
                                                                        comment.user_handle ||
                                                                        "Reviewer"}
                                                                </span>
                                                                {comment.created_at ? (
                                                                    <span>
                                                                        ·{" "}
                                                                        {formatRelativeTime(
                                                                            comment.created_at
                                                                        )}
                                                                    </span>
                                                                ) : null}
                                                                {comment.link ? (
                                                                    <Link
                                                                        href={
                                                                            comment.link
                                                                        }
                                                                        target="_blank"
                                                                        rel="noreferrer"
                                                                        className="text-emerald-600 hover:text-emerald-500"
                                                                    >
                                                                        Open in
                                                                        Figma
                                                                    </Link>
                                                                ) : null}
                                                            </div>
                                                            <p>
                                                                {comment.message ??
                                                                    "(no message)"}
                                                            </p>
                                                        </div>
                                                    ))}
                                                </div>
                                            ) : null}
                                        </div>
                                    </article>
                                );
                            })}
                        </div>
                    ) : null}
                </div>
            </section>
        </div>
    );
}
