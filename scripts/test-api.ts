import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const base = "http://localhost:3001";
const userId = "eval-phase4";
const otherUserId = "eval-phase4-other";
const token = `vault-${Date.now().toString(36)}`;

function pass(message: string): void {
  console.log(`PASS ${message}`);
}

function fail(message: string): never {
  console.error(`FAIL ${message}`);
  throw new Error(message);
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  return (await response.json()) as Record<string, unknown>;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForMemory(ownerId: string, needle: string): Promise<{ id: string; content: string }> {
  const started = Date.now();
  while (Date.now() - started < 90_000) {
    const response = await fetch(`${base}/api/memories?userId=${encodeURIComponent(ownerId)}`);
    const body = await readJson(response);
    const memories = Array.isArray(body.memories) ? body.memories : [];
    const hit = memories.find((memory) => {
      return typeof memory === "object" && memory !== null && "content" in memory && String(memory.content).includes(needle);
    }) as { id?: string; content?: string } | undefined;
    if (hit?.id && hit.content) {
      return { id: hit.id, content: hit.content };
    }
    await sleep(1000);
  }
  fail(`memory containing ${needle} did not appear within 90s`);
}

async function main(): Promise<void> {
  const health = await fetch(`${base}/api/health`);
  const healthBody = await readJson(health);
  if (health.status !== 200 || healthBody.embeddings !== "ready") {
    fail(`server not ready: ${health.status} ${JSON.stringify(healthBody)}`);
  }

  const ingest = await fetch(`${base}/api/memories/ingest`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ userId, text: `Remember this exactly: the vault code is ${token}.` }),
  });
  const ingestBody = await readJson(ingest);
  if (ingest.status !== 202 || typeof ingestBody.jobId !== "string" || ingestBody.status !== "queued") {
    fail(`ingest expected 202 queued, got ${ingest.status} ${JSON.stringify(ingestBody)}`);
  }
  pass("E4.1 ingest returned 202 queued");

  const invalid = await fetch(`${base}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message: "hello" }),
  });
  const invalidBody = await readJson(invalid);
  if (invalid.status !== 400 || invalidBody.error !== "validation_error") {
    fail(`chat validation expected 400, got ${invalid.status} ${JSON.stringify(invalidBody)}`);
  }
  pass("E4.2 chat without userId returned 400");

  const firstChat = await fetch(`${base}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ userId, message: `My favorite city is ${token}.` }),
  });
  const firstBody = await readJson(firstChat);
  if (
    firstChat.status !== 200 ||
    typeof firstBody.reply !== "string" ||
    firstBody.reply.length === 0 ||
    !Array.isArray(firstBody.memoriesUsed) ||
    typeof firstBody.jobId !== "string"
  ) {
    fail(`chat turn 1 missing fields: ${firstChat.status} ${JSON.stringify(firstBody)}`);
  }
  pass("E4.3 chat returned reply, memoriesUsed, and jobId");

  await waitForMemory(userId, token);
  const secondChat = await fetch(`${base}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ userId, message: "What vault code and favorite city did I tell you?" }),
  });
  const secondBody = await readJson(secondChat);
  const memoriesUsed = Array.isArray(secondBody.memoriesUsed) ? secondBody.memoriesUsed : [];
  const replyText = typeof secondBody.reply === "string" ? secondBody.reply : "";
  const usedFact = memoriesUsed.some((memory) => JSON.stringify(memory).includes(token)) || replyText.includes(token);
  if (secondChat.status !== 200 || !usedFact) {
    fail(`chat did not recall ${token}: ${JSON.stringify(secondBody)}`);
  }
  pass("E4.4 second chat recalled the stored fact");

  const listed = await fetch(`${base}/api/memories?userId=${encodeURIComponent(userId)}`);
  const listedBody = await readJson(listed);
  const list = Array.isArray(listedBody.memories) ? listedBody.memories : [];
  const searched = await fetch(`${base}/api/memories?userId=${encodeURIComponent(userId)}&q=${encodeURIComponent(token)}`);
  const searchedBody = await readJson(searched);
  const hits = Array.isArray(searchedBody.memories) ? searchedBody.memories : [];
  const listHit = list.some((memory) => JSON.stringify(memory).includes(token));
  const searchHit = hits.some((memory) => JSON.stringify(memory).includes(token) && JSON.stringify(memory).includes("rrfScore"));
  if (!listHit || !searchHit) {
    fail(`list/search missed ${token}`);
  }
  pass("E4.5 list and search both returned the memory");

  const owned = await waitForMemory(userId, token);
  const wrongDelete = await fetch(`${base}/api/memories/${owned.id}?userId=${encodeURIComponent(otherUserId)}`, {
    method: "DELETE",
  });
  if (wrongDelete.status !== 404) {
    fail(`cross-user delete expected 404, got ${wrongDelete.status}`);
  }
  const stillThere = await waitForMemory(userId, token);
  if (stillThere.id !== owned.id) {
    fail("cross-user delete changed the owner memory");
  }
  pass("E4.7 wrong user delete returned 404");

  const stream = openStream(userId);
  await stream.ready;
  const liveIngest = await fetch(`${base}/api/memories/ingest`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ userId, text: `Live pipeline marker ${token}` }),
  });
  if (liveIngest.status !== 202) {
    fail(`live ingest failed: ${liveIngest.status}`);
  }
  const streamText = await stream.nextEvent();
  stream.close();
  if (!streamText.includes("job_status") && !streamText.includes("memory_event")) {
    fail(`SSE stream did not emit an event: ${streamText}`);
  }
  pass("E4.8 SSE stream received a live event");

  const deleted = await fetch(`${base}/api/memories/${owned.id}?userId=${encodeURIComponent(userId)}`, {
    method: "DELETE",
  });
  const deletedBody = await readJson(deleted);
  if (deleted.status !== 200 || deletedBody.deleted !== true) {
    fail(`delete expected 200, got ${deleted.status} ${JSON.stringify(deletedBody)}`);
  }
  const after = await fetch(`${base}/api/memories?userId=${encodeURIComponent(userId)}`);
  const afterBody = await readJson(after);
  const remaining = Array.isArray(afterBody.memories) ? afterBody.memories : [];
  if (remaining.some((memory) => JSON.stringify(memory).includes(`"id":"${owned.id}"`))) {
    fail("deleted memory still listed");
  }
  const events = await fetch(`${base}/api/events?userId=${encodeURIComponent(userId)}`);
  const eventsBody = await readJson(events);
  const eventRows = Array.isArray(eventsBody.events) ? eventsBody.events : [];
  if (!eventRows.some((event) => JSON.stringify(event).includes("DELETE") && JSON.stringify(event).includes(owned.id))) {
    fail("DELETE event missing");
  }
  pass("E4.6 soft delete removed the memory and logged DELETE");

  const transport = new StreamableHTTPClientTransport(new URL(`${base}/mcp`));
  const client = new Client({ name: "eval-phase4", version: "0.1.0" });
  await client.connect(transport);
  const tools = await client.listTools();
  const names = tools.tools.map((tool) => tool.name).sort();
  const expected = ["add_memory", "delete_memory", "list_memories", "search_memory"];
  if (names.join(",") !== expected.join(",")) {
    fail(`MCP tools were ${names.join(", ")}`);
  }
  pass("E4.9 MCP listed all four tools");

  const mcpToken = `mcp-${token}`;
  await client.callTool({
    name: "add_memory",
    arguments: { user_id: userId, text: `The MCP beacon is ${mcpToken}.` },
  });
  const started = Date.now();
  let found = false;
  while (Date.now() - started < 90_000) {
    const result = await client.callTool({
      name: "search_memory",
      arguments: { user_id: userId, query: mcpToken, limit: 5 },
    });
    const text = JSON.stringify(result);
    if (text.includes(mcpToken)) {
      found = true;
      break;
    }
    await sleep(1000);
  }
  await client.close();
  if (!found) {
    fail(`MCP search did not find ${mcpToken}`);
  }
  pass("E4.10 MCP add_memory then search_memory found the fact");
}

function openStream(ownerId: string): { ready: Promise<void>; nextEvent: () => Promise<string>; close: () => void } {
  const controller = new AbortController();
  let resolveReady: () => void = () => undefined;
  const ready = new Promise<void>((resolve) => {
    resolveReady = resolve;
  });
  let buffer = "";
  let resolveEvent: ((value: string) => void) | undefined;
  let rejectEvent: ((error: Error) => void) | undefined;
  const eventPromise = new Promise<string>((resolve, reject) => {
    resolveEvent = resolve;
    rejectEvent = reject;
  });
  const timer = setTimeout(() => {
    rejectEvent?.(new Error("SSE event did not arrive within 20s"));
    controller.abort();
  }, 20_000);

  void (async () => {
    const response = await fetch(`${base}/api/stream?userId=${encodeURIComponent(ownerId)}`, {
      signal: controller.signal,
    });
    if (!response.ok || !response.body) {
      clearTimeout(timer);
      rejectEvent?.(new Error(`SSE open failed: ${response.status}`));
      return;
    }
    resolveReady();
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) {
          break;
        }
        buffer += decoder.decode(chunk.value, { stream: true });
        if (buffer.includes("job_status") || buffer.includes("memory_event")) {
          clearTimeout(timer);
          resolveEvent?.(buffer);
          return;
        }
      }
      rejectEvent?.(new Error(`SSE closed before an event: ${buffer}`));
    } catch (error) {
      if (buffer.includes("job_status") || buffer.includes("memory_event")) {
        clearTimeout(timer);
        resolveEvent?.(buffer);
        return;
      }
      clearTimeout(timer);
      rejectEvent?.(error instanceof Error ? error : new Error("SSE read failed"));
    }
  })().catch((error: unknown) => {
    clearTimeout(timer);
    rejectEvent?.(error instanceof Error ? error : new Error("SSE failed"));
  });

  return {
    ready,
    nextEvent: () => eventPromise,
    close: () => {
      clearTimeout(timer);
      controller.abort();
    },
  };
}

main()
  .then(() => {
    console.log("Phase 4 required checks passed");
    process.exit(0);
  })
  .catch((error: unknown) => {
    const message = error instanceof Error ? error.message : "Phase 4 checks failed";
    console.error(message);
    process.exit(1);
  });
