import { pictureBrief, PARTNER_SYSTEM, type AirPicture } from "@/lib/scanner/partner";

export const DEFAULT_OLLAMA = "http://127.0.0.1:11434";

const URL_STORE = "sentinel-ollama-url";
const MODEL_STORE = "sentinel-ollama-model";
const PROVIDER_STORE = "sentinel-partner-provider";

export type PartnerProvider = "openrouter" | "ollama";

export type LocalModel = { id: string; name: string };

export function loadProvider(): PartnerProvider {
  if (typeof localStorage === "undefined") return "openrouter";
  return localStorage.getItem(PROVIDER_STORE) === "ollama" ? "ollama" : "openrouter";
}

export function saveProvider(provider: PartnerProvider) {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(PROVIDER_STORE, provider);
}

export function loadOllamaUrl() {
  if (typeof localStorage === "undefined") return DEFAULT_OLLAMA;
  return localStorage.getItem(URL_STORE) || DEFAULT_OLLAMA;
}

export function saveOllamaUrl(url: string) {
  const origin = normalizeOllamaUrl(url);
  if (typeof localStorage !== "undefined") localStorage.setItem(URL_STORE, origin);
  return origin;
}

export function loadOllamaModel() {
  if (typeof localStorage === "undefined") return "";
  return localStorage.getItem(MODEL_STORE) ?? "";
}

export function saveOllamaModel(id: string) {
  if (typeof localStorage === "undefined") return;
  if (id) localStorage.setItem(MODEL_STORE, id);
  else localStorage.removeItem(MODEL_STORE);
}

/** Accept only an http(s) origin with no password. The request stays in the browser. */
export function normalizeOllamaUrl(input: string) {
  const parsed = new URL(input.trim());
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Ollama's address has to be http or https.");
  }
  if (parsed.username || parsed.password) throw new Error("Don't put a password in the Ollama address.");
  parsed.pathname = "";
  parsed.search = "";
  parsed.hash = "";
  return parsed.origin;
}

export async function listOllamaModels(base: string): Promise<LocalModel[]> {
  const origin = normalizeOllamaUrl(base);
  let response: Response;
  try {
    response = await fetch(new URL("/api/tags", origin), { signal: AbortSignal.timeout(5000) });
  } catch {
    throw new Error(reachError());
  }
  if (!response.ok) throw new Error(`Ollama returned ${response.status} when asked for its models.`);
  const body = (await response.json()) as { models?: { name?: string; model?: string }[] };
  const models = (body.models ?? [])
    .map((item) => item.name || item.model || "")
    .filter(Boolean)
    .map((name) => ({ id: name, name }));
  if (!models.length) throw new Error("Ollama is running, but it has no models yet.");
  return models;
}

export async function askOllama(base: string, model: string, picture: AirPicture, question: string) {
  const origin = normalizeOllamaUrl(base);
  const name = model.trim();
  if (!name || name.length > 160) throw new Error("Pick a local model first.");
  let response: Response;
  try {
    response = await fetch(new URL("/api/chat", origin), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: name,
        stream: false,
        options: { num_predict: 280 },
        messages: [
          { role: "system", content: PARTNER_SYSTEM },
          { role: "user", content: pictureBrief(picture, question) },
        ],
      }),
      signal: AbortSignal.timeout(60000),
    });
  } catch {
    throw new Error(reachError());
  }
  const body = (await response.json().catch(() => ({}))) as { error?: string; model?: string; message?: { content?: string } };
  if (!response.ok) throw new Error(body.error || `Ollama returned ${response.status}.`);
  const text = body.message?.content?.trim() ?? "";
  if (!text) throw new Error("The local model returned no text.");
  return { text, model: body.model || name };
}

function reachError() {
  return "Could not reach Ollama on this computer. It has to be running. If this page is not served from the same machine name, start Ollama with OLLAMA_ORIGINS set to this page's origin.";
}
