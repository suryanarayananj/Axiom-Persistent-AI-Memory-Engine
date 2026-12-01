export const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:3001";

const USER_KEY = "axiom_user_id";

export type MemoryCategory = "preference" | "fact" | "project" | "goal" | "other";
export type JobStatus = "queued" | "processing" | "completed" | "failed";
export type MemoryAction = "ADD" | "UPDATE" | "NOOP" | "DELETE";

export type Health = {
  status: "ok" | "degraded";
  postgres: string;
  redis: string;
  embeddings: "ready" | "loading";
};

export type Memory = {
  id: string;
  userId: string;
  content: string;
  category: MemoryCategory;
  metadata: Record<string, unknown>;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
};

export type SearchHit = {
  id: string;
  content: string;
  category: MemoryCategory;
  rrfScore: number;
  updatedAt: string;
};

export type ChatResponse = {
  reply: string;
  memoriesUsed: SearchHit[];
  jobId: string;
};

export type PipelineItem =
  | {
      kind: "job";
      id: string;
      jobId: string;
      status: JobStatus;
      extractedCount?: number;
      at: string;
    }
  | {
      kind: "memory";
      id: string;
      action: MemoryAction;
      memoryId: string | null;
      previousContent: string | null;
      newContent: string | null;
      reason: string | null;
      at: string;
    };

type ErrorBody = { message?: string };

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_URL}${path}`, init);
  const body = (await response.json()) as T & ErrorBody;
  if (!response.ok) {
    throw new Error(body.message ?? `Request failed (${response.status})`);
  }
  return body;
}

export function getUserId(): string {
  const existing = localStorage.getItem(USER_KEY);
  if (existing) {
    return existing;
  }
  const created = crypto.randomUUID();
  localStorage.setItem(USER_KEY, created);
  return created;
}

export function resetUserId(): string {
  const created = crypto.randomUUID();
  localStorage.setItem(USER_KEY, created);
  return created;
}

export function fetchHealth(): Promise<Health> {
  return request<Health>("/api/health");
}

export function sendChat(userId: string, message: string): Promise<ChatResponse> {
  return request<ChatResponse>("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ userId, message }),
  });
}

export function listMemories(userId: string, category?: MemoryCategory): Promise<{ memories: Memory[] }> {
  const params = new URLSearchParams({ userId });
  if (category) {
    params.set("category", category);
  }
  return request<{ memories: Memory[] }>(`/api/memories?${params.toString()}`);
}

export function searchMemories(userId: string, query: string): Promise<{ memories: SearchHit[] }> {
  const params = new URLSearchParams({ userId, q: query });
  return request<{ memories: SearchHit[] }>(`/api/memories?${params.toString()}`);
}

export function deleteMemory(userId: string, memoryId: string): Promise<{ deleted: boolean }> {
  return request<{ deleted: boolean }>(`/api/memories/${memoryId}?userId=${encodeURIComponent(userId)}`, {
    method: "DELETE",
  });
}

type PipelineHandler = (item: PipelineItem) => void;

const handlers = new Set<PipelineHandler>();
const jobWaiters = new Map<string, Array<(status: JobStatus) => void>>();
let source: EventSource | null = null;
let streamUserId: string | null = null;
let streamGeneration = 0;

function emit(item: PipelineItem): void {
  for (const handler of handlers) {
    handler(item);
  }
}

export function subscribePipeline(handler: PipelineHandler): () => void {
  handlers.add(handler);
  return () => {
    handlers.delete(handler);
  };
}

export function connectStream(userId: string): void {
  if (source && streamUserId === userId) {
    return;
  }
  const generation = ++streamGeneration;
  source?.close();
  streamUserId = userId;
  source = new EventSource(`${API_URL}/api/stream?userId=${encodeURIComponent(userId)}`);
  source.onerror = () => {
    if (generation !== streamGeneration) {
      return;
    }
    window.setTimeout(() => {
      if (generation !== streamGeneration) {
        return;
      }
      source?.close();
      source = null;
      streamUserId = null;
      connectStream(userId);
    }, 1500);
  };
  source.addEventListener("job_status", (event) => {
    const data = JSON.parse((event as MessageEvent<string>).data) as {
      jobId: string;
      status: JobStatus;
      extractedCount?: number;
    };
    emit({
      kind: "job",
      id: crypto.randomUUID(),
      jobId: data.jobId,
      status: data.status,
      extractedCount: data.extractedCount,
      at: new Date().toISOString(),
    });
    if (data.status === "completed" || data.status === "failed") {
      const waiters = jobWaiters.get(data.jobId) ?? [];
      jobWaiters.delete(data.jobId);
      for (const resolve of waiters) {
        resolve(data.status);
      }
    }
  });
  source.addEventListener("memory_event", (event) => {
    const data = JSON.parse((event as MessageEvent<string>).data) as {
      action: MemoryAction;
      memoryId: string | null;
      previousContent: string | null;
      newContent: string | null;
      reason: string | null;
    };
    emit({
      kind: "memory",
      id: crypto.randomUUID(),
      action: data.action,
      memoryId: data.memoryId,
      previousContent: data.previousContent,
      newContent: data.newContent,
      reason: data.reason,
      at: new Date().toISOString(),
    });
  });
}

export function waitForJob(jobId: string, timeoutMs = 90_000): Promise<JobStatus> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      const waiters = jobWaiters.get(jobId) ?? [];
      jobWaiters.set(
        jobId,
        waiters.filter((waiter) => waiter !== finish),
      );
      reject(new Error("Memory job did not finish in time"));
    }, timeoutMs);
    const finish = (status: JobStatus): void => {
      window.clearTimeout(timer);
      resolve(status);
    };
    const waiters = jobWaiters.get(jobId) ?? [];
    waiters.push(finish);
    jobWaiters.set(jobId, waiters);
  });
}
