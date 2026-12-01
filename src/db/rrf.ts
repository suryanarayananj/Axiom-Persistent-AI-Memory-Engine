export const RRF_K = 60;

export function reciprocalRank(rank: number | null, k = RRF_K): number {
  if (rank === null || rank < 1) {
    return 0;
  }
  return 1 / (k + rank);
}

export function rrfScore(vectorRank: number | null, textRank: number | null, k = RRF_K): number {
  return reciprocalRank(vectorRank, k) + reciprocalRank(textRank, k);
}
