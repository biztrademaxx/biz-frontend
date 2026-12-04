// lib/api.ts
import { getVisitorDashboardPath } from "./profile-path";

const NETWORK_ERROR_MESSAGE = "Network problem. Check your internet connection and try again.";
const REQUEST_ERROR_MESSAGE = "We couldn't complete your request. Please try again.";

function isNetworkFailureMessage(message: string): boolean {
  const normalized = message.trim().replace(/^TypeError:\s*/i, "");
  return (
    /network error|^failed to fetch$|fetch failed|load failed|networkerror|err_internet_disconnected|econnrefused|econnreset|etimedout|enotfound|eai_again|cors/i.test(normalized)
  );
}

export function getSafeApiErrorMessage(message: string, status: number): string {
  const trimmed = message.trim();
  if (!trimmed) return status >= 500 ? REQUEST_ERROR_MESSAGE : "Request failed. Please try again.";
  if (isNetworkFailureMessage(trimmed)) return NETWORK_ERROR_MESSAGE;
  if (status >= 500) return REQUEST_ERROR_MESSAGE;
  if (
    /https?:\/\/|CORS_ORIGIN|NEXT_PUBLIC_API_URL|EADDRINUSE|port 4000|failed to fetch|HTTP \d{3}|status(?: code)? \d{3}|expected JSON from|non-JSON response|invalid JSON|stack trace|Prisma|SQLSTATE|internal server error|(?:Type|Reference|Syntax)Error|cannot read properties| at [\w.]+\s+\(/i.test(trimmed)
  ) {
    return REQUEST_ERROR_MESSAGE;
  }
  return trimmed;
}

async function readApiResponseText(response: Response, path: string): Promise<string> {
  try {
    return await response.text();
  } catch (cause: unknown) {
    console.error("[apiFetch] Failed while reading API response", { path, cause });
    const error: any = new Error(NETWORK_ERROR_MESSAGE);
    error.kind = "network";
    error.path = path;
    error.status = response.status;
    error.cause = cause;
    throw error;
  }
}

const DEFAULT_BACKEND_API_ORIGIN = "http://localhost:4000";

function trimmedNextPublicApiUrl(): string {
  const v = process.env.NEXT_PUBLIC_API_URL;
  if (typeof v !== "string") return "";
  return v.trim().replace(/\/$/, "");
}

/**
 * Backend origin for Next Route Handlers that proxy to Express (no `window`).
 * Treats empty env and accidental `http://localhost:3000` as the Express default.
 */
export function getBackendApiBaseUrl(): string {
  const t = trimmedNextPublicApiUrl();
  if (!t) return DEFAULT_BACKEND_API_ORIGIN;
  if (/^https?:\/\/(localhost|127\.0\.0\.1):3000\/?$/i.test(t)) {
    return DEFAULT_BACKEND_API_ORIGIN;
  }
  return t;
}

/**
 * Origin for browser `apiFetch` / token refresh. Must not equal the current tab origin,
 * otherwise requests hit Next `/api/*` without reaching Express (typical 401 on protected routes).
 */
function getBrowserBackendApiOrigin(): string {
  if (typeof window === "undefined") {
    return getBackendApiBaseUrl();
  }
  const t = trimmedNextPublicApiUrl();
  if (!t) return DEFAULT_BACKEND_API_ORIGIN;
  const pageOrigin = window.location.origin.replace(/\/$/, "");
  if (t === pageOrigin) return DEFAULT_BACKEND_API_ORIGIN;
  if (/^https?:\/\/(localhost|127\.0\.0\.1):3000\/?$/i.test(t)) {
    return DEFAULT_BACKEND_API_ORIGIN;
  }
  return t;
}

const ACCESS_TOKEN_KEY = "accessToken";
const REFRESH_TOKEN_KEY = "refreshToken";

export type ApiRequestOptions = {
  method?: string;
  body?: any;
  headers?: HeadersInit;
  signal?: AbortSignal;
  /**
   * Whether to attach Authorization header and perform auto-refresh on 401.
   * Defaults to true.
   */
  auth?: boolean;
};

export function getAccessToken(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(ACCESS_TOKEN_KEY);
}

export function getRefreshToken(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(REFRESH_TOKEN_KEY);
}

export function setTokens(params: { accessToken: string; refreshToken?: string }) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(ACCESS_TOKEN_KEY, params.accessToken);
  if (params.refreshToken) {
    window.localStorage.setItem(REFRESH_TOKEN_KEY, params.refreshToken);
  }
}

