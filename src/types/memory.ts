import { z } from "zod";

export const MemoryCategorySchema = z.enum(["preference", "fact", "project", "goal", "other"]);
export type MemoryCategory = z.infer<typeof MemoryCategorySchema>;

export const MemoryActionSchema = z.enum(["ADD", "UPDATE", "DELETE", "NOOP"]);
export type MemoryAction = z.infer<typeof MemoryActionSchema>;

export const MemorySchema = z.object({
  id: z.string().uuid(),
  userId: z.string().min(1),
  content: z.string().min(1),
  category: MemoryCategorySchema,
  metadata: z.record(z.string(), z.unknown()),
  isActive: z.boolean(),
  createdAt: z.date(),
  updatedAt: z.date(),
});
export type Memory = z.infer<typeof MemorySchema>;

export const MemoryEventSchema = z.object({
  id: z.string().uuid(),
  userId: z.string().min(1),
  memoryId: z.string().uuid().nullable(),
  action: MemoryActionSchema,
  previousContent: z.string().nullable(),
  newContent: z.string().nullable(),
  reason: z.string().nullable(),
  createdAt: z.date(),
});
export type MemoryEvent = z.infer<typeof MemoryEventSchema>;

export const SearchResultSchema = z.object({
  id: z.string().uuid(),
  content: z.string(),
  category: MemoryCategorySchema,
  rrfScore: z.number(),
  updatedAt: z.date(),
});
export type SearchResult = z.infer<typeof SearchResultSchema>;

export const SimilarMemorySchema = z.object({
  id: z.string().uuid(),
  content: z.string(),
  category: MemoryCategorySchema,
  similarity: z.number(),
});
export type SimilarMemory = z.infer<typeof SimilarMemorySchema>;
