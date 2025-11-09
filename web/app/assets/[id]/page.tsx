"use client";

import { useQuery } from "@tanstack/react-query";
import Image from "next/image";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useMemo, useState } from "react";

import { api } from "@/lib/api";

const isHttpish = (value: unknown): value is string => {
    return (
        typeof value === "string" &&
        (value.startsWith("http://") ||
            value.startsWith("https://") ||
            value.startsWith("data:"))
    );
};

const normalizeParam = (value: string | string[] | undefined): string => {
    if (!value) return "";
    return Array.isArray(value) ? value[0] ?? "" : value;
};

type VersionSummary = {
    id: string;
    asset_id: string;
    tag: string;
    metadata: Record<string, unknown> | null;
    created_at: string;
    thumbnail_url: string | null;
};

type AssetDetail = {
    id: string;
    project_id: string;
    path: string;
    media_type: string;
    hash: string;
    created_at: string;
    latest_version_tag: string | null;
    latest_version_thumb: string | null;
    versions: VersionSummary[];
};

const fetchAsset = async (assetId: string): Promise<AssetDetail> => {
    const { data } = await api.get<AssetDetail>(`/assets/${assetId}`);
    return data;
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

const extractThumb = (version: VersionSummary | null): string | null => {
    if (!version) return null;
    const direct = toAbsoluteUrl(version.thumbnail_url);
    if (direct) {
        return direct;
    }

    if (!version.metadata) return null;
    const candidates = [
        version.metadata["thumb"],
        version.metadata["thumbnail_path"],
        version.metadata["thumbnail"],
    ];
    for (const candidate of candidates) {
        if (isHttpish(candidate)) {
            return candidate;
        }
    }
    return null;
};

const formatDate = (value: string | undefined): string => {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
        return value;
    }
    return date.toLocaleString();
};

