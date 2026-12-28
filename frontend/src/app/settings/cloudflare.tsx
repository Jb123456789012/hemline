"use client";

import { Cloud, ExternalLink } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useToast } from "@/components/toast";
import { Badge, Button, buttonClass, inputClass, Notice } from "@/components/ui";
import { api, errorText } from "@/lib/api";
import { t } from "@/lib/i18n";
import type { CardProps } from "./section";

/** Realistic try-on for computers without a strong graphics card. Off until someone agrees to what it sends. */
export function CloudflarePanel({ settings, onSettings, save }: CardProps) {
  const { notify, fail } = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const connected = settings.cloudflareTokens.length > 0;
  const on = settings.vtonMode === "cloudflare";

  async function disconnect() {
    setBusy(true);
    try {
      onSettings(await api.disconnectCloudflare());
      setOpen(false);
      notify(t("Cloudflare disconnected"));
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-2xl border border-line p-4">
      <div className="flex items-center gap-3">
        <Cloud className="size-5 shrink-0 text-accent" aria-hidden />
        <h2 className="min-w-0 flex-1 font-medium">{t("No strong graphics card? Use Cloudflare")}</h2>
        {on && <Badge tone="good">{t("On")}</Badge>}
      </div>
      <p className="mt-1 max-w-prose text-sm text-muted">
        {t("Cloudflare can make realistic try-on pictures for you, about 20 outfits a day for free. You need your own free account, and it works on any computer.")}
      </p>
      <div className="mt-3">
        <Notice><strong>{t("This sends photos of you to Cloudflare.")}</strong> {t("Each try-on sends the person's photo and pictures of the clothes. This applies to everyone who uses this Hemline. Cloudflare says it doesn't keep them or train AI with them.")}</Notice>
      </div>
      {connected ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {on ? (
            <Button onClick={() => void save({ vtonMode: "mock" })}>{t("Turn off")}</Button>
          ) : (
            <Button variant="primary" onClick={() => void save({ vtonMode: "cloudflare" })}>{t("Turn on")}</Button>
          )}
          <Button busy={busy} onClick={() => void disconnect()}>{t("Disconnect")}</Button>
          <span className="text-sm text-muted">{t("Token {masked}", { masked: settings.cloudflareTokens[0]?.masked ?? "" })}</span>
        </div>
      ) : open ? (
        <Connect onConnected={(next) => { onSettings(next); notify(t("Cloudflare is on")); }} onCancel={() => setOpen(false)} />
      ) : (
        <Button className="mt-3" onClick={() => setOpen(true)}>{t("Set up Cloudflare")}</Button>
      )}
    </section>
  );
}

function Connect({ onConnected, onCancel }: { onConnected: CardProps["onSettings"]; onCancel: () => void }) {
  const [account, setAccount] = useState("");
  const [token, setToken] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function connect(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (!/(^|[^0-9a-f])[0-9a-f]{32}([^0-9a-f]|$)/i.test(account)) {
      setError(t("An account ID is 32 letters and numbers. Copy it again."));
      return;
    }
    setBusy(true);
    try {
      onConnected(await api.connectCloudflare(account, token));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="mt-5" onSubmit={(event) => void connect(event)}>
      <ol className="list-decimal space-y-4 pl-5 marker:font-semibold marker:text-accent">
        <li>
          <p className="font-medium">{t("Open Workers AI at Cloudflare")}</p>
          <p className="text-sm text-muted">{t("Sign in or create a free account. Stay on the free plan so it can't cost anything.")}</p>
          <a href="https://dash.cloudflare.com/?to=/:account/ai/workers-ai" target="_blank" rel="noreferrer" className={buttonClass("secondary", "mt-2")}>
            {t("Open Cloudflare")} <ExternalLink className="size-4" aria-hidden />
          </a>
        </li>
        <li>
          <p className="font-medium">{t("Press Use REST API, then copy the Account ID")}</p>
          <input aria-label={t("Cloudflare account ID")} autoComplete="off" spellCheck={false} className={`${inputClass} mt-2`} value={account} placeholder={t("Paste the account ID")} onChange={(e) => setAccount(e.target.value)} />
        </li>
        <li>
          <p className="font-medium">{t("Press Create a Workers AI API Token, then copy the token")}</p>
          <p className="text-sm text-muted">{t("Everything is already filled in, so you just need to confirm. Hemline keeps the token encrypted on this computer.")}</p>
          <input type="password" aria-label={t("Cloudflare API token")} autoComplete="off" spellCheck={false} className={`${inputClass} mt-2`} value={token} placeholder={t("Paste the token")} onChange={(e) => setToken(e.target.value)} />
        </li>
      </ol>
      <label className="mt-5 flex cursor-pointer items-start gap-3 text-sm">
        <input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-accent" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
        <span>{t("I understand that each try-on sends the person's photo to Cloudflare, for everyone who uses this Hemline.")}</span>
      </label>
      {error && <div role="alert" className="mt-4"><Notice tone="bad">{error}</Notice></div>}
      <div className="mt-4 flex flex-wrap gap-2">
        <Button type="submit" variant="primary" busy={busy} disabled={!agreed || !account.trim() || !token.trim()}>{busy ? t("Checking") : t("Turn on")}</Button>
        <Button onClick={onCancel}>{t("Cancel")}</Button>
      </div>
    </form>
  );
}
