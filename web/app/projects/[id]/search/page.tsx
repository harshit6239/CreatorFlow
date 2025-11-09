"use client";

import { useMutation } from "@tanstack/react-query";
import Image from "next/image";
import Link from "next/link";
import { useParams } from "next/navigation";
import { FormEvent, useMemo, useState } from "react";

import { ProjectNav } from "@/components/project-nav";
import { api } from "@/lib/api";

const DEFAULT_TOP_K = 12;

const normalizeParam = (value: string | string[] | undefined): string => {
    if (!value) return "";
    return Array.isArray(value) ? value[0] ?? "" : value;
};

const isHttpish = (value: unknown): value is string => {
    return (
        typeof value === "string" &&
        (value.startsWith("http://") ||
            value.startsWith("https://") ||
            value.startsWith("data:"))
    );
};

const asString = (value: unknown): string | null => {
    return typeof value === "string" && value.length > 0 ? value : null;
};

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

type AssetSummary = {
    id: string;
    project_id: string;
    path: string;
    media_type: string;
    created_at: string;
};

type VersionSummary = {
    id: string;
    asset_id: string;
    tag: string;
    metadata: Record<string, unknown> | null;
    created_at: string;
    thumbnail_url: string | null;
};

type SearchHit = {
    id: string;
    score: number;
    metadata: Record<string, unknown> | null;
    asset: AssetSummary | null;
    version: VersionSummary | null;
};

type SearchResponse = {
    results: SearchHit[];
};

const performSearch = async (payload: {
    query: string;
    top_k: number;
}): Promise<SearchResponse> => {
    const { data } = await api.post<SearchResponse>("/search", payload);
    return data;
};

const extractThumbnail = (hit: SearchHit): string | null => {
    const direct = toAbsoluteUrl(hit.version?.thumbnail_url ?? null);
    if (direct) {
        return direct;
    }
    const candidates: unknown[] = [];
    if (hit.version?.metadata) {
        candidates.push(hit.version.metadata["thumb"]);
        candidates.push(hit.version.metadata["thumbnail_path"]);
        candidates.push(hit.version.metadata["thumbnail"]);
    }
    if (hit.metadata) {
        candidates.push(hit.metadata["thumb"]);
        candidates.push(hit.metadata["thumbnail_path"]);
    }
    for (const value of candidates) {
        if (isHttpish(value)) {
            return value;
        }
    }
    return null;
};

const formatScore = (score: number): string => {
    if (!Number.isFinite(score)) return "0.00";
    return score.toFixed(2);
};