export default function AssetDetailPage() {
    const params = useParams<{ id: string }>();
    const assetId = normalizeParam(params?.id);

    const assetQuery = useQuery({
        queryKey: ["asset", assetId],
        queryFn: () => fetchAsset(assetId),
        enabled: Boolean(assetId),
    });

    const versions = useMemo(
        () => assetQuery.data?.versions ?? [],
        [assetQuery.data]
    );

    const [selectedLeftId, setSelectedLeftId] = useState<string | null>(null);
    const [selectedRightId, setSelectedRightId] = useState<string | null>(null);

    const defaultLeftId = versions[0]?.id ?? null;
    const defaultRightId = versions[1]?.id ?? versions[0]?.id ?? null;

    const resolvedLeftId = useMemo(() => {
        if (!selectedLeftId) return null;
        return versions.some((version) => version.id === selectedLeftId)
            ? selectedLeftId
            : null;
    }, [selectedLeftId, versions]);

    const resolvedRightId = useMemo(() => {
        if (!selectedRightId) return null;
        return versions.some((version) => version.id === selectedRightId)
            ? selectedRightId
            : null;
    }, [selectedRightId, versions]);

    const effectiveLeftId = resolvedLeftId ?? defaultLeftId;
    const effectiveRightId = resolvedRightId ?? defaultRightId;

    const leftVersion = useMemo(
        () =>
            versions.find((version) => version.id === effectiveLeftId) ??
            versions[0] ??
            null,
        [effectiveLeftId, versions]
    );
    const rightVersion = useMemo(
        () =>
            versions.find((version) => version.id === effectiveRightId) ??
            versions[1] ??
            versions[0] ??
            null,
        [effectiveRightId, versions]
    );

    const projectLink = assetQuery.data
        ? `/projects/${assetQuery.data.project_id}`
        : "/";

    const renderPreview = (version: VersionSummary | null, label: string) => {
        const thumb = extractThumb(version);
        const hasPreview = isHttpish(thumb);
        return (
            <div className="flex flex-col gap-3">
                <div className="flex items-center justify-between">
                    <span className="text-sm font-medium text-zinc-700">
                        {label}
                    </span>
                    <span className="text-xs text-zinc-500">
                        {version ? formatDate(version.created_at) : "—"}
                    </span>
                </div>
                <div className="relative h-64 w-full overflow-hidden rounded-2xl border border-zinc-200 bg-zinc-100">
                    {hasPreview && thumb ? (
                        <Image
                            fill
                            sizes="400px"
                            src={thumb}
                            alt={`${label} thumbnail`}
                            className="object-cover"
                        />
                    ) : (
                        <div className="flex h-full items-center justify-center text-[11px] uppercase tracking-wide text-zinc-400">
                            No preview available
                        </div>
                    )}
                </div>
                <div className="rounded-lg border border-zinc-200 bg-white px-4 py-3 text-xs text-zinc-600">
                    <dl className="grid gap-1">
                        <div className="flex justify-between gap-2">
                            <dt className="font-medium text-zinc-700">Tag</dt>
                            <dd className="font-mono text-zinc-800">
                                {version?.tag ?? "—"}
                            </dd>
                        </div>
                        <div className="flex justify-between gap-2">
                            <dt className="font-medium text-zinc-700">Thumb</dt>
                            <dd className="line-clamp-2 text-right text-[11px] text-zinc-500">
                                {thumb ?? "Not available"}
                            </dd>
                        </div>
                    </dl>
                </div>
            </div>
        );
    };

    return (
        <div className="mx-auto flex max-w-5xl flex-col gap-8 px-6 py-10">
            <div className="flex items-center justify-between">
                <div className="flex flex-col gap-2">
                    <Link
                        href={projectLink}
                        className="text-xs font-medium uppercase tracking-wide text-zinc-500 hover:text-zinc-700"
                    >
                        ← Back to project
                    </Link>
                    <h1 className="text-2xl font-semibold text-zinc-900">
                        {assetQuery.isLoading
                            ? "Loading asset…"
                            : assetQuery.data?.path ?? "Asset"}
                    </h1>
                    {assetQuery.data ? (
                        <p className="text-sm text-zinc-500">
                            Media type:{" "}
                            <span className="font-medium text-zinc-700">
                                {assetQuery.data.media_type}
                            </span>
                        </p>
                    ) : null}
                </div>
            </div>

            <section className="grid gap-6 rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm">
                <div className="grid gap-4 md:grid-cols-2">
                    <div>
                        <label
                            className="text-sm font-medium text-zinc-700"
                            htmlFor="left-version"
                        >
                            Left version
                        </label>
                        <select
                            id="left-version"
                            value={effectiveLeftId ?? ""}
                            onChange={(event) =>
                                setSelectedLeftId(event.target.value)
                            }
                            className="mt-1 w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 shadow-sm focus:border-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-200"
                        >
                            {versions.map((version) => (
                                <option
                                    key={version.id}
                                    value={version.id}
                                >
                                    {version.tag}
                                </option>
                            ))}
                        </select>
                    </div>
                    <div>
                        <label
                            className="text-sm font-medium text-zinc-700"
                            htmlFor="right-version"
                        >
                            Right version
                        </label>
                        <select
                            id="right-version"
                            value={effectiveRightId ?? ""}
                            onChange={(event) =>
                                setSelectedRightId(event.target.value)
                            }
                            className="mt-1 w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 shadow-sm focus:border-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-200"
                        >
                            {versions.map((version) => (
                                <option
                                    key={version.id}
                                    value={version.id}
                                >
                                    {version.tag}
                                </option>
                            ))}
                        </select>
                    </div>
                </div>

                <div className="grid gap-6 md:grid-cols-2">
                    {renderPreview(leftVersion, "Left")}
                    {renderPreview(rightVersion, "Right")}
                </div>
            </section>

            <section className="rounded-2xl border border-zinc-200 bg-white shadow-sm">
                <header className="flex items-center justify-between border-b border-zinc-100 px-6 py-4">
                    <div>
                        <h2 className="text-lg font-medium text-zinc-900">
                            Versions
                        </h2>
                        <p className="text-xs text-zinc-500">
                            Full history for this asset. Select a row to compare
                            above.
                        </p>
                    </div>
                    {assetQuery.isFetching ? (
                        <span className="text-xs text-zinc-500">
                            Refreshing…
                        </span>
                    ) : null}
                </header>
                <div className="overflow-x-auto px-6 py-4">
                    {assetQuery.isLoading ? (
                        <p className="text-sm text-zinc-500">
                            Loading versions…
                        </p>
                    ) : null}

                    {versions.length === 0 && assetQuery.data ? (
                        <p className="text-sm text-zinc-500">
                            No versions yet.
                        </p>
                    ) : null}

                    {versions.length > 0 ? (
                        <table className="min-w-full divide-y divide-zinc-100 text-sm">
                            <thead className="bg-zinc-50">
                                <tr>
                                    <th className="px-3 py-2 text-left font-medium text-zinc-600">
                                        Tag
                                    </th>
                                    <th className="px-3 py-2 text-left font-medium text-zinc-600">
                                        Created
                                    </th>
                                    <th className="px-3 py-2 text-left font-medium text-zinc-600">
                                        Thumbnail
                                    </th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-zinc-100 bg-white">
                                {versions.map((version) => {
                                    const thumb = extractThumb(version);
                                    return (
                                        <tr
                                            key={version.id}
                                            className="cursor-pointer transition hover:bg-zinc-50"
                                            onClick={() => {
                                                setSelectedLeftId(version.id);
                                            }}
                                        >
                                            <td className="px-3 py-2 font-mono text-xs text-zinc-700">
                                                {version.tag}
                                            </td>
                                            <td className="px-3 py-2 text-xs text-zinc-500">
                                                {formatDate(version.created_at)}
                                            </td>
                                            <td className="px-3 py-2 text-xs text-zinc-500">
                                                {thumb ? (
                                                    <div className="relative h-10 w-16 overflow-hidden rounded-md border border-zinc-200 bg-zinc-100">
                                                        <Image
                                                            fill
                                                            sizes="64px"
                                                            src={thumb}
                                                            alt={`${version.tag} thumbnail`}
                                                            className="object-cover"
                                                        />
                                                    </div>
                                                ) : (
                                                    "—"
                                                )}
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    ) : null}
                </div>
            </section>
        </div>
    );
}
