# Axiom: Persistent AI Memory Engine

MCP-native persistent memory for AI agents. One Node process stores durable user facts, resolves contradictions, and serves both a demo UI and a native MCP endpoint.

## Live Demo

- **Demo UI:** https://axiom-memory-engine.vercel.app
- **API Health:** https://axiom-memory-engine.onrender.com/api/health
- **MCP Endpoint:** `https://axiom-memory-engine.onrender.com/mcp`

The Render free tier sleeps when idle, so the first request can take ~30 seconds while the service wakes up. Open the Demo UI, wait for the wake-up banner to clear, and click **Run 3-Step Demo**.

## Architecture

```mermaid
flowchart LR
  UI["React demo"] --> API["Fastify"]
  Cursor["Cursor / Claude"] --> MCP["/mcp"]
  API --> Queue["BullMQ"]
  MCP --> Queue
  Queue --> Worker["Worker in the same process"]
  Worker --> LLM["Fact extraction and conflict check"]
  Worker --> DB["Postgres + pgvector"]
  API --> DB
  Worker --> Redis["Redis"]
  API --> MiniLM["MiniLM embeddings"]
```

**Stack:** TypeScript, Node.js 20+, Fastify, PostgreSQL (pgvector), BullMQ, Redis, MiniLM, React, Model Context Protocol (MCP).

The API, the MCP server, and the BullMQ worker boot together from `src/index.ts`. Ingest returns `202` immediately while fact extraction and conflict resolution execute asynchronously in the background.

## Engineering highlights

- **Single-process footprint:** Runs Fastify, the `/mcp` server, and the BullMQ worker in one Node process sized for a 512 MB host.
- **Hybrid retrieval:** Combines `pgvector` HNSW semantic search with PostgreSQL `tsvector` full-text search, fused via Reciprocal Rank Fusion ($k = 60$).
- **Conflict resolution gate:** Evaluates candidate facts against existing memories at a cosine similarity threshold of `0.72`—above `0.72`, the LLM adjudicates `ADD`, `UPDATE`, or `NOOP`; at or below `0.72`, the fact is stored directly as new.
- **Local embeddings:** Loads `MiniLM` embeddings once in-process (zero external embedding API cost), while chat and extraction use the configured LLM provider.
- **Native MCP toolset:** Exposes four standard tools over Streamable HTTP: `add_memory`, `search_memory`, `list_memories`, and `delete_memory`.

## Local setup

**Requirements:** Node.js 20+, Docker.

```bash
docker compose up -d
cp .env.example .env
npm install
npm run dev
```

The API listens on `http://localhost:3001`. Verify health:

```bash
curl http://localhost:3001/api/health
```

Start the Demo UI:

```bash
cd web
npm install
npm run dev
```

Open `http://localhost:5173` and click **Run 3-Step Demo**. The live activity feed tracks `queued`, `processing`, and `completed` states, followed by preference conflict resolution and cross-session recall.

Run tests and production build:

```bash
npm test
npm run build
npm start
```

`npm start` executes `dist/index.js` and loads `.env` when present (cloud hosts such as Render inject environment variables directly).

## MCP configuration

**Cursor** (add to `.cursor/mcp.json`):

*Local:*

```json
{
  "mcpServers": {
    "axiom": {
      "url": "http://localhost:3001/mcp"
    }
  }
}
```

*Live:*

```json
{
  "mcpServers": {
    "axiom": {
      "url": "https://axiom-memory-engine.onrender.com/mcp"
    }
  }
}
```

**Claude Desktop:** Add `https://axiom-memory-engine.onrender.com/mcp` as a custom remote connector under **Customize → Connectors → Add custom connector** (or click **Connect via MCP** in the Demo UI to copy pre-filled configs with your active `userId`). Pass that `userId` as `user_id` on each tool call.

## Production deployment

- **Database:** Neon (Serverless PostgreSQL + `pgvector`)
- **Queue / Cache:** Redis Cloud (`noeviction` policy for BullMQ durability)
- **Backend & MCP Server:** Render (`CORS_ORIGIN` pinned to the Vercel origin)
- **Frontend Demo UI:** Vercel (`VITE_API_URL` pointed to the Render URL)
