"use client";

import { ReactNode, TextareaHTMLAttributes, useId } from "react";

interface JsonEditorProps {
    label: string;
    value: string;
    onChange: (value: string) => void;
    description?: string;
    error?: string | null;
    minRows?: number;
    actions?: ReactNode;
    readOnly?: boolean;
    inputProps?: TextareaHTMLAttributes<HTMLTextAreaElement>;
}

export function JsonEditor({
    label,
    value,
    onChange,
    description,
    error,
    minRows = 10,
    actions,
    readOnly = false,
    inputProps,
}: JsonEditorProps) {
    const id = useId();
    return (
        <div className="space-y-2">
            <div className="flex items-center justify-between gap-3">
                <label
                    htmlFor={id}
                    className="text-sm font-medium text-zinc-800"
                >
                    {label}
                </label>
                {actions ? (
                    <div className="flex items-center gap-2">{actions}</div>
                ) : null}
            </div>
            {description ? (
                <p className="text-xs text-zinc-500">{description}</p>
            ) : null}
            <textarea
                id={id}
                value={value}
                readOnly={readOnly}
                onChange={(event) => onChange(event.target.value)}
                rows={minRows}
                className="w-full rounded-lg border border-zinc-300 px-3 py-2 font-mono text-xs text-zinc-900 shadow-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-200 disabled:bg-zinc-100"
                spellCheck={false}
                {...inputProps}
            />
            {error ? <p className="text-xs text-red-600">{error}</p> : null}
        </div>
    );
}
