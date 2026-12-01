import { pipeline } from "@huggingface/transformers";

const MODEL_ID = "Xenova/all-MiniLM-L6-v2";
const EMBEDDING_DIMENSIONS = 384;

type EmbeddingTensor = {
  tolist: () => number[] | number[][];
};

type Embedder = (text: string, options: { pooling: "mean"; normalize: true }) => Promise<EmbeddingTensor>;

let pipelinePromise: Promise<Embedder> | null = null;
let modelReady = false;

export function isModelReady(): boolean {
  return modelReady;
}

export function initEmbeddings(): Promise<void> {
  if (!pipelinePromise) {
    pipelinePromise = pipeline("feature-extraction", MODEL_ID, { device: "cpu" }).then((extractor) => {
      modelReady = true;
      return extractor as Embedder;
    });
    pipelinePromise.catch((error: unknown) => {
      pipelinePromise = null;
      modelReady = false;
      console.error("Failed to load embedding model", error);
    });
  }

  return pipelinePromise.then(() => undefined);
}

function toVector(output: EmbeddingTensor): number[] {
  const listed = output.tolist();
  const vector: number[] = Array.isArray(listed[0]) ? listed[0] : (listed as number[]);
  if (vector.length !== EMBEDDING_DIMENSIONS) {
    throw new Error(`Expected a ${EMBEDDING_DIMENSIONS}-d embedding, received ${vector.length}`);
  }
  if (!vector.every((value) => typeof value === "number" && Number.isFinite(value))) {
    throw new Error("Embedding contained a non-finite value");
  }
  return vector;
}

export async function embedText(text: string): Promise<number[]> {
  const trimmed = text.trim();
  if (!trimmed) {
    throw new Error("Cannot embed empty text");
  }
  await initEmbeddings();
  const extractor = await pipelinePromise;
  if (!extractor) {
    throw new Error("Embedding model is not loaded");
  }
  const output = await extractor(trimmed, { pooling: "mean", normalize: true });
  return toVector(output);
}
