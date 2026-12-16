import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import {
  FREE_ROUTER,
  askPartner,
  listFreeModels,
  loadPartnerKey,
  loadPartnerModel,
  savePartnerKey,
  savePartnerModel,
  type AirPicture,
  type FreeModel,
} from "@/lib/scanner/partner";

export function PartnerPanel({ picture, heardAt }: { picture: AirPicture; heardAt: number }) {
  const listModels = useServerFn(listFreeModels);
  const ask = useServerFn(askPartner);
  const [key, setKey] = useState("");
  const [draft, setDraft] = useState("");
  const [models, setModels] = useState<FreeModel[]>([{ id: FREE_ROUTER, name: "Free Models Router" }]);
  const [model, setModel] = useState(FREE_ROUTER);
  const [speak, setSpeak] = useState(true);
  const [note, setNote] = useState("");
  const [usedModel, setUsedModel] = useState("");
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [trouble, setTrouble] = useState<string | null>(null);
  const started = useRef(Date.now());
  const lastHeard = useRef(0);
  const listed = useRef(false);
  const pictureRef = useRef(picture);
  pictureRef.current = picture;

  useEffect(() => {
    if (listed.current) return;
    listed.current = true;
    const savedKey = loadPartnerKey();
    const savedModel = loadPartnerModel();
    setKey(savedKey);
    setDraft(savedKey);
    setModel(savedModel);
    void listModels()
      .then((list) => {
        setModels(list);
        if (!list.some((item) => item.id === savedModel)) {
          setModel(FREE_ROUTER);
          savePartnerModel(FREE_ROUTER);
        }
      })
      .catch(() => setTrouble("Could not load the free model list. The router is still available."));
  }, [listModels]);

  async function speakAbout(prompt: string) {
    const current = loadPartnerKey();
    if (!current) {
      setTrouble("Add an OpenRouter key first. It stays in this browser.");
      return;
    }
    setBusy(true);
    setTrouble(null);
    try {
      const result = await ask({
        data: { key: current, model, picture: pictureRef.current, question: prompt },
      });
      setNote(result.text);
      setUsedModel(result.model);
    } catch (err) {
      setTrouble(err instanceof Error ? err.message : "The model did not answer.");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!speak || !key || heardAt < started.current || heardAt === lastHeard.current) return;
    lastHeard.current = heardAt;
    void speakAbout("A new key-up just stopped the scan. What is it, and should the operator stay on it?");
  }, [heardAt, speak, key, model]);

  return (
    <div className="min-w-0 rounded-2xl border border-muted/30 bg-surface p-4">
      <h2 className="text-xs tracking-widest text-gold">PARTNER</h2>
      <p className="mt-2 text-sm text-muted">
        A free OpenRouter model watches the stops, not the raw air. Your key stays in this browser. Free models are capped, often 50 requests a day.
      </p>
      <form
        className="mt-3 flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const next = draft.trim();
          savePartnerKey(next);
          setKey(next);
          setTrouble(next ? null : "Key removed from this browser.");
        }}
      >
        <label className="flex flex-col gap-1 text-sm text-muted">
          OpenRouter key
          <input
            type="password"
            autoComplete="off"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="sk-or-..."
            className="min-h-11 w-full rounded-xl border border-muted/30 bg-bg px-3 text-fg"
          />
        </label>
        <button type="submit" className="min-h-11 self-start rounded-xl border border-gold px-4 text-gold">
          {key ? "Update key" : "Save key"}
        </button>
      </form>
      <label className="mt-3 flex min-w-0 flex-col gap-1 text-sm text-muted">
        Free model
        <select
          value={model}
          onChange={(event) => {
            setModel(event.target.value);
            savePartnerModel(event.target.value);
          }}
          className="min-h-11 w-full max-w-full rounded-xl border border-muted/30 bg-bg px-3 text-fg"
        >
          {models.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
      </label>
      <label className="mt-3 flex min-h-11 items-center gap-2 text-sm text-fg">
        <input type="checkbox" checked={speak} onChange={(event) => setSpeak(event.target.checked)} />
        Comment when someone keys up
      </label>
      {note ? <p className="mt-3 text-sm leading-6 text-fg">{note}</p> : null}
      {usedModel ? <p className="mt-1 text-sm text-muted">Answered by {usedModel}</p> : null}
      {trouble ? <p className="mt-2 text-sm text-gold">{trouble}</p> : null}
      <form
        className="mt-3 flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const prompt = question.trim();
          if (!prompt) return;
          setQuestion("");
          void speakAbout(prompt);
        }}
      >
        <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm text-muted">
          Ask about what is on the dial
          <input
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            className="min-h-11 w-full rounded-xl border border-muted/30 bg-bg px-3 text-fg"
          />
        </label>
        <button type="submit" disabled={busy} className="min-h-11 rounded-xl bg-gold px-4 text-bg">
          {busy ? "Listening" : "Ask"}
        </button>
      </form>
    </div>
  );
}
