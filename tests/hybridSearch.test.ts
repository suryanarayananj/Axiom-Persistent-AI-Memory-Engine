import { reciprocalRank, rrfScore } from "../src/db/rrf.js";
import { passesSimilarityGate, routeMemoryAction } from "../src/queue/routing.js";

describe("RRF ranking", () => {
  test("a memory found by both searches outranks a vector-only memory", () => {
    const both = rrfScore(1, 1);
    const vectorOnly = rrfScore(1, null);
    const keywordOnly = rrfScore(null, 1);
    expect(both).toBeGreaterThan(vectorOnly);
    expect(both).toBeGreaterThan(keywordOnly);
    expect(both).toBeCloseTo(reciprocalRank(1) * 2);
  });

  test("a missing rank contributes nothing", () => {
    expect(reciprocalRank(null)).toBe(0);
    expect(rrfScore(null, null)).toBe(0);
    expect(rrfScore(2, null)).toBeCloseTo(1 / 62);
  });

  test("a better rank scores higher than a worse rank", () => {
    expect(rrfScore(1, 3)).toBeGreaterThan(rrfScore(5, 8));
  });
});

describe("conflict routing", () => {
  test("similarity at or below 0.72 adds without using the conflict decision", () => {
    expect(passesSimilarityGate(0.671)).toBe(false);
    expect(passesSimilarityGate(0.72)).toBe(false);
    expect(passesSimilarityGate(undefined)).toBe(false);
    expect(routeMemoryAction(0.671, "UPDATE")).toBe("ADD");
    expect(routeMemoryAction(0.72, "NOOP")).toBe("ADD");
  });

  test("similarity above 0.72 keeps ADD, UPDATE, or NOOP from the conflict model", () => {
    expect(passesSimilarityGate(0.837)).toBe(true);
    expect(routeMemoryAction(0.837, "ADD")).toBe("ADD");
    expect(routeMemoryAction(0.837, "UPDATE")).toBe("UPDATE");
    expect(routeMemoryAction(0.837, "NOOP")).toBe("NOOP");
  });
});
