export type PublicApiErrorKind = "network" | "not_found" | "generic";

export function classifyPublicApiError(err: unknown): PublicApiErrorKind {
  if (err && typeof err === "object") {
    const e = err as { status?: number; kind?: string; message?: string; cause?: unknown };
    if (e.status === 404) return "not_found";
    const message = String(e.message ?? "");
    if (e.kind === "network" || /network problem|network error|^failed to fetch$|fetch failed|load failed/i.test(message)) {
      return "network";
    }
    if (e.cause instanceof TypeError) return "network";
  }
  if (err instanceof TypeError && /fetch/i.test(err.message)) return "network";
  return "generic";
}

export function publicApiErrorCopy(kind: PublicApiErrorKind): {
  title: string;
  description: string;
} {
  switch (kind) {
    case "network":
      return {
        title: "Connection problem",
        description: "We could not connect right now. Check your internet connection and try again.",
      };
    case "not_found":
      return {
        title: "Organizer not found",
        description: "This profile does not exist or is not available on the public directory yet.",
      };
    default:
      return {
        title: "Something went wrong",
        description: "We could not load this page. Please try again in a moment.",
      };
  }
}
