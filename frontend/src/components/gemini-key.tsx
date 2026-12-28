"use client";

import { ExternalLink } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { api, errorText } from "@/lib/api";
import { t } from "@/lib/i18n";
import type { Settings } from "@/lib/types";
import { Button, buttonClass, inputClass, Notice } from "./ui";

/** Connects Google's free AI in three steps, and checks that it answers before saying so. */
export function GeminiKey({ onConnected }: { onConnected: (settings: Settings) => void }) {
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function connect(event: FormEvent) {
    event.preventDefault();
    if (!key.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const before = (await api.settings()).geminiApiKeys.map((k) => k.id);
      const settings = await api.addKeys("gemini", key);
      const added = settings.geminiApiKeys.find((k) => !before.includes(k.id));
      const answer = await api.testProvider("gemini");
      if (answer.ok) {
        onConnected(settings);
        return;
      }
      // A key that doesn't work would only get in the way later.
      if (added) await api.removeKey("gemini", added.id);
      setError(answer.message);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(event) => void connect(event)}>
      <ol className="space-y-6">
        <Step n={1} title={t("Open Google AI Studio")}>
          <p className="text-muted">{t("Sign in with any Google account. It's free, and you don't need a credit card.")}</p>
          <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer" className={buttonClass("secondary", "mt-3")}>
            {t("Open AI Studio")} <ExternalLink className="size-4" aria-hidden />
          </a>
        </Step>
        <Step n={2} title={t("Create a key and copy it")}>
          <p className="text-muted">{t("Press Create API key. A key is a long code that lets Hemline use Google's AI.")}</p>
        </Step>
        <Step n={3} title={t("Paste it here")}>
          <div className="mt-2 flex flex-col gap-2.5 sm:flex-row">
            <input type="password" aria-label={t("Gemini API key")} autoComplete="off" spellCheck={false} className={inputClass} value={key} placeholder={t("Paste the key")} onChange={(e) => setKey(e.target.value)} />
            <Button type="submit" variant="primary" busy={busy} disabled={!key.trim()}>{busy ? t("Checking") : t("Connect")}</Button>
          </div>
        </Step>
      </ol>
      {error && <div role="alert" className="mt-4"><Notice tone="bad">{error}</Notice></div>}
    </form>
  );
}

export function AiPrivacy() {
  return (
    <p className="mt-7 max-w-prose text-sm text-muted">
      {t("Hemline sends pictures of your clothes, your list of clothes, your style and any plans you type to the AI you connect. On a free plan, that company may use them to improve its products. Photos of you are never sent to it.")}
    </p>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <li className="flex gap-4">
      <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-full bg-accent-soft font-semibold text-accent">{n}</span>
      <div className="min-w-0 flex-1 pt-1">
        <p className="text-lg leading-snug font-semibold">{title}</p>
        {children}
      </div>
    </li>
  );
}
