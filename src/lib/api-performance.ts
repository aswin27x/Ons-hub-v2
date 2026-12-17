type ApiStage = { name: string; ms: number };

export function createApiPerformance(endpoint: string) {
  const started = Date.now();
  let previous = started;
  const stages: ApiStage[] = [];
  const mark = (name: string) => {
    const now = Date.now();
    stages.push({ name, ms: now - previous });
    previous = now;
  };
  const finish = (response: Response, error?: unknown) => {
    const totalMs = Date.now() - started;
    const status = response.status;
    const detail = { endpoint, totalMs, status, stages, ...(error ? { error: error instanceof Error ? error.message : "unknown" } : {}) };
    console.info("[api-performance]", JSON.stringify(detail));
    response.headers.set("Server-Timing", [...stages.map((stage) => `${stage.name};dur=${stage.ms}`), `total;dur=${totalMs}`].join(", "));
    return response;
  };
  return { mark, finish };
}
