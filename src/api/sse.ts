import type { FastifyReply } from "fastify";

const clients = new Map<string, Set<FastifyReply>>();

export function addClient(userId: string, reply: FastifyReply): void {
  const existing = clients.get(userId);
  if (existing) {
    existing.add(reply);
    return;
  }
  clients.set(userId, new Set([reply]));
}

export function removeClient(userId: string, reply: FastifyReply): void {
  const existing = clients.get(userId);
  if (!existing) {
    return;
  }
  existing.delete(reply);
  if (existing.size === 0) {
    clients.delete(userId);
  }
}

export function emitUserEvent(userId: string, eventName: string, payload: unknown): void {
  const existing = clients.get(userId);
  if (!existing || existing.size === 0) {
    return;
  }
  const frame = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const reply of existing) {
    try {
      reply.raw.write(frame);
    } catch (error) {
      const message = error instanceof Error ? error.message : "unknown write error";
      console.error("SSE write failed", { userId, eventName, message });
      existing.delete(reply);
    }
  }
  if (existing.size === 0) {
    clients.delete(userId);
  }
}