export function clearTokens() {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(ACCESS_TOKEN_KEY);
  window.localStorage.removeItem(REFRESH_TOKEN_KEY);
}

const LOGOUT_SUCCESS_BANNER_KEY = "biz_logout_success_banner_v1";

/** Call right before `clearTokens()` when the user logs out and you send them to `/login`. */
export function markLogoutSuccessBanner() {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.setItem(LOGOUT_SUCCESS_BANNER_KEY, "1");
  } catch {
    /* quota / private mode */
  }
}

/** One-shot: login page reads this after logout to show the confirmation popup. */
export function consumeLogoutSuccessBanner(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const v = sessionStorage.getItem(LOGOUT_SUCCESS_BANNER_KEY);
    if (v !== "1") return false;
    sessionStorage.removeItem(LOGOUT_SUCCESS_BANNER_KEY);
    return true;
  } catch {
    return false;
  }
}

/** Decode JWT payload without verification (client-side only; for reading sub/role/permissions). */
function decodeJwtPayload(token: string): {
  sub?: string;
  exp?: number;
  role?: string;
  domain?: string;
  permissions?: string[];
  firstName?: string;
  lastName?: string;
  email?: string;
  displayName?: string;
} | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const payload = JSON.parse(atob(parts[1].replace(/-/g, "+").replace(/_/g, "/")));
    return payload;
  } catch {
    return null;
  }
}

/** Multipart body must be re-built per fetch attempt (retry after 401 can otherwise send an empty body). */
function cloneFormData(fd: FormData): FormData {
  const out = new FormData();
  for (const [key, value] of fd.entries()) {
    if (value instanceof File) {
      out.append(key, value, value.name);
    } else {
      out.append(key, value as string);
    }
  }
  return out;
}

/**
 * If access token expires within `bufferSec`, refresh first — avoids 401 on large uploads
 * (e.g. POST /api/upload/brochure) when the token expired between page load and click.
 */
export async function refreshAccessTokenIfExpiringSoon(bufferSec = 120): Promise<void> {
  const token = getAccessToken();
  if (!token) return;
  const payload = decodeJwtPayload(token);
  const exp = payload?.exp;
  if (typeof exp !== "number") return;
  const nowSec = Math.floor(Date.now() / 1000);
  if (exp - nowSec > bufferSec) return;
  await refreshAccessToken();
}

/** Current user id from stored access token (for use when backend expects userId in body). */
export function getCurrentUserId(): string | null {
  const token = getAccessToken();
  if (!token) return null;
  const payload = decodeJwtPayload(token);
  return payload?.sub ?? null;
}

/** Current user role from stored access token. */
export function getCurrentUserRole(): string | null {
  const token = getAccessToken();
  if (!token) return null;
  const payload = decodeJwtPayload(token);
  return payload?.role ?? null;
}

/** Display name from JWT (`displayName` from backend) or first/last/email fallback. */
export function getCurrentUserDisplayName(): string {
  const token = getAccessToken();
  if (!token) return "User";
  const payload = decodeJwtPayload(token);
  const fromJwt = payload?.displayName?.trim();
  if (fromJwt) return fromJwt;
  if (payload?.firstName || payload?.lastName) {
    return [payload.firstName, payload.lastName].filter(Boolean).join(" ").replace(/\s+/g, " ").trim() || "User";
  }
  return payload?.email ?? "User";
}

/** Current user email from stored access token. */
export function getCurrentUserEmail(): string | null {
  const token = getAccessToken();
  if (!token) return null;
  const payload = decodeJwtPayload(token);
  return payload?.email ?? null;
}

