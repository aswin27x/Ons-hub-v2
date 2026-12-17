export async function timedApiFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const started = performance.now();
  const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  const method = init?.method || (typeof input !== "string" && !(input instanceof URL) ? input.method : "GET");
  try {
    const response = await fetch(input, init);
    const durationMs = Math.round(performance.now() - started);
    console.info("[client-api-performance]", JSON.stringify({
      url,
      method,
      durationMs,
      status: response.status,
      serverTiming: response.headers.get("server-timing"),
    }));
    return response;
  } catch (error) {
    console.warn("[client-api-performance]", JSON.stringify({
      url,
      method,
      durationMs: Math.round(performance.now() - started),
      error: error instanceof Error ? error.message : "Network request failed",
    }));
    throw error;
  }
}
