import axios from "axios";

const baseURL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";

export const api = axios.create({
    baseURL,
    headers: {
        "Content-Type": "application/json",
    },
});

export type ApiError = {
    detail?: string | string[];
};
