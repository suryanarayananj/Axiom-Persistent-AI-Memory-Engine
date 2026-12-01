import { z } from "zod";

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(3001),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  REDIS_URL: z.string().min(1, "REDIS_URL is required"),
  LLM_PROVIDER: z.enum(["groq", "gemini", "openrouter"]).default("openrouter"),
  GROQ_API_KEY: z.string().default(""),
  GEMINI_API_KEY: z.string().default(""),
  OPENROUTER_API_KEY: z.string().default(""),
  OPENROUTER_MODEL: z.string().default("openai/gpt-4.1-mini"),
  OPENROUTER_BASE_URL: z.string().default("https://openrouter.ai/api/v1"),
  CORS_ORIGIN: z.string().min(1, "CORS_ORIGIN is required"),
}).superRefine((value, ctx) => {
  if (value.LLM_PROVIDER === "groq" && !value.GROQ_API_KEY) {
    ctx.addIssue({ code: "custom", path: ["GROQ_API_KEY"], message: "GROQ_API_KEY is required when LLM_PROVIDER=groq" });
  }
  if (value.LLM_PROVIDER === "gemini" && !value.GEMINI_API_KEY) {
    ctx.addIssue({ code: "custom", path: ["GEMINI_API_KEY"], message: "GEMINI_API_KEY is required when LLM_PROVIDER=gemini" });
  }
  if (value.LLM_PROVIDER === "openrouter" && !value.OPENROUTER_API_KEY) {
    ctx.addIssue({ code: "custom", path: ["OPENROUTER_API_KEY"], message: "OPENROUTER_API_KEY is required when LLM_PROVIDER=openrouter" });
  }
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const details = parsed.error.issues
    .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
    .join("\n");
  console.error(`Invalid environment:\n${details}`);
  process.exit(1);
}

export const env = parsed.data;
