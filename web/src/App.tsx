import { useEffect, useState } from "react";
import { Database, RotateCcw } from "lucide-react";
import { ColdStartBanner } from "./components/ColdStartBanner";
import { DemoChat } from "./components/DemoChat";
import { McpConfigModal } from "./components/McpConfigModal";
import { MemoryInspector } from "./components/MemoryInspector";
import { PipelineFeed } from "./components/PipelineFeed";
import {
  API_URL,
  connectStream,
  fetchHealth,
  getUserId,
  resetUserId,
  subscribePipeline,
  type Health,
  type PipelineItem,
} from "./lib/api";

function healthyNow(health: Health | null, failed: boolean): boolean {
  return !failed && health?.status === "ok" && health.embeddings === "ready";
}

export default function App() {
  const [userId, setUserId] = useState(getUserId);
  const [health, setHealth] = useState<Health | null>(null);
  const [healthFailed, setHealthFailed] = useState(false);
  const [events, setEvents] = useState<PipelineItem[]>([]);
  const [refreshKey, setRefreshKey] = useState(0);
  const [mcpOpen, setMcpOpen] = useState(false);
  const healthy = healthyNow(health, healthFailed);

  useEffect(() => {
    let cancelled = false;
    const poll = async (): Promise<void> => {
      try {
        const next = await fetchHealth();
        if (!cancelled) {
          setHealth(next);
          setHealthFailed(false);
        }
      } catch {
        if (!cancelled) {
          setHealthFailed(true);
        }
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 3000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    setEvents([]);
    connectStream(userId);
    return subscribePipeline((item) => {
      setEvents((current) => [item, ...current].slice(0, 80));
      if (item.kind === "memory" || (item.kind === "job" && (item.status === "completed" || item.status === "failed"))) {
        setRefreshKey((value) => value + 1);
      }
    });
  }, [userId]);

  const dotClass = healthy ? "bg-emerald-400" : healthFailed || health?.status === "degraded" ? "bg-rose-400" : "bg-amber-300";

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      {healthy ? null : <ColdStartBanner />}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 px-4 py-3">
        <div className="flex items-center gap-3">
          <Database className="h-5 w-5 text-emerald-300" />
          <div>
            <p className="text-sm font-semibold tracking-wide">Axiom</p>
            <p className="font-mono text-[11px] text-zinc-500">{userId}</p>
          </div>
          <span className={`h-2.5 w-2.5 rounded-full ${dotClass}`} aria-label={healthy ? "healthy" : "unhealthy"} />
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setUserId(resetUserId())}
            className="inline-flex items-center gap-2 rounded-md border border-zinc-700 px-3 py-2 text-sm text-zinc-200"
          >
            <RotateCcw className="h-4 w-4" />
            Reset Session
          </button>
          <button
            type="button"
            onClick={() => setMcpOpen(true)}
            className="rounded-md bg-zinc-100 px-3 py-2 text-sm font-medium text-zinc-950"
          >
            Connect via MCP
          </button>
        </div>
      </header>
      <main className="grid gap-4 p-4 lg:h-[calc(100vh-73px)] lg:grid-cols-2 lg:overflow-hidden">
        <DemoChat key={userId} userId={userId} healthy={healthy} />
        <div className="grid min-h-0 gap-4 lg:grid-rows-[minmax(0,1fr)_18rem]">
          <MemoryInspector key={userId} userId={userId} refreshKey={refreshKey} />
          <PipelineFeed events={events} />
        </div>
      </main>
      {mcpOpen ? <McpConfigModal userId={userId} apiUrl={API_URL} onClose={() => setMcpOpen(false)} /> : null}
    </div>
  );
}