/** Visitor dashboard URL using name slug from JWT when available (falls back to UUID). */
export function getCurrentVisitorDashboardPath(): string | null {
  const userId = getCurrentUserId();
  if (!userId) return null;
  const payload = decodeJwtPayload(getAccessToken() ?? "");
  return getVisitorDashboardPath(userId, {
    firstName: typeof payload?.firstName === "string" ? payload.firstName : undefined,
    lastName: typeof payload?.lastName === "string" ? payload.lastName : undefined,
  });
}

/** Current user permissions from stored access token (backend sets for ADMIN domain). */
export function getCurrentUserPermissions(): string[] {
  const token = getAccessToken();
  if (!token) return [];
  const payload = decodeJwtPayload(token);
  const p = payload?.permissions;
  return Array.isArray(p) ? p : [];
}

/** Whether the client has an access token (user considered logged in for API auth). */
export function isAuthenticated(): boolean {
  return !!getAccessToken();
}

/** True when a non-expired access token is stored (guest prompts should stay hidden). */
export function hasActiveAccessToken(): boolean {
  const token = getAccessToken();
  if (!token) return false;
  const payload = decodeJwtPayload(token);
  if (!payload) return false;
  if (typeof payload.exp === "number" && payload.exp * 1000 <= Date.now()) return false;
  return true;
}

async function refreshAccessToken(): Promise<string | null> {
  if (typeof window === "undefined") return null;

  const refreshToken = getRefreshToken();
  if (!refreshToken) return null;

  try {
    const response = await fetch(`${getBrowserBackendApiOrigin()}/api/auth/refresh`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ refreshToken }),
    });

    if (!response.ok && (response.status >= 500 || response.status === 408 || response.status === 429)) {
      const error: any = new Error(getSafeApiErrorMessage("", response.status));
      error.kind = "http";
      error.status = response.status;
      error.path = "/api/auth/refresh";
      throw error;
    }

    if (!response.ok) {
      clearTokens();
      return null;
    }

    const raw = await response.text();
    let data: { accessToken?: string; refreshToken?: string };
    try {
      data = raw.trim() ? JSON.parse(raw) : {};
    } catch {
      clearTokens();
      return null;
    }
    const newAccessToken: string | undefined = data.accessToken;
    const newRefreshToken: string | undefined = data.refreshToken;

    if (!newAccessToken) {
      clearTokens();
      return null;
    }

    setTokens({
      accessToken: newAccessToken,
      refreshToken: newRefreshToken ?? refreshToken,
    });

    return newAccessToken;
  } catch (cause: unknown) {
    if (cause && typeof cause === "object" && "kind" in cause && cause.kind === "http") {
      throw cause;
    }
    console.error("Failed to refresh access token", cause);
    const error: any = new Error(NETWORK_ERROR_MESSAGE);
    error.kind = "network";
    error.path = "/api/auth/refresh";
    error.cause = cause;
    throw error;
  }
}

/**
 * Parse a browser `fetch` Response as JSON without throwing when the body is HTML (e.g. 404 page) or empty.
 * Use for relative `/api/*` calls that may not exist or may return an HTML error document.
 */
export async function safeResponseJson<T = unknown>(response: Response): Promise<T | null> {
  let raw: string;
  try {
    raw = await response.text();
  } catch {
    return null;
  }
  const trimmed = raw.trim()
  if (!trimmed) return null
  const contentType = response.headers.get("content-type") || ""
  const looksJson =
    /json/i.test(contentType) || trimmed.startsWith("{") || trimmed.startsWith("[")
  if (!looksJson) return null
  try {
    return JSON.parse(trimmed) as T
  } catch {
    return null
  }
}

/**
 * HTTP client for the **backend** (`NEXT_PUBLIC_API_URL`). Paths are backend routes (e.g. `/api/events/...`),
 * not relative to the Next.js site.
 */
