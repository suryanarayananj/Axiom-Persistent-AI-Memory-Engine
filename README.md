# Axiom: Persistent AI Memory Engine

MCP-native persistent memory for AI agents. One Node process stores durable user facts, resolves contradictions, and serves both a demo UI and a native MCP endpoint.

## Live demo

- Demo UI: [https://axiom-memory-engine.vercel.app](https://axiom-memory-engine.vercel.app)
- API health: [https://axiom-memory-engine.onrender.com/api/health](https://axiom-memory-engine.onrender.com/api/health)
- MCP endpoint: `https://axiom-memory-engine.onrender.com/mcp`

The Render free tier sleeps when idle. The first request can take about 30 seconds while the service wakes up. Open the demo, wait for the banner to clear, then click **Run 3-Step Demo**.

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

The API, the MCP server, and the BullMQ worker boot together from `src/index.ts`. Ingest returns `202` and fact extraction happens in the background.

## Engineering highlights

- One process for Fastify, MCP, and the memory worker, sized for a 512MB host.
- Hybrid retrieval: pgvector HNSW plus Postgres `tsvector`, fused with reciprocal rank fusion (`k = 60`).
- A similarity gate at cosine `0.72`. Above that line, the model chooses `ADD`, `UPDATE`, or `NOOP`. At or below it, the fact is stored as new.
- Local MiniLM embeddings, loaded once. Chat and extraction use the configured LLM provider.
- Four MCP tools: `add_memory`, `search_memory`, `list_memories`, `delete_memory`.

## Local setup

Requirements: Node 20+, Docker.

```bash
docker compose up -d
cp .env.example .env
npm install
npm run dev
```

The API listens on `http://localhost:3001`. Health:

```bash
curl http://localhost:3001/api/health
```

Demo UI:

```bash
cd web
npm install
npm run dev
```

Open `http://localhost:5173` and click **Run 3-Step Demo**. The live feed shows `queued`, `processing`, and `completed`, then the preference update and the recalled fact.

Tests and the production build:

```bash
npm test
npm run build
npm start
```

`npm start` runs `dist/index.js` and loads `.env` when that file is present. A host such as Render injects the same variables directly.

## MCP

Local:

```json
{
  "mcpServers": {
    "axiom": {
      "url": "http://localhost:3001/mcp"
    }
  }
}
```

Live:

```json
{
  "mcpServers": {
    "axiom": {
      "url": "https://axiom-memory-engine.onrender.com/mcp"
    }
  }
}
```

The demo's **Connect via MCP** button copies Cursor and Claude Desktop configs that include the current `userId`. Pass that id as `user_id` on each tool call.

## Production

This stack is live on:

- Neon for Postgres
- Redis Cloud with `noeviction`
- Render for the API, worker, and `/mcp`
- Vercel for the `web/` demo

`CORS_ORIGIN` on Render points at the Vercel origin. `VITE_API_URL` on Vercel points at the Render URL.
