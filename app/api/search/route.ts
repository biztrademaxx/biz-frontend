import { proxyJson } from "@/lib/backend-proxy";

export async function GET(req: Request) {
  return proxyJson(req, "/api/search", { signal: req.signal }, { revalidateSeconds: 30 });
}
