import { setTimeout as sleep } from "node:timers/promises";
export async function retryRateLimit<T>(request: () => Promise<T>) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await request();
    } catch (error) {
      const e = error as {
        status?: number;
        statusCode?: number;
        response?: { headers?: Record<string, string> };
        responseHeaders?: Record<string, string>;
      };
      const headers = e.response?.headers ?? e.responseHeaders ?? {};
      const status = e.status ?? e.statusCode;
      if (
        attempt >= 3 ||
        !(
          status === 429 ||
          (status === 403 &&
            (headers["x-ratelimit-remaining"] === "0" ||
              headers["retry-after"]))
        )
      )
        throw error;
      const raw = headers["retry-after"];
      const wait = raw
        ? Number.isFinite(Number(raw))
          ? Number(raw) * 1000
          : Date.parse(raw) - Date.now()
        : Number(headers["x-ratelimit-reset"] ?? 0) * 1000 - Date.now();
      await sleep(
        Math.max(Number.isFinite(wait) ? wait : 0, 1000 * 2 ** attempt),
      );
    }
  }
}
