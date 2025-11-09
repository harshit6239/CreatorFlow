"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useParams } from "next/navigation";
import { FormEvent, useMemo, useState } from "react";

import { ProjectNav } from "@/components/project-nav";
import { api, type ApiError } from "@/lib/api";

type Project = {
    id: string;
    name: string;
    root_path: string;
    figma_file_key: string | null;
    figma_access_token: string | null;
    created_at: string;
};

const normalizeParam = (value: string | string[] | undefined): string => {
    if (!value) return "";
    return Array.isArray(value) ? value[0] ?? "" : value;
};

const fetchProject = async (projectId: string): Promise<Project> => {
    const response = await api.get<Project>(`/projects/${projectId}`);
    return response.data;
};

const updateProject = async (
    projectId: string,
    payload: Partial<Project>
): Promise<Project> => {
    const response = await api.patch<Project>(
        `/projects/${projectId}`,
        payload
    );
    return response.data;
};

export default function ProjectSettingsPage() {
    const params = useParams<{ id: string }>();
    const projectId = normalizeParam(params?.id);
    const queryClient = useQueryClient();

    const projectQuery = useQuery({
        queryKey: ["project", projectId],
        queryFn: () => fetchProject(projectId),
        enabled: Boolean(projectId),
    });

    const project = projectQuery.data;

    const [nameInput, setNameInput] = useState<string | undefined>(undefined);
    const [rootPathInput, setRootPathInput] = useState<string | undefined>(
        undefined
    );
    const [figmaFileKeyInput, setFigmaFileKeyInput] = useState<
        string | undefined
    >(undefined);
    const [figmaAccessTokenInput, setFigmaAccessTokenInput] = useState<
        string | undefined
    >(undefined);
    const [tokenRevealed, setTokenRevealed] = useState(false);
    const [statusMessage, setStatusMessage] = useState<string | null>(null);
    const [errorMessage, setErrorMessage] = useState<string | null>(null);

    const currentName = nameInput ?? project?.name ?? "";
    const currentRootPath = rootPathInput ?? project?.root_path ?? "";
    const currentFigmaFileKey =
        figmaFileKeyInput ?? project?.figma_file_key ?? "";
    const currentFigmaAccessToken =
        figmaAccessTokenInput ?? project?.figma_access_token ?? "";

    const updateMutation = useMutation({
        mutationFn: (payload: Partial<Project>) =>
            updateProject(projectId, payload),
        onSuccess: async (updated) => {
            setStatusMessage("Project settings saved");
            setErrorMessage(null);
            setTokenRevealed(false);
            await queryClient.invalidateQueries({
                queryKey: ["project", projectId],
            });
            setNameInput(updated.name ?? "");
            setRootPathInput(updated.root_path ?? "");
            setFigmaFileKeyInput(updated.figma_file_key ?? "");
            setFigmaAccessTokenInput(updated.figma_access_token ?? "");
        },
        onError: (error: unknown) => {
            const apiError = (error as { response?: { data?: ApiError } })
                .response?.data;
            const detail = apiError?.detail;
            setErrorMessage(
                Array.isArray(detail)
                    ? detail.join("\n")
                    : typeof detail === "string"
                    ? detail
                    : "Unable to save project"
            );
            setStatusMessage(null);
        },
    });

    const isLoading = projectQuery.isLoading;
    const isSaving = updateMutation.isPending;

    const hasFigmaConfig = useMemo(() => {
        return Boolean(currentFigmaFileKey || currentFigmaAccessToken);
    }, [currentFigmaFileKey, currentFigmaAccessToken]);

    const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (!projectId || !project) {
            return;
        }
        setStatusMessage(null);
        setErrorMessage(null);
        await updateMutation.mutateAsync({
            name: currentName,
            root_path: currentRootPath,
            figma_file_key: currentFigmaFileKey ? currentFigmaFileKey : null,
            figma_access_token: currentFigmaAccessToken
                ? currentFigmaAccessToken
                : null,
        });
    };

    return (
        <div className="mx-auto flex max-w-3xl flex-col gap-6 px-6 py-10">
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
                    active="settings"
                />
            ) : null}

            <section className="overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm">
                <div className="border-b border-zinc-100 px-6 py-5">
                    <h1 className="text-lg font-semibold text-zinc-900">
                        Project settings
                    </h1>
                    <p className="mt-1 text-sm text-zinc-500">
                        Update metadata, root path, and Figma credentials used
                        for comment synchronization.
                    </p>
                </div>

                <form
                    className="space-y-6 px-6 py-6"
                    onSubmit={handleSubmit}
                >
                    {isLoading ? (
                        <div className="space-y-3">
                            <div className="h-4 animate-pulse rounded bg-zinc-100" />
                            <div className="h-4 animate-pulse rounded bg-zinc-100" />
                            <div className="h-32 animate-pulse rounded bg-zinc-100" />
                        </div>
                    ) : null}

                    {!isLoading ? (
                        <>
                            <div className="space-y-2">
                                <label className="block text-sm font-medium text-zinc-800">
                                    Project name
                                </label>
                                <input
                                    type="text"
                                    value={currentName}
                                    onChange={(event) =>
                                        setNameInput(event.target.value)
                                    }
                                    className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm text-zinc-900 shadow-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-200"
                                    maxLength={255}
                                    required
                                />
                            </div>

                            <div className="space-y-2">
                                <label className="block text-sm font-medium text-zinc-800">
                                    Root path
                                </label>
                                <input
                                    type="text"
                                    value={currentRootPath}
                                    onChange={(event) =>
                                        setRootPathInput(event.target.value)
                                    }
                                    className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm text-zinc-900 shadow-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-200"
                                    required
                                />
                                <p className="text-xs text-zinc-500">
                                    Path on disk or remote storage where media
                                    for this project lives.
                                </p>
                            </div>

                            <div className="space-y-2">
                                <div className="flex items-center justify-between">
                                    <label className="text-sm font-medium text-zinc-800">
                                        Figma file key
                                    </label>
                                    {hasFigmaConfig ? (
                                        <span className="text-xs text-zinc-500">
                                            Required for comment sync
                                        </span>
                                    ) : null}
                                </div>
                                <input
                                    type="text"
                                    value={currentFigmaFileKey}
                                    onChange={(event) =>
                                        setFigmaFileKeyInput(
                                            event.target.value.trim()
                                        )
                                    }
                                    className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm text-zinc-900 shadow-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-200"
                                    maxLength={255}
                                    placeholder="e.g. AbCdEfGhIjklMNopQrStUv"
                                />
                                <p className="text-xs text-zinc-500">
                                    From the Figma file URL after{" "}
                                    <code>/file/</code>.
                                </p>
                            </div>

                            <div className="space-y-2">
                                <label className="block text-sm font-medium text-zinc-800">
                                    Figma access token
                                </label>
                                <div className="relative">
                                    <input
                                        type={
                                            tokenRevealed ? "text" : "password"
                                        }
                                        value={currentFigmaAccessToken}
                                        onChange={(event) =>
                                            setFigmaAccessTokenInput(
                                                event.target.value.trim()
                                            )
                                        }
                                        className="w-full rounded-lg border border-zinc-300 px-3 py-2 pr-24 text-sm text-zinc-900 shadow-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-200"
                                        maxLength={255}
                                        placeholder="Paste Figma personal access token"
                                        autoComplete="off"
                                    />
                                    <button
                                        type="button"
                                        onClick={() =>
                                            setTokenRevealed((prev) => !prev)
                                        }
                                        className="absolute inset-y-0 right-2 inline-flex items-center rounded-md border border-zinc-300 bg-white px-2 text-xs font-medium text-zinc-600 hover:bg-zinc-100"
                                    >
                                        {tokenRevealed ? "Hide" : "Show"}
                                    </button>
                                </div>
                                <p className="text-xs text-zinc-500">
                                    Personal access token with{" "}
                                    <code>files:read</code> scope.
                                </p>
                            </div>

                            <div className="flex items-center justify-between border-t border-dashed border-zinc-200 pt-4">
                                <div className="space-y-1 text-xs text-zinc-500">
                                    <p>
                                        Need help? Ensure Gemini and Figma
                                        credentials are set before syncing
                                        comments.
                                    </p>
                                </div>
                                <button
                                    type="submit"
                                    disabled={isSaving || !project}
                                    className="inline-flex items-center rounded-md bg-emerald-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-emerald-500 disabled:cursor-not-allowed disabled:bg-emerald-300"
                                >
                                    {isSaving ? "Saving…" : "Save changes"}
                                </button>
                            </div>
                        </>
                    ) : null}

                    {statusMessage ? (
                        <div className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
                            {statusMessage}
                        </div>
                    ) : null}

                    {errorMessage ? (
                        <div className="whitespace-pre-wrap rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                            {errorMessage}
                        </div>
                    ) : null}
                </form>
            </section>
        </div>
    );
}
