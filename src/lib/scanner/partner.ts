import { createServerFn } from "@tanstack/react-start";

export type FreeModel = { id: string; name: string };

export type AirPicture = {
  status: string;
  mhz: string;
  mode: string;
  label: string;
  ear: string;
  meter: string;
  recent: string[];
};

const KEY_STORE = "sentinel-openrouter-key";
const MODEL_STORE = "sentinel-openrouter-model";

export const FREE_ROUTER = "openrouter/free";

const FALLBACK_MODELS: FreeModel[] = [
  { id: FREE_ROUTER, name: "Free Models Router" },
  { id: "nvidia/nemotron-3.5-lightning:free", name: "Nemotron 3.5 Lightning" },
  { id: "google/gemma-4-31b-it:free", name: "Gemma 4 31B" },
  { id: "z-ai/glm-5.3:free", name: "GLM 5.3" },
];

export function loadPartnerKey() {
  if (typeof localStorage === "undefined") return "";
  return localStorage.getItem(KEY_STORE) ?? "";
}

export function savePartnerKey(key: string) {
  if (typeof localStorage === "undefined") return;
  if (key) localStorage.setItem(KEY_STORE, key);
  else localStorage.removeItem(KEY_STORE);
}

export function loadPartnerModel() {
  if (typeof localStorage === "undefined") return FREE_ROUTER;
  return localStorage.getItem(MODEL_STORE) || FREE_ROUTER;
}

export function savePartnerModel(id: string) {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(MODEL_STORE, id);
}

function isFreeModel(id: string) {
  return id === FREE_ROUTER || id.endsWith(":free");
}

export const PARTNER_SYSTEM =
  "You are a receive-only radio partner on Sentinel Signal Scanner. You see only the short picture the console sends, not the air itself. Be brief, plain, and honest. Do not invent traffic, callsigns, or locations. Do not suggest transmitting, jamming, or decoding telephone or encrypted signals. If the picture is thin, say so. Two to five sentences.";

export function pictureBrief(picture: AirPicture, question: string) {
  return [
    `Status: ${picture.status}`,
    `Tuned: ${picture.mhz} MHz ${picture.mode} ${picture.label}`,
    `Ear: ${picture.ear}`,
    `Meter: ${picture.meter}`,
    picture.recent.length ? `Recent stops:\n${picture.recent.join("\n")}` : "No stops logged yet.",
    question ? `Operator: ${question}` : "Operator did not ask a question. Comment on the picture.",
  ].join("\n");
}

function clip(value: string, max: number) {
  return value.replace(/\s+/g, " ").trim().slice(0, max);
}

export const listFreeModels = createServerFn({ method: "GET" }).handler(async (): Promise<FreeModel[]> => {
  try {
    const response = await fetch("https://openrouter.ai/api/v1/models", { signal: AbortSignal.timeout(8000) });
    if (!response.ok) return FALLBACK_MODELS;
    const body = (await response.json()) as { data?: { id?: string; name?: string }[] };
    const models = (body.data ?? [])
      .filter((item) => typeof item.id === "string" && isFreeModel(item.id))
      .map((item) => ({ id: item.id as string, name: item.name || (item.id as string) }));
    models.sort((a, b) => (a.id === FREE_ROUTER ? -1 : b.id === FREE_ROUTER ? 1 : a.name.localeCompare(b.name)));
    return models.length ? models : FALLBACK_MODELS;
  } catch {
    return FALLBACK_MODELS;
  }
});

export const askPartner = createServerFn({ method: "POST" })
  .validator((input: { key: string; model: string; picture: AirPicture; question: string }) => {
    const key = input.key?.trim() ?? "";
    const model = input.model?.trim() ?? "";
    if (!key.startsWith("sk-or-") || key.length > 200) throw new Error("That is not an OpenRouter key.");
    if (!isFreeModel(model) || model.length > 120) throw new Error("Pick a free model. Paid models are not sent.");
    const picture = input.picture ?? ({} as AirPicture);
    return {
      key,
      model,
      question: clip(input.question ?? "", 500),
      picture: {
        status: clip(String(picture.status ?? ""), 80),
        mhz: clip(String(picture.mhz ?? ""), 16),
        mode: clip(String(picture.mode ?? ""), 12),
        label: clip(String(picture.label ?? ""), 80),
        ear: clip(String(picture.ear ?? ""), 120),
        meter: clip(String(picture.meter ?? ""), 24),
        recent: Array.isArray(picture.recent) ? picture.recent.slice(0, 6).map((line) => clip(String(line), 140)) : [],
      },
    };
  })
  .handler(async ({ data }) => {
    const picture = pictureBrief(data.picture, data.question);
    const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${data.key}`,
        "Content-Type": "application/json",
        "HTTP-Referer": "https://github.com/jkh2/Sentinel-Signal-Scanner",
        "X-Title": "Sentinel Signal Scanner",
      },
      body: JSON.stringify({
        model: data.model,
        max_tokens: 280,
        messages: [
          {
            role: "system",
            content: PARTNER_SYSTEM,
          },
          { role: "user", content: picture },
        ],
      }),
      signal: AbortSignal.timeout(25000),
    });
    const body = (await response.json().catch(() => ({}))) as {
      model?: string;
      error?: { message?: string };
      choices?: { message?: { content?: unknown } }[];
    };
    if (!response.ok) {
      throw new Error(body.error?.message || `OpenRouter returned ${response.status}.`);
    }
    const content = body.choices?.[0]?.message?.content;
    const text = typeof content === "string" ? content.trim() : "";
    if (!text) throw new Error("The model returned no text.");
    return { text, model: body.model || data.model };
  });
