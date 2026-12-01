import { z } from "zod";
import { MemoryCategorySchema, type MemoryCategory } from "../types/memory.js";

const allowedCategories = new Set<string>(MemoryCategorySchema.options);

export const ExtractedFactSchema = z.object({
  content: z.string().trim().min(1),
  category: z.string().transform((value): MemoryCategory => {
    return allowedCategories.has(value) ? (value as MemoryCategory) : "other";
  }),
});

export const ExtractedFactsSchema = z.object({
  facts: z.array(ExtractedFactSchema),
});

export type ExtractedFact = z.infer<typeof ExtractedFactSchema>;

export const ConflictDecisionSchema = z.object({
  action: z.enum(["ADD", "UPDATE", "NOOP"]),
  targetMemoryId: z.string().trim().optional(),
  mergedContent: z.string().trim().optional(),
  reason: z.string().trim().min(1),
});

export type ConflictDecision = z.infer<typeof ConflictDecisionSchema>;

export function chatSystemPrompt(memories: Array<{ content: string; category: string }>): string {
  const lines =
    memories.length > 0
      ? memories.map((memory) => `- (${memory.category}) ${memory.content}`).join("\n")
      : "No stored memories.";
  return [
    "You are Axiom, a concise assistant with persistent user memory.",
    "Answer the user using the memories below when they are relevant.",
    "If a memory states the fact, use it. Do not invent memories that are not listed.",
    "Memories:",
    lines,
  ].join("\n");
}

export function factExtractionPrompt(rawText: string): { system: string; user: string } {
  return {
    system: [
      "You extract durable user memories from a message.",
      'Return JSON only with this shape: {"facts":[{"content":"string","category":"preference|fact|project|goal|other"}]}',
      "Rules:",
      "- One atomic, self-contained sentence per fact. Include the subject, usually \"User\".",
      "- Phrase preferences as \"User prefers <thing>\".",
      "- Phrase tools and projects as their own facts, for example \"User is building Axiom with Fastify\".",
      "- Return {\"facts\":[]} for small talk with no durable information: hi, hello, thanks, thank you, ok, okay, bye.",
      "- Do not invent facts that are not stated.",
    ].join("\n"),
    user: rawText,
  };
}

export function conflictResolutionPrompt(
  candidate: ExtractedFact,
  similar: Array<{ id: string; content: string; category: string; similarity: number }>,
): { system: string; user: string } {
  return {
    system: [
      "You resolve a new memory candidate against existing memories.",
      'Return JSON only: {"action":"ADD|UPDATE|NOOP","targetMemoryId":"uuid","mergedContent":"string","reason":"one sentence"}',
      "Rules:",
      "- NOOP when an existing memory already states the same fact, including a rephrase.",
      "- UPDATE when the new fact contradicts or refines exactly one existing memory. Preference flips (dark mode to light mode, and the reverse) are UPDATE.",
      "- On UPDATE, set targetMemoryId to that memory's id and mergedContent to the full replacement fact.",
      "- ADD when the candidate is distinct new information.",
      "- targetMemoryId must be one of the provided ids, or omitted for ADD.",
    ].join("\n"),
    user: JSON.stringify({
      candidate,
      existingMemories: similar.map((memory) => ({
        id: memory.id,
        content: memory.content,
        category: memory.category,
        similarity: Number(memory.similarity.toFixed(3)),
      })),
    }),
  };
}
