import type { ZodType } from "zod";
import { env } from "../config/env.js";

const GROQ_MODEL = "llama-3.3-70b-versatile";
const GEMINI_MODEL = "gemini-2.5-flash";

function cleanupJson(text: string): unknown {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = (fenced?.[1] ?? trimmed).trim();
  const objectStart = body.indexOf("{");
  const arrayStart = body.indexOf("[");
  const startCandidates = [objectStart, arrayStart].filter((index) => index >= 0);
  const start = startCandidates.length > 0 ? Math.min(...startCandidates) : -1;
  if (start < 0) {
    throw new Error("LLM response did not contain JSON");
  }
  const opener = body[start];
  const closer = opener === "[" ? "]" : "}";
  const end = body.lastIndexOf(closer);
  if (end <= start) {
    throw new Error("LLM response JSON was truncated");
  }
  return JSON.parse(body.slice(start, end + 1)) as unknown;
}

async function groqComplete(systemPrompt: string, userPrompt: string, jsonMode: boolean): Promise<string> {
  const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.GROQ_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: GROQ_MODEL,
      temperature: 0,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      ...(jsonMode ? { response_format: { type: "json_object" } } : {}),
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    throw new Error(`Groq request failed with status ${response.status}`);
  }
  const body = (await response.json()) as {
    choices?: Array<{ message?: { content?: string | null } }>;
  };
  const content = body.choices?.[0]?.message?.content;
  if (!content) {
    throw new Error("Groq response did not include message content");
  }
  return content;
}

async function geminiComplete(systemPrompt: string, userPrompt: string, jsonMode: boolean): Promise<string> {
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": env.GEMINI_API_KEY,
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: "user", parts: [{ text: userPrompt }] }],
        generationConfig: {
          temperature: 0,
          ...(jsonMode ? { responseMimeType: "application/json" } : {}),
        },
      }),
      signal: AbortSignal.timeout(30_000),
    },
  );
  if (!response.ok) {
    throw new Error(`Gemini request failed with status ${response.status}`);
  }
  const body = (await response.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const content = body.candidates?.[0]?.content?.parts?.map((part) => part.text ?? "").join("") ?? "";
  if (!content.trim()) {
    throw new Error("Gemini response did not include text");
  }
  return content;
}

async function openRouterComplete(systemPrompt: string, userPrompt: string, jsonMode: boolean): Promise<string> {
  const response = await fetch(`${env.OPENROUTER_BASE_URL.replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.OPENROUTER_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: env.OPENROUTER_MODEL,
      temperature: 0,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      ...(jsonMode ? { response_format: { type: "json_object" } } : {}),
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    throw new Error(`OpenRouter request failed with status ${response.status}`);
  }
  const body = (await response.json()) as {
    choices?: Array<{ message?: { content?: string | null } }>;
  };
  const content = body.choices?.[0]?.message?.content;
  if (!content) {
    throw new Error("OpenRouter response did not include message content");
  }
  return content;
}

async function complete(systemPrompt: string, userPrompt: string, jsonMode: boolean): Promise<string> {
  if (env.LLM_PROVIDER === "groq") {
    return groqComplete(systemPrompt, userPrompt, jsonMode);
  }
  if (env.LLM_PROVIDER === "gemini") {
    return geminiComplete(systemPrompt, userPrompt, jsonMode);
  }
  return openRouterComplete(systemPrompt, userPrompt, jsonMode);
}

export async function generateJSON<T>(systemPrompt: string, userPrompt: string, schema: ZodType<T>): Promise<T> {
  const content = await complete(systemPrompt, `${userPrompt}\n\nRespond with JSON only.`, true);
  let parsed: unknown;
  try {
    parsed = cleanupJson(content);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Invalid JSON";
    throw new Error(`Failed to parse LLM JSON: ${message}`);
  }
  const result = schema.safeParse(parsed);
  if (!result.success) {
    const details = result.error.issues.map((issue) => `${issue.path.join(".") || "root"}: ${issue.message}`).join("; ");
    throw new Error(`LLM JSON did not match the schema: ${details}`);
  }
  return result.data;
}

export async function generateChatReply(systemPrompt: string, userMessage: string): Promise<string> {
  return complete(systemPrompt, userMessage, false);
}
