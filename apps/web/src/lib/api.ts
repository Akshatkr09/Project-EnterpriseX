export type ApiErrorBody = {
  error?: { code?: string; message?: string; details?: unknown };
  message?: string;
};

export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;

  constructor(status: number, message: string, code = "REQUEST_FAILED", details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

// The Render URL is baked in so a stale/missing Vercel environment variable can
// never point the browser at a hostname that does not exist (that hostname is a
// plain-text 404 with no CORS headers, which shows up as "Unable to sign in").
const PRODUCTION_API_URL = "https://project-enterprisex-1.onrender.com/api/v1";
const UNUSABLE_HOSTS = ["enterprisex-api.onrender.com"];

function resolveBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_API_URL?.trim().replace(/\/+$/, "");
  if (configured && !UNUSABLE_HOSTS.some((host) => configured.includes(host))) {
    return configured;
  }
  if (process.env.NODE_ENV === "production") return PRODUCTION_API_URL;
  return "http://localhost:4000/api/v1";
}

const BASE_URL = resolveBaseUrl();

const TOKEN_KEY = "enterprisex.accessToken";
let accessToken: string | null = null;
let refreshPromise: Promise<boolean> | null = null;

export function getBaseUrl() {
  return BASE_URL;
}

export function getAccessToken() {
  if (accessToken) return accessToken;
  if (typeof window === "undefined") return null;
  accessToken = window.localStorage.getItem(TOKEN_KEY);
  return accessToken;
}

export function setAccessToken(token: string | null) {
  accessToken = token;
  if (typeof window === "undefined") return;
  if (token) window.localStorage.setItem(TOKEN_KEY, token);
  else window.localStorage.removeItem(TOKEN_KEY);
}

async function refreshAccessToken(): Promise<boolean> {
  if (!refreshPromise) {
    refreshPromise = (async () => {
      try {
        const response = await fetch(`${BASE_URL}/auth/refresh`, {
          method: "POST",
          credentials: "include",
          headers: { "content-type": "application/json" },
          body: "{}",
        });
        if (!response.ok) return false;
        const body = (await response.json()) as { accessToken?: string };
        if (!body.accessToken) return false;
        setAccessToken(body.accessToken);
        return true;
      } catch {
        return false;
      } finally {
        refreshPromise = null;
      }
    })();
  }
  return refreshPromise;
}

type RequestOptions = {
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  retry?: boolean;
};

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = "GET", body, headers = {}, signal, retry = true } = options;
  const token = getAccessToken();
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    signal,
    credentials: "include",
    headers: {
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });

  if (response.status === 401 && retry) {
    const refreshed = await refreshAccessToken();
    if (refreshed) return apiRequest<T>(path, { ...options, retry: false });
  }

  if (!response.ok) {
    let payload: ApiErrorBody = {};
    try {
      payload = (await response.json()) as ApiErrorBody;
    } catch {
      payload = {};
    }
    throw new ApiError(
      response.status,
      payload.error?.message ?? payload.message ?? response.statusText ?? "Request failed",
      payload.error?.code ?? "REQUEST_FAILED",
      payload.error?.details,
    );
  }

  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) return (await response.json()) as T;
  return (await response.text()) as T;
}

export async function apiDownload(path: string, filename: string) {
  const token = getAccessToken();
  const response = await fetch(`${BASE_URL}${path}`, {
    credentials: "include",
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
  if (!response.ok) throw new ApiError(response.status, "Download failed");
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export async function loginRequest(email: string, password: string) {
  const body = await apiRequest<{
    accessToken: string;
    user: import("./types").SessionUser;
  }>("/auth/login", { method: "POST", body: { email, password }, retry: false });
  setAccessToken(body.accessToken);
  return body.user;
}

export async function refreshSession() {
  const refreshed = await refreshAccessToken();
  if (!refreshed) return null;
  const me = await apiRequest<{ user: import("./types").SessionUser }>("/auth/me");
  return me.user;
}

export async function logoutRequest() {
  try {
    await apiRequest("/auth/logout", { method: "POST", body: {}, retry: false });
  } finally {
    setAccessToken(null);
  }
}