export async function apiFetch<T = any>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const url = `${getBrowserBackendApiOrigin()}${path}`;
  const { method = "GET", body, headers, auth = true, signal } = options;

  if (auth && typeof window !== "undefined") {
    await refreshAccessTokenIfExpiringSoon();
  }

  const makeHeaders = (authorization: string | null): Record<string, string> => {
    const h: Record<string, string> = {
      ...(body && !(body instanceof FormData) ? { "Content-Type": "application/json" } : {}),
    };
    if (headers) {
      if (headers instanceof Headers) {
        headers.forEach((value, key) => {
          h[key] = value;
        });
      } else if (Array.isArray(headers)) {
        for (const [k, v] of headers) h[k] = v;
      } else {
        Object.assign(h, headers as Record<string, string>);
      }
    }
    if (authorization) h.Authorization = authorization;
    return h;
  };

  const jsonBody =
    body && !(body instanceof FormData) ? JSON.stringify(body) : undefined;

  const buildBody = (): BodyInit | undefined => {
    if (body instanceof FormData) return cloneFormData(body);
    return jsonBody;
  };

  const token = auth && typeof window !== "undefined" ? getAccessToken() : null;
  const firstAuth = token ? `Bearer ${token}` : null;

  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers: makeHeaders(firstAuth),
      body: buildBody(),
      signal,
    });
  } catch (cause: unknown) {
    if (signal?.aborted) throw cause;
    console.error("[apiFetch] API connection failed", { path, cause });
    const error: any = new Error(NETWORK_ERROR_MESSAGE);
    error.kind = "network";
    error.path = path;
    error.url = url;
    error.cause = cause;
    throw error;
  }

  // Single refresh + retry on 401: new token + fresh body (FormData clone) for multipart uploads
  if (auth && response.status === 401 && typeof window !== "undefined") {
    const newToken = await refreshAccessToken();
    if (newToken) {
      try {
        response = await fetch(url, {
          method,
          headers: makeHeaders(`Bearer ${newToken}`),
          body: buildBody(),
          signal,
        });
      } catch (cause: unknown) {
        if (signal?.aborted) throw cause;
        console.error("[apiFetch] API retry after token refresh failed", { path, cause });
        const error: any = new Error(NETWORK_ERROR_MESSAGE);
        error.kind = "network";
        error.path = path;
        error.url = url;
        error.cause = cause;
        throw error;
      }
    }
  }

  if (!response.ok) {
    const raw = await readApiResponseText(response, path);
    let errorBody: any = null;
    try {
      errorBody = raw.trim() ? JSON.parse(raw) : null;
    } catch {
      // Ignore non-JSON error pages so HTML and server internals never reach the UI.
    }

    const primaryCandidate = errorBody?.message || errorBody?.error;
    const primary = typeof primaryCandidate === "string" ? primaryCandidate : "";
    const message = getSafeApiErrorMessage(primary, response.status);
    const error: any = new Error(message);
    error.kind = isNetworkFailureMessage(primary) ? "network" : "http";
    error.status = response.status;
    error.path = path;
    error.body = { message, error: message };
    throw error;
  }

  if (response.status === 204) {
    return null as T;
  }

  const raw = await readApiResponseText(response, path);
  const trimmed = raw.trim();
  if (!trimmed) {
    return null as T;
  }
  const contentType = response.headers.get("content-type") || "";
  const looksJson =
    /json/i.test(contentType) ||
    trimmed.startsWith("{") ||
    trimmed.startsWith("[");
  if (!looksJson) {
    console.error("[apiFetch] API returned a non-JSON response", {
      path,
      contentType: contentType || "unknown content-type",
      preview: trimmed.slice(0, 100).replace(/\s+/g, " "),
    });
    const err: any = new Error(REQUEST_ERROR_MESSAGE);
    err.kind = "invalid_response";
    err.status = response.status;
    err.path = path;
    throw err;
  }
  try {
    return JSON.parse(trimmed) as T;
  } catch (cause: unknown) {
    const err: any = new Error(REQUEST_ERROR_MESSAGE);
    err.kind = "invalid_response";
    err.status = response.status;
    err.path = path;
    err.cause = cause;
    console.error("[apiFetch] API returned invalid JSON", { path, cause });
    throw err;
  }
}

export async function loginWithEmailPassword(email: string, password: string) {
  const result = await apiFetch<{
    user: any;
    accessToken: string;
    refreshToken: string;
  }>("/api/auth/login", {
    method: "POST",
    body: { email, password },
    auth: false,
  });

  setTokens({
    accessToken: result.accessToken,
    refreshToken: result.refreshToken,
  });

  return result;
}
