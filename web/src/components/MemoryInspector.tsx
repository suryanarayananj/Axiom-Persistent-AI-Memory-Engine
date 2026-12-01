import { useEffect, useState } from "react";
import { Search, Trash2 } from "lucide-react";
import { deleteMemory, listMemories, searchMemories, type Memory, type MemoryCategory, type SearchHit } from "../lib/api";

const categories: Array<MemoryCategory | "all"> = ["all", "preference", "fact", "project", "goal"];

type MemoryInspectorProps = {
  userId: string;
  refreshKey: number;
};

function formatTime(value: string): string {
  return new Date(value).toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function MemoryInspector({ userId, refreshKey }: MemoryInspectorProps) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<MemoryCategory | "all">("all");
  const [memories, setMemories] = useState<Memory[]>([]);
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const handle = window.setTimeout(() => {
      const trimmed = query.trim();
      setSearching(trimmed.length > 0);
      const load = async (): Promise<void> => {
        try {
          if (trimmed) {
            const result = await searchMemories(userId, trimmed);
            const filtered = category === "all" ? result.memories : result.memories.filter((memory) => memory.category === category);
            setHits(filtered);
          } else {
            const result = await listMemories(userId, category === "all" ? undefined : category);
            setMemories(result.memories);
          }
          setError("");
        } catch (loadError) {
          setError(loadError instanceof Error ? loadError.message : "Could not load memories");
        }
      };
      void load();
    }, 300);
    return () => window.clearTimeout(handle);
  }, [userId, query, category, refreshKey]);

  async function onDelete(memoryId: string): Promise<void> {
    try {
      await deleteMemory(userId, memoryId);
      setMemories((current) => current.filter((memory) => memory.id !== memoryId));
      setHits((current) => current.filter((memory) => memory.id !== memoryId));
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : "Delete failed");
    }
  }

  const cards = searching ? hits : memories;

  return (
    <section className="flex min-h-80 flex-col rounded-xl border border-zinc-800 bg-zinc-900/70 lg:min-h-0 lg:overflow-hidden">
      <div className="border-b border-zinc-800 px-4 py-3">
        <h2 className="text-sm font-semibold text-zinc-100">Memory Inspector</h2>
        <div className="mt-3 flex items-center gap-2 rounded-md border border-zinc-700 bg-zinc-950 px-2">
          <Search className="h-4 w-4 text-zinc-500" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search memories"
            aria-label="Search memories"
            className="w-full bg-transparent py-2 text-sm outline-none placeholder:text-zinc-600"
          />
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {categories.map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => setCategory(item)}
              className={
                category === item
                  ? "rounded-full bg-zinc-100 px-2.5 py-1 text-xs text-zinc-950"
                  : "rounded-full border border-zinc-700 px-2.5 py-1 text-xs text-zinc-400"
              }
            >
              {item}
            </button>
          ))}
        </div>
      </div>
      <div className="flex-1 space-y-2 overflow-y-auto px-4 py-3">
        {error ? <p className="text-xs text-rose-300">{error}</p> : null}
        {cards.length === 0 ? <p className="text-sm text-zinc-500">No active memories for this session.</p> : null}
        {cards.map((memory) => (
          <article key={memory.id} className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2">
            <div className="flex items-start justify-between gap-3">
              <p className="text-sm text-zinc-100">{memory.content}</p>
              <button
                type="button"
                aria-label={`Delete memory ${memory.content}`}
                onClick={() => void onDelete(memory.id)}
                className="text-zinc-500 hover:text-rose-300"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-zinc-500">
              <span className="rounded bg-zinc-800 px-1.5 py-0.5 uppercase tracking-wide">{memory.category}</span>
              {"rrfScore" in memory ? (
                <span className="rounded bg-emerald-400/15 px-1.5 py-0.5 text-emerald-200">RRF {memory.rrfScore.toFixed(3)}</span>
              ) : null}
              <span>{formatTime(memory.updatedAt)}</span>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
