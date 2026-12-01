import type { PipelineItem } from "../lib/api";

const actionClass: Record<string, string> = {
  ADD: "text-emerald-300",
  UPDATE: "text-amber-300",
  NOOP: "text-zinc-400",
  DELETE: "text-rose-300",
};

const jobClass: Record<string, string> = {
  queued: "text-sky-300",
  processing: "text-amber-200",
  completed: "text-emerald-300",
  failed: "text-rose-300",
};

function formatTime(value: string): string {
  return new Date(value).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

type PipelineFeedProps = {
  events: PipelineItem[];
};

export function PipelineFeed({ events }: PipelineFeedProps) {
  return (
    <section className="flex h-72 flex-col rounded-xl border border-zinc-800 bg-zinc-900/70">
      <div className="border-b border-zinc-800 px-4 py-3">
        <h2 className="text-sm font-semibold text-zinc-100">Live Pipeline</h2>
        <p className="text-xs text-zinc-500">queued → processing → completed, plus each memory change.</p>
      </div>
      <div className="flex-1 space-y-2 overflow-y-auto px-4 py-3 font-mono text-xs">
        {events.length === 0 ? <p className="font-sans text-sm text-zinc-500">Waiting for the first job.</p> : null}
        {events.map((event) =>
          event.kind === "job" ? (
            <p key={event.id} className={jobClass[event.status] ?? "text-zinc-300"}>
              {formatTime(event.at)} job {event.status}
              {event.status === "completed" && typeof event.extractedCount === "number" ? ` · ${event.extractedCount} facts` : ""}
            </p>
          ) : (
            <div key={event.id} className={actionClass[event.action] ?? "text-zinc-300"}>
              <p>
                {formatTime(event.at)} {event.action}
                {event.reason ? ` · ${event.reason}` : ""}
              </p>
              {event.action === "UPDATE" ? (
                <p className="mt-1 text-zinc-400">
                  <span className="line-through">{event.previousContent}</span>
                  <span className="mx-2 text-zinc-600">→</span>
                  <span className="text-amber-100">{event.newContent}</span>
                </p>
              ) : (
                <p className="mt-1 text-zinc-400">{event.newContent ?? event.previousContent}</p>
              )}
            </div>
          ),
        )}
      </div>
    </section>
  );
}
