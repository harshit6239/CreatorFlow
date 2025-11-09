"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import Image from "next/image";
import { useParams } from "next/navigation";

import { ProjectNav } from "@/components/project-nav";
import { api } from "@/lib/api";

type Project = {
    id: string;
    name: string;
    root_path: string;
    created_at: string;
};

type ProjectAssetSummary = {
    id: string;
    path: string;
    media_type: string;
    created_at: string;
    latest_version_tag: string | null;
    latest_version_thumb: string | null;
};

const EMPTY_ASSETS: ProjectAssetSummary[] = [];

const toAbsoluteUrl = (value: string | null | undefined): string | null => {
    if (!value) return null;
    if (
        value.startsWith("http://") ||
        value.startsWith("https://") ||
        value.startsWith("data:")
    ) {
        return value;
    }

    const base = (
        process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000"
    ).trim();
    if (!base) return value;

    const normalizedBase = base.endsWith("/") ? base.slice(0, -1) : base;
    const normalizedPath = value.startsWith("/") ? value : `/${value}`;
    return `${normalizedBase}${normalizedPath}`;
};

const fetchProject = async (projectId: string): Promise<Project> => {
    const { data } = await api.get<Project>(`/projects/${projectId}`);
    return data;
};

const fetchAssets = async (
    projectId: string
): Promise<ProjectAssetSummary[]> => {
    const { data } = await api.get<ProjectAssetSummary[]>(
        `/projects/${projectId}/assets`
    );
    return data;
};

const normalizeParam = (value: string | string[] | undefined): string => {
    if (!value) return "";
    return Array.isArray(value) ? value[0] ?? "" : value;
};

export default function ProjectAssetsPage() {
    const params = useParams<{ id: string }>();
    const projectId = normalizeParam(params?.id);

    const projectQuery = useQuery({
        queryKey: ["project", projectId],
        queryFn: () => fetchProject(projectId),
        enabled: Boolean(projectId),
    });

    const assetsQuery = useQuery({
        queryKey: ["project", projectId, "assets"],
        queryFn: () => fetchAssets(projectId),
        enabled: Boolean(projectId),
    });

    const project = projectQuery.data;
    const assets = assetsQuery.data ?? EMPTY_ASSETS;

    return (
        <div className="mx-auto flex max-w-5xl flex-col gap-8 px-6 py-10">
            <div className="flex flex-col gap-4">
                <div>
                    <Link
                        href="/"
                        className="text-xs font-medium uppercase tracking-wide text-zinc-500 hover:text-zinc-700"
                    >
                        ← Back to dashboard
                    </Link>
                </div>
                <div>
                    <h1 className="text-2xl font-semibold text-zinc-900">
                        {projectQuery.isLoading
                            ? "Loading project…"
                            : project?.name ?? "Project"}
                    </h1>
                    {project?.root_path ? (
                        <p className="mt-1 text-sm text-zinc-500">
                            Root path:{" "}
                            <span className="font-medium text-zinc-700">
                                {project.root_path}
                            </span>
                        </p>
                    ) : null}
                </div>
            </div>

            {projectId ? (
                <ProjectNav
                    projectId={projectId}
                    active="assets"
                />
            ) : null}

            <section className="rounded-2xl border border-zinc-200 bg-white shadow-sm">
                <header className="flex items-center justify-between gap-3 border-b border-zinc-100 px-6 py-4">
                    <div>
                        <h2 className="text-lg font-medium text-zinc-900">
                            Assets
                        </h2>
                        <p className="text-xs text-zinc-500">
                            Latest renders and media indexed for this project.
                        </p>
                    </div>
                    <div className="flex items-center gap-3">
                        {assetsQuery.isFetching ? (
                            <span className="text-xs text-zinc-500">
                                Refreshing…
                            </span>
                        ) : null}
                        {projectId ? (
                            <Link
                                href={`/projects/${projectId}/settings`}
                                className="inline-flex items-center rounded-lg border border-zinc-200 px-3 py-1.5 text-xs font-medium text-zinc-700 transition hover:border-zinc-300 hover:text-zinc-900"
                            >
                                Project settings
                            </Link>
                        ) : null}
                    </div>
                </header>

                <div className="px-6 py-5">
                    {assetsQuery.isLoading ? (
                        <p className="text-sm text-zinc-500">Loading assets…</p>
                    ) : null}
                    {assetsQuery.isError ? (
                        <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                            Unable to load assets. Please try again.
                        </p>
                    ) : null}

                    {!assetsQuery.isLoading && assets.length === 0 ? (
                        <p className="text-sm text-zinc-500">
                            No assets found yet. Once renders complete, you’ll
                            see them here.
                        </p>
                    ) : null}

                    {assets.length > 0 ? (
                        <div className="overflow-hidden rounded-xl border border-zinc-100">
                            <table className="min-w-full divide-y divide-zinc-100 text-sm">
                                <thead className="bg-zinc-50">
                                    <tr>
                                        <th className="px-4 py-3 text-left font-medium text-zinc-600">
                                            Preview
                                        </th>
                                        <th className="px-4 py-3 text-left font-medium text-zinc-600">
                                            Path
                                        </th>
                                        <th className="px-4 py-3 text-left font-medium text-zinc-600">
                                            Latest version
                                        </th>
                                        <th className="px-4 py-3 text-right font-medium text-zinc-600">
                                            Actions
                                        </th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-zinc-100 bg-white">
                                    {assets.map((asset) => {
                                        const previewSrc = toAbsoluteUrl(
                                            asset.latest_version_thumb
                                        );
                                        const hasPreview = Boolean(previewSrc);
                                        return (
                                            <tr
                                                key={asset.id}
                                                className="hover:bg-zinc-50"
                                            >
                                                <td className="px-4 py-3">
                                                    <div className="relative h-14 w-20 overflow-hidden rounded-lg border border-zinc-200 bg-zinc-100">
                                                        {hasPreview ? (
                                                            <Image
                                                                fill
                                                                priority={false}
                                                                sizes="80px"
                                                                src={
                                                                    previewSrc ??
                                                                    ""
                                                                }
                                                                alt="Asset thumbnail"
                                                                className="object-cover"
                                                            />
                                                        ) : (
                                                            <div className="flex h-full items-center justify-center text-[10px] uppercase tracking-wide text-zinc-400">
                                                                No preview
                                                            </div>
                                                        )}
                                                    </div>
                                                </td>
                                                <td className="px-4 py-3 align-top">
                                                    <div className="flex flex-col gap-1">
                                                        <span className="font-mono text-xs text-zinc-700">
                                                            {asset.path}
                                                        </span>
                                                        <span className="text-[11px] uppercase tracking-wide text-zinc-400">
                                                            {asset.media_type}
                                                        </span>
                                                    </div>
                                                </td>
                                                <td className="px-4 py-3 align-top">
                                                    <span className="inline-flex items-center rounded-full bg-zinc-100 px-3 py-1 text-xs font-medium text-zinc-700">
                                                        {asset.latest_version_tag ??
                                                            "—"}
                                                    </span>
                                                </td>
                                                <td className="px-4 py-3 align-top text-right">
                                                    <Link
                                                        href={`/assets/${asset.id}`}
                                                        className="inline-flex items-center rounded-lg border border-zinc-200 px-3 py-1 text-xs font-medium text-zinc-700 transition hover:border-zinc-300 hover:text-zinc-900"
                                                    >
                                                        View versions
                                                    </Link>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    ) : null}
                </div>
            </section>
        </div>
    );
}