export default function ProjectSearchPage() {
    const params = useParams<{ id: string }>();
    const projectId = normalizeParam(params?.id);
    const [query, setQuery] = useState<string>("");
    const [topK, setTopK] = useState<number>(DEFAULT_TOP_K);

    const searchMutation = useMutation({
        mutationFn: performSearch,
    });

    const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const trimmed = query.trim();
        if (!trimmed) return;
        const safeTopK =
            Number.isFinite(topK) && topK > 0
                ? Math.min(Math.floor(topK), 50)
                : DEFAULT_TOP_K;
        searchMutation.mutate({ query: trimmed, top_k: safeTopK });
    };

    const filteredResults = useMemo(() => {
        const baseResults = searchMutation.data?.results ?? [];
        if (!projectId) {
            return baseResults;
        }
        return baseResults.filter((hit) => {
            if (!hit.asset) return true;
            return hit.asset.project_id === projectId;
        });
    }, [projectId, searchMutation.data]);

    return (
        <div className="mx-auto flex max-w-5xl flex-col gap-8 px-6 py-10">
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
                    active="search"
                />
            ) : null}

            <section className="rounded-2xl border border-zinc-200 bg-white shadow-sm">
                <header className="flex items-center justify-between gap-3 border-b border-zinc-100 px-6 py-4">
                    <div>
                        <h1 className="text-lg font-medium text-zinc-900">
                            Semantic search
                        </h1>
                        <p className="text-xs text-zinc-500">
                            Query CLIP embeddings to find related renders and
                            frames.
                        </p>
                    </div>
                    {searchMutation.isPending ? (
                        <span className="text-xs text-zinc-500">
                            Searching…
                        </span>
                    ) : null}
                </header>

                <form
                    className="flex flex-col gap-4 px-6 py-5 md:flex-row md:items-end"
                    onSubmit={handleSubmit}
                >
                    <div className="flex-1">
                        <label
                            className="text-sm font-medium text-zinc-700"
                            htmlFor="search-query"
                        >
                            Search query
                        </label>
                        <input
                            id="search-query"
                            value={query}
                            onChange={(event) => setQuery(event.target.value)}
                            placeholder="Describe the shot you need…"
                            className="mt-1 w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 shadow-sm focus:border-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-200"
                        />
                    </div>
                    <div className="w-full md:w-32">
                        <label
                            className="text-sm font-medium text-zinc-700"
                            htmlFor="search-topk"
                        >
                            Top K
                        </label>
                        <input
                            id="search-topk"
                            type="number"
                            min={1}
                            max={50}
                            value={topK}
                            onChange={(event) =>
                                setTopK(Number(event.target.value))
                            }
                            className="mt-1 w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 shadow-sm focus:border-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-200"
                        />
                    </div>
                    <div className="md:w-auto">
                        <button
                            type="submit"
                            className="inline-flex h-10 items-center justify-center rounded-lg bg-zinc-900 px-5 text-sm font-medium text-white transition hover:bg-zinc-800 disabled:cursor-not-allowed disabled:bg-zinc-400"
                            disabled={!query.trim() || searchMutation.isPending}
                        >
                            {searchMutation.isPending
                                ? "Searching…"
                                : "Run search"}
                        </button>
                    </div>
                </form>

                {searchMutation.isError ? (
                    <div className="px-6 pb-5">
                        <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                            Unable to complete search. Please try again.
                        </p>
                    </div>
                ) : null}

                <div className="px-6 pb-6">
                    {filteredResults.length === 0 && searchMutation.data ? (
                        <p className="text-sm text-zinc-500">
                            No results yet. Try another prompt.
                        </p>
                    ) : null}

                    {filteredResults.length > 0 ? (
                        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                            {filteredResults.map((hit) => {
                                const thumbnail = extractThumbnail(hit);
                                const hasPreview = isHttpish(thumbnail);
                                const assetPath =
                                    hit.asset?.path ??
                                    asString(hit.metadata?.["path"]) ??
                                    "Unknown asset";
                                const versionTag = hit.version?.tag ?? "Latest";
                                const assetId =
                                    hit.asset?.id ??
                                    hit.version?.asset_id ??
                                    null;
                                return (
                                    <article
                                        key={`${hit.id}-${
                                            assetId ?? "unknown"
                                        }`}
                                        className="group overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm transition hover:-translate-y-0.5 hover:shadow-md"
                                    >
                                        <div className="relative h-40 w-full overflow-hidden border-b border-zinc-100 bg-zinc-100">
                                            {hasPreview && thumbnail ? (
                                                <Image
                                                    fill
                                                    sizes="300px"
                                                    src={thumbnail}
                                                    alt={assetPath}
                                                    className="object-cover"
                                                />
                                            ) : (
                                                <div className="flex h-full items-center justify-center text-[11px] uppercase tracking-wide text-zinc-400">
                                                    No preview
                                                </div>
                                            )}
                                            <span className="absolute left-3 top-3 inline-flex items-center rounded-full bg-black/80 px-2 py-0.5 text-[11px] font-semibold text-white">
                                                Score {formatScore(hit.score)}
                                            </span>
                                        </div>
                                        <div className="flex flex-col gap-2 px-4 py-3">
                                            <span className="line-clamp-2 font-mono text-xs text-zinc-700">
                                                {assetPath}
                                            </span>
                                            <span className="inline-flex w-min items-center rounded-full bg-zinc-100 px-3 py-1 text-[11px] font-medium uppercase tracking-wide text-zinc-600">
                                                {versionTag}
                                            </span>
                                            {assetId ? (
                                                <Link
                                                    href={`/assets/${assetId}`}
                                                    className="inline-flex items-center text-xs font-semibold text-zinc-900 underline-offset-4 hover:underline"
                                                >
                                                    View asset →
                                                </Link>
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
