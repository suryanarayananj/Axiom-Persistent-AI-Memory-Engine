export const SIMILARITY_GATE = 0.72;

export function passesSimilarityGate(topSimilarity: number | undefined): boolean {
  return topSimilarity !== undefined && topSimilarity > SIMILARITY_GATE;
}

export function routeMemoryAction(
  topSimilarity: number | undefined,
  decision: "ADD" | "UPDATE" | "NOOP",
): "ADD" | "UPDATE" | "NOOP" {
  if (!passesSimilarityGate(topSimilarity)) {
    return "ADD";
  }
  return decision;
}
