"use client";

import { clsx } from "clsx";
import Link from "next/link";

const NAV_ITEMS = [
    {
        key: "assets",
        label: "Assets",
        buildHref: (id: string) => `/projects/${id}`,
    },
    {
        key: "pipelines",
        label: "Pipelines",
        buildHref: (id: string) => `/projects/${id}/pipelines`,
    },
    {
        key: "feed",
        label: "Feed",
        buildHref: (id: string) => `/projects/${id}/feed`,
    },
    {
        key: "search",
        label: "Search",
        buildHref: (id: string) => `/projects/${id}/search`,
    },
    {
        key: "settings",
        label: "Settings",
        buildHref: (id: string) => `/projects/${id}/settings`,
    },
] as const;

export type ProjectNavKey = (typeof NAV_ITEMS)[number]["key"];

type ProjectNavProps = {
    projectId: string;
    active: ProjectNavKey;
};

export function ProjectNav({ projectId, active }: ProjectNavProps) {
    return (
        <nav className="border-b border-zinc-200">
            <ul className="-mb-px flex flex-wrap gap-2">
                {NAV_ITEMS.map((item) => {
                    const isActive = item.key === active;
                    return (
                        <li key={item.key}>
                            <Link
                                href={item.buildHref(projectId)}
                                className={clsx(
                                    "inline-flex items-center gap-2 rounded-t-xl px-4 py-2 text-sm font-medium transition",
                                    isActive
                                        ? "border border-b-white border-zinc-300 bg-white text-zinc-900"
                                        : "border border-transparent text-zinc-500 hover:text-zinc-800"
                                )}
                                aria-current={isActive ? "page" : undefined}
                            >
                                {item.label}
                            </Link>
                        </li>
                    );
                })}
            </ul>
        </nav>
    );
}
