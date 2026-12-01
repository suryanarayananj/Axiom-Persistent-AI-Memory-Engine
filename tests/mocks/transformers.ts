export async function pipeline(): Promise<() => Promise<{ tolist: () => number[] }>> {
  return async () => ({
    tolist: () => Array.from({ length: 384 }, () => 0),
  });
}
