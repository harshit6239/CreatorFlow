"use client";

import { create } from "zustand";

export type ProjectFormState = {
    name: string;
    rootPath: string;
    setName: (value: string) => void;
    setRootPath: (value: string) => void;
    reset: () => void;
};

const initialState = {
    name: "",
    rootPath: "",
};

export const useProjectFormStore = create<ProjectFormState>()((set) => ({
    ...initialState,
    setName: (value: string) =>
        set((state) => ({
            ...state,
            name: value,
        })),
    setRootPath: (value: string) =>
        set((state) => ({
            ...state,
            rootPath: value,
        })),
    reset: () =>
        set((state) => ({
            ...state,
            ...initialState,
        })),
}));
