"use client";

import { Check, ChevronDown, ChevronUp, ExternalLink, KeyRound, Plus, Trash2, X } from "lucide-react";
import { useEffect, useId, useState, type FormEvent, type ReactNode } from "react";
import { AiPrivacy, GeminiKey } from "@/components/gemini-key";
import { useToast } from "@/components/toast";
import { Badge, Button, Field, IconButton, inputClass, Switch } from "@/components/ui";
import { api, errorText } from "@/lib/api";
import { listed } from "@/lib/format";
import { plural, t } from "@/lib/i18n";
import { PROVIDER_LABELS, type CloudProvider, type KeyInfo, type Provider, type ProviderTest, type Settings } from "@/lib/types";
import { useStore } from "@/lib/store";
import { Section, WithSettings, type CardProps } from "./section";

export function AiPage() {
  const { notify } = useToast();
  return (
    <Section title={t("AI helper")} intro={t("It fills in the details from your photos, reads the brand and size on labels, and picks outfits that suit your plans. Without it, you still get outfits, but you fill in the details yourself.")}>
      <WithSettings>
        {(props) => (
          <>
            <Connected settings={props.settings} />
            {props.settings.geminiApiKeys.length === 0 && (
              <GeminiKey
                onConnected={(settings) => {
                  props.onSettings(settings);
                  notify(t("Google Gemini is connected"));
                }}
              />
            )}
            <AiPrivacy />
            <details className="group mt-7">
              <summary className="flex min-h-11 cursor-pointer items-center gap-1.5 font-semibold text-accent">
                {t("Other providers, order and models")} <ChevronDown className="size-4 transition-transform group-open:rotate-180" aria-hidden />
              </summary>
              <Providers {...props} />
            </details>
          </>
        )}
      </WithSettings>
    </Section>
  );
}

function Connected({ settings }: { settings: Settings }) {
  const { data: status } = useStore("status");
  if (!status?.aiReady) return null;
  const names = settings.providerPriority.filter((provider) => status.providers[provider]).map((provider) => TITLES[provider]);
  return (
    <div className="mb-7 rounded-[1.75rem] bg-panel p-5">
      <p className="flex items-center gap-3 text-lg font-semibold">
        <span className="flex size-9 items-center justify-center rounded-full bg-good-soft text-good"><Check className="size-5" aria-hidden /></span>
        {plural(names.length, "{names} is connected", "{names} are connected", { names: listed(names) })}
      </p>
      {names.length > 1 && <p className="mt-2 text-muted">{t("When one reaches its free limit, Hemline switches to the next.")}</p>}
    </div>
  );
}

function Providers({ settings, onSettings, save }: CardProps) {
  const order = settings.providerPriority;

  function move(index: number, step: -1 | 1) {
    const next = [...order];
    const [moved] = next.splice(index, 1);
    if (!moved) return;
    next.splice(index + step, 0, moved);
    void save({ providerPriority: next });
  }

  return (
    <>
      <p className="mt-2 mb-4 text-sm text-muted">{t("Hemline starts at the top and moves down the list when one reaches its free limit.")}</p>
      <ol className="space-y-3">
        {order.map((provider, index) => (
          <li key={provider}>
            <ProviderSection
              provider={provider}
              position={index}
              last={order.length - 1}
              settings={settings}
              onMove={(step) => move(index, step)}
              onToggle={(enabled) => void save({ providerEnabled: { [provider]: enabled } })}
            >
              {provider === "gemini" && <GeminiFields settings={settings} onSettings={onSettings} save={save} />}
              {provider === "openrouter" && <OpenRouterFields settings={settings} onSettings={onSettings} save={save} />}
              {provider === "lmstudio" && <LocalFields settings={settings} onSettings={onSettings} save={save} />}
            </ProviderSection>
          </li>
        ))}
      </ol>
    </>
  );
}

const TITLES: Record<Provider, string> = {
  get gemini() { return t("Google Gemini"); },
  get openrouter() { return t("OpenRouter"); },
  get lmstudio() { return t("LM Studio on this computer"); },
};

