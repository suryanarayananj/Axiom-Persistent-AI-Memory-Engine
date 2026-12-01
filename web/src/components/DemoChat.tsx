import { useState } from "react";
import { Play, Send } from "lucide-react";
import { sendChat, waitForJob, type SearchHit } from "../lib/api";

type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
  memoriesUsed?: SearchHit[];
};

const demoSteps = [
  "I am building Axiom using Fastify and I love dark mode.",
  "Actually I switched to light mode now.",
  "What color mode do I prefer now?",
];

type DemoChatProps = {
  userId: string;
  healthy: boolean;
};

export function DemoChat({ userId, healthy }: DemoChatProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");

  async function speak(message: string, waitForMemory: boolean): Promise<void> {
    setMessages((current) => [...current, { id: crypto.randomUUID(), role: "user", text: message }]);
    const response = await sendChat(userId, message);
    setMessages((current) => [
      ...current,
      { id: crypto.randomUUID(), role: "assistant", text: response.reply, memoriesUsed: response.memoriesUsed },
    ]);
    if (waitForMemory) {
      const jobStatus = await waitForJob(response.jobId);
      if (jobStatus === "failed") {
        throw new Error("Memory extraction failed");
      }
    }
  }

  async function onSend(): Promise<void> {
    const message = draft.trim();
    if (!message || busy || !healthy) {
      return;
    }
    setDraft("");
    setBusy(true);
    setError("");
    setStatus("");
    try {
      await speak(message, false);
    } catch (sendError) {
      setError(sendError instanceof Error ? sendError.message : "Chat failed");
    } finally {
      setBusy(false);
    }
  }

  async function runDemo(): Promise<void> {
    if (busy || !healthy) {
      return;
    }
    setBusy(true);
    setError("");
    try {
      for (let index = 0; index < demoSteps.length; index += 1) {
        const message = demoSteps[index];
        if (!message) {
          continue;
        }
        const step = index + 1;
        setStatus(
          step < 3 ? `Step ${step} of 3 — saving the memory before the next turn` : "Step 3 of 3 — recalling the updated preference",
        );
        await speak(message, step < 3);
      }
      setStatus("Demo finished");
    } catch (demoError) {
      setError(demoError instanceof Error ? demoError.message : "Demo failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="flex min-h-[70vh] flex-col rounded-xl border border-zinc-800 bg-zinc-900/70 lg:min-h-0 lg:overflow-hidden">
      <div className="flex items-center justify-between gap-3 border-b border-zinc-800 px-4 py-3">
        <div>
          <h2 className="text-sm font-semibold text-zinc-100">Demo Chat</h2>
          <p className="text-xs text-zinc-500">Memory is retrieved before the reply, then saved in the background.</p>
        </div>
        <button
          type="button"
          onClick={() => void runDemo()}
          disabled={!healthy || busy}
          className="inline-flex items-center gap-2 rounded-md bg-emerald-400 px-3 py-2 text-sm font-medium text-zinc-950 disabled:cursor-not-allowed disabled:bg-zinc-700 disabled:text-zinc-400"
        >
          <Play className="h-4 w-4" />
          Run 3-Step Demo
        </button>
      </div>
      <div className="flex-1 space-y-3 overflow-y-auto px-4 py-4">
        {messages.length === 0 ? (
          <p className="text-sm text-zinc-500">Ask something, or run the demo to watch ADD, UPDATE, and recall.</p>
        ) : null}
        {messages.map((message) => (
          <article key={message.id} className={message.role === "user" ? "ml-8" : "mr-8"}>
            <p className="mb-1 text-[11px] uppercase tracking-wide text-zinc-500">{message.role}</p>
            <div
              className={
                message.role === "user"
                  ? "rounded-lg bg-zinc-800 px-3 py-2 text-sm text-zinc-100"
                  : "rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100"
              }
            >
              {message.text}
            </div>
            {message.memoriesUsed ? (
              <details className="mt-2">
                <summary className="cursor-pointer text-xs text-emerald-300">Memories Used (RRF Score)</summary>
                <ul className="mt-2 space-y-1">
                  {message.memoriesUsed.length === 0 ? (
                    <li className="text-xs text-zinc-500">No memories retrieved for this turn.</li>
                  ) : (
                    message.memoriesUsed.map((memory) => (
                      <li key={memory.id} className="rounded-md border border-zinc-800 px-2 py-1 text-xs text-zinc-300">
                        <span className="mr-2 rounded bg-emerald-400/15 px-1.5 py-0.5 text-emerald-200">
                          {memory.rrfScore.toFixed(3)}
                        </span>
                        {memory.content}
                      </li>
                    ))
                  )}
                </ul>
              </details>
            ) : null}
          </article>
        ))}
      </div>
      <div className="border-t border-zinc-800 px-4 py-3">
        {status ? <p className="mb-2 text-xs text-zinc-400">{status}</p> : null}
        {error ? <p className="mb-2 text-xs text-rose-300">{error}</p> : null}
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void onSend();
          }}
        >
          <input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="Tell Axiom something worth remembering"
            disabled={!healthy || busy}
            className="min-w-0 flex-1 rounded-md border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm outline-none placeholder:text-zinc-600 focus:border-emerald-400"
          />
          <button
            type="submit"
            disabled={!healthy || busy || draft.trim().length === 0}
            className="inline-flex items-center gap-2 rounded-md border border-zinc-700 px-3 py-2 text-sm text-zinc-100 disabled:text-zinc-600"
          >
            <Send className="h-4 w-4" />
            Send
          </button>
        </form>
      </div>
    </section>
  );
}