function summary(provider: Provider, settings: Settings): string {
  if (!settings.providerEnabled[provider]) return t("Turned off");
  if (provider === "lmstudio") return settings.lmStudioUrl.replace(/^https?:\/\//, "").replace(/\/v1\/?$/, "");
  const count = (provider === "gemini" ? settings.geminiApiKeys : settings.openrouterApiKeys).length;
  return count === 0 ? t("Needs a free key") : count === 1 ? t("1 key saved") : t("{count} keys saved", { count });
}

interface SectionProps {
  provider: Provider;
  position: number;
  last: number;
  settings: Settings;
  onMove: (step: -1 | 1) => void;
  onToggle: (enabled: boolean) => void;
  children: ReactNode;
}

function ProviderSection({ provider, position, last, settings, onMove, onToggle, children }: SectionProps) {
  const [result, setResult] = useState<ProviderTest | null>(null);
  const [testing, setTesting] = useState(false);
  const enabled = settings.providerEnabled[provider];
  const [open, setOpen] = useState(false);
  const panelId = useId();

  async function test() {
    setTesting(true);
    setResult(null);
    try {
      setResult(await api.testProvider(provider));
    } catch (error) {
      setResult({ ok: false, latencyMs: null, model: null, message: errorText(error), keys: [] });
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="rounded-2xl border border-line">
      <div className="flex items-center pr-3">
        <button type="button" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(!open)} className="flex min-h-16 min-w-0 flex-1 items-center gap-3 py-3 pl-4 text-left">
          <span className="text-sm font-semibold text-muted tabular-nums">{position + 1}</span>
          <span className="min-w-0 flex-1">
            <span className="block leading-snug font-semibold">{TITLES[provider]}</span>
            <span className="block truncate text-sm text-muted">{summary(provider, settings)}</span>
          </span>
          <ChevronDown className={`size-5 shrink-0 text-muted transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
        </button>
        <Switch label={t("Use {provider}", { provider: PROVIDER_LABELS[provider] })} checked={enabled} onChange={onToggle} />
      </div>
      {open && (
        <div id={panelId} className="space-y-5 border-t border-line p-4">
          {children}
          <div className="flex flex-wrap items-center gap-3">
            <Button busy={testing} disabled={!enabled} onClick={() => void test()}>{t("Test connection")}</Button>
            {result && (
              <div className="flex flex-wrap items-center gap-2 text-sm" role="status">
                <Badge tone={result.ok ? "good" : "bad"}>{result.ok ? t("Pass") : t("Fail")}</Badge>
                {result.latencyMs !== null && <span className="tabular-nums">{t("{latencyMs} ms", { latencyMs: result.latencyMs })}</span>}
                {result.model && <span className="break-all text-muted">{result.model}</span>}
              </div>
            )}
          </div>
          {result && (
            <div className="text-sm text-muted">
              <p>{result.message}</p>
              {result.keys.length > 1 && (
                <ul className="mt-2 space-y-1">
                  {result.keys.map((key) => (
                    <li key={key.masked} className={key.ok ? "" : "text-bad"}>{key.masked}: {key.message}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <div className="-mb-1 flex items-center border-t border-line pt-3">
            <span className="flex-1 text-sm text-muted">{t("Order")}</span>
            <IconButton label={t("Move {provider} up", { provider: PROVIDER_LABELS[provider] })} disabled={position === 0} onClick={() => onMove(-1)}>
              <ChevronUp className="size-5" aria-hidden />
            </IconButton>
            <IconButton label={t("Move {provider} down", { provider: PROVIDER_LABELS[provider] })} disabled={position === last} onClick={() => onMove(1)}>
              <ChevronDown className="size-5" aria-hidden />
            </IconButton>
          </div>
        </div>
      )}
    </div>
  );
}

function KeyList({ provider, keys, link, onSettings }: { provider: CloudProvider; keys: KeyInfo[]; link: string; onSettings: (s: Settings) => void }) {
  const { notify, fail } = useToast();
  const [adding, setAdding] = useState(keys.length === 0);
  const [removing, setRemoving] = useState<string | null>(null);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const inputId = useId();

  async function add(event: FormEvent) {
    event.preventDefault();
    if (!value.trim()) return;
    setBusy(true);
    try {
      onSettings(await api.addKeys(provider, value));
      setValue("");
      setAdding(false);
      notify(t("Key saved"));
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    try {
      const next = await api.removeKey(provider, id);
      onSettings(next);
      setRemoving(null);
      if ((provider === "gemini" ? next.geminiApiKeys : next.openrouterApiKeys).length === 0) setAdding(true);
    } catch (error) {
      fail(error);
    }
  }

  return (
    <div>
      <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-sm font-medium">{t("API keys")}</span>
        <a href={link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm font-medium text-accent">
          {t("Get a free key")} <ExternalLink className="size-3.5" aria-hidden />
        </a>
      </div>
      <ul className="space-y-2">
        {keys.map((key) => (
          <li key={key.id} className="flex min-h-11 items-center gap-2 rounded-2xl bg-tile pl-3.5">
            <KeyRound className="size-4 text-muted" aria-hidden />
            <span className="flex-1 truncate font-mono text-sm">{key.masked}</span>
            {removing === key.id ? (
              <>
                <Button variant="danger" className="px-3" onClick={() => void remove(key.id)}>{t("Remove")}</Button>
                <Button className="px-3" onClick={() => setRemoving(null)}>{t("Keep")}</Button>
              </>
            ) : (
              <IconButton label={t("Remove key {masked}", { masked: key.masked })} onClick={() => setRemoving(key.id)}>
                <Trash2 className="size-4" aria-hidden />
              </IconButton>
            )}
          </li>
        ))}
      </ul>
      {adding ? (
        <form onSubmit={(e) => void add(e)} className={`flex gap-2 ${keys.length ? "mt-2" : ""}`}>
          <label htmlFor={inputId} className="sr-only">{t("New API key")}</label>
          <input
            id={inputId}
            type="password"
            autoComplete="off"
            spellCheck={false}
            className={inputClass}
            value={value}
            placeholder={t("Paste a key")}
            onChange={(e) => setValue(e.target.value)}
          />
          <Button type="submit" variant="primary" busy={busy} disabled={!value.trim()}>{t("Save")}</Button>
          {keys.length > 0 && (
            <IconButton label={t("Cancel")} onClick={() => setAdding(false)}><X className="size-5" aria-hidden /></IconButton>
          )}
        </form>
      ) : (
        <button type="button" onClick={() => setAdding(true)} className="mt-1 inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-accent">
          <Plus className="size-4" aria-hidden /> {t("Add another key")}
        </button>
      )}
    </div>
  );
}

/** Model names offered as suggestions; any other name can still be typed. */
function useModelNames(provider: Provider, refresh: string | number): string[] {
  const [names, setNames] = useState<string[]>([]);
  useEffect(() => {
    let active = true;
    api.providerModels(provider).then((list) => active && setNames(list)).catch(() => undefined);
    return () => {
      active = false;
    };
  }, [provider, refresh]);
  return names;
}

function TextSetting({ label, hint, value, placeholder, suggestions = [], type = "text", onSave }: {
  label: string;
  hint?: string;
  value: string;
  placeholder?: string;
  suggestions?: string[];
  type?: "text" | "url";
  onSave: (value: string) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState(value);
  const [busy, setBusy] = useState(false);
  const listId = useId();
  const changed = draft.trim() !== value;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!changed) return;
    setBusy(true);
    await onSave(draft.trim());
    setBusy(false);
  }

  return (
    <form onSubmit={(e) => void submit(e)}>
      <Field label={label} hint={hint}>
        <span className="flex gap-2">
          <input
            type={type}
            className={inputClass}
            value={draft}
            placeholder={placeholder}
            list={suggestions.length ? listId : undefined}
            spellCheck={false}
            autoCapitalize="none"
            onChange={(e) => setDraft(e.target.value)}
          />
          {changed && <Button type="submit" variant="primary" busy={busy}>{t("Save")}</Button>}
        </span>
      </Field>
      {suggestions.length > 0 && (
        <datalist id={listId}>{suggestions.map((s) => <option key={s} value={s} />)}</datalist>
      )}
    </form>
  );
}

export { TextSetting };

function GeminiFields({ settings, onSettings, save }: CardProps) {
  const names = useModelNames("gemini", settings.geminiApiKeys.length);
  return (
    <>
      <KeyList provider="gemini" keys={settings.geminiApiKeys} link="https://aistudio.google.com/apikey" onSettings={onSettings} />
      <TextSetting label={t("Model")} value={settings.geminiModel} suggestions={names} onSave={(geminiModel) => save({ geminiModel })} />
    </>
  );
}

function OpenRouterFields({ settings, onSettings, save }: CardProps) {
  const names = useModelNames("openrouter", 0);
  const [draft, setDraft] = useState("");
  const listId = useId();
  const models = settings.openrouterFreeModels;

  async function add(event: FormEvent) {
    event.preventDefault();
    if (draft.trim() && (await save({ openrouterFreeModels: [...models, draft.trim()] }))) setDraft("");
  }

  function moveUp(index: number) {
    const next = [...models];
    const [model] = next.splice(index, 1);
    if (model) void save({ openrouterFreeModels: [...next.slice(0, index - 1), model, ...next.slice(index - 1)] });
  }

  return (
    <>
      <KeyList provider="openrouter" keys={settings.openrouterApiKeys} link="https://openrouter.ai/settings/keys" onSettings={onSettings} />
      <div>
        <span className="mb-1.5 block text-sm font-medium">{t("Free models, first choice at the top")}</span>
        <ul className="space-y-2">
          {models.map((model, index) => (
            <li key={model} className="flex items-center rounded-2xl bg-tile pl-3.5">
              <span className="min-w-0 flex-1 truncate text-sm" title={model}>{model}</span>
              <IconButton label={t("Move {model} up", { model })} disabled={index === 0} onClick={() => moveUp(index)}>
                <ChevronUp className="size-4" aria-hidden />
              </IconButton>
              <IconButton label={t("Remove {model}", { model })} onClick={() => void save({ openrouterFreeModels: models.filter((m) => m !== model) })}>
                <Trash2 className="size-4" aria-hidden />
              </IconButton>
            </li>
          ))}
        </ul>
        <form onSubmit={(e) => void add(e)} className="mt-2 flex gap-2">
          <input
            aria-label={t("Add a free model")}
            className={inputClass}
            value={draft}
            list={listId}
            placeholder={t("provider/model:free")}
            spellCheck={false}
            autoCapitalize="none"
            onChange={(e) => setDraft(e.target.value)}
          />
          <Button type="submit" disabled={!draft.trim()}>{t("Add")}</Button>
          <datalist id={listId}>{names.filter((n) => !models.includes(n)).map((n) => <option key={n} value={n} />)}</datalist>
        </form>
      </div>
    </>
  );
}

function LocalFields({ settings, save }: CardProps) {
  const names = useModelNames("lmstudio", settings.lmStudioUrl);
  return (
    <>
      <TextSetting
        label={t("Server address")}
        type="url"
        value={settings.lmStudioUrl}
        hint={t("LM Studio uses http://localhost:1234/v1 and Ollama uses http://localhost:11434/v1.")}
        onSave={(lmStudioUrl) => save({ lmStudioUrl })}
      />
      <TextSetting
        label={t("Model")}
        value={settings.lmStudioModel}
        placeholder={t("Choose automatically")}
        suggestions={names}
        hint={t("Leave this blank to use the model that's loaded, or the smallest one that can read photos.")}
        onSave={(lmStudioModel) => save({ lmStudioModel })}
      />
    </>
  );
}
