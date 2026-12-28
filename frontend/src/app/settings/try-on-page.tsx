"use client";

import { FileUp } from "lucide-react";
import { useRef, useState, type ChangeEvent } from "react";
import { useToast } from "@/components/toast";
import { Badge, Button, Switch } from "@/components/ui";
import { api, errorText } from "@/lib/api";
import { t } from "@/lib/i18n";
import type { ComfyTest, VtonMode } from "@/lib/types";
import { CloudflarePanel } from "./cloudflare";
import { ComfySetupPanel } from "./comfy-setup";
import { TextSetting } from "./ai-page";
import { Section, WithSettings, type CardProps } from "./section";

interface Mode {
  value: VtonMode;
  title: string;
  detail: string;
}

const MODES: Mode[] = [
  { value: "mock", get title() { return t("Collage"); }, get detail() { return t("Shows the outfit next to your photo. Works right away."); } },
  { value: "custom_workflow", get title() { return t("Realistic"); }, get detail() { return t("Shows you wearing the outfit. Needs ComfyUI, which you can set up above."); } },
];
const OTHER_MODES: Mode[] = [
  { value: "catvton", title: "CatVTON", get detail() { return t("Fits one garment at a time. You add the CatVTON nodes yourself."); } },
  { value: "leffa", title: "Leffa", get detail() { return t("Fits one garment at a time. You add the Leffa, CatVTON and ControlNet Aux nodes yourself."); } },
];

export function TryOnPage() {
  return (
    <Section title={t("Try-on and smoothing")} intro={t("See outfits on your own photo, and smooth out the photos of your clothes. Both run on this computer's graphics card, unless you turn on Cloudflare for try-on below.")}>
      <WithSettings>{(props) => <TryOn {...props} />}</WithSettings>
    </Section>
  );
}

function TryOn({ settings, onSettings, save }: CardProps) {
  const { notify, fail } = useToast();
  const [result, setResult] = useState<ComfyTest | null>(null);
  const [pinging, setPinging] = useState(false);
  const [installing, setInstalling] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  async function ping() {
    setPinging(true);
    setResult(null);
    try {
      setResult(await api.pingComfy());
    } catch (error) {
      setResult({ ok: false, message: errorText(error) });
    } finally {
      setPinging(false);
    }
  }

  async function install(action: () => ReturnType<typeof api.uploadWorkflow>) {
    setInstalling(true);
    try {
      onSettings(await action());
      notify(t("Workflow ready"));
    } catch (error) {
      fail(error);
    } finally {
      setInstalling(false);
    }
  }

  function upload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) void install(() => api.uploadWorkflow(file));
  }

  const choices = (modes: Mode[]) => (
    <div className="grid gap-2 sm:grid-cols-2">
      {modes.map((mode) => (
        <label
          key={mode.value}
          className="flex cursor-pointer gap-3 rounded-2xl border border-line p-3.5 has-checked:border-accent has-checked:bg-accent-soft has-focus-visible:outline-2 has-focus-visible:outline-accent"
        >
          <input
            type="radio"
            name="vton-mode"
            className="mt-0.5 size-4 accent-accent"
            checked={settings.vtonMode === mode.value}
            onChange={() => {
              setResult(null);
              void save({ vtonMode: mode.value });
            }}
          />
          <span>
            <span className="block text-sm font-semibold">{mode.title}</span>
            <span className="mt-0.5 block text-sm text-muted">{mode.detail}</span>
          </span>
        </label>
      ))}
    </div>
  );

  return (
      <div className="space-y-7">
        <ComfySetupPanel onSettings={onSettings} />
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <p className="font-medium">{t("Smooth out new clothes automatically")}</p>
            <p className="mt-1 max-w-prose text-sm text-muted">{t("This runs in the background, and pauses when Hemline needs the graphics card for something else. You can switch any item back to your own photo.")}</p>
          </div>
          <Switch label={t("Smooth out new clothes automatically")} checked={settings.autoFlatten} onChange={(autoFlatten) => void save({ autoFlatten })} />
        </div>
        <fieldset>
          <legend className="mb-2.5 font-medium">{t("When I try on an outfit")}</legend>
          {choices(MODES)}
        </fieldset>
        <CloudflarePanel settings={settings} onSettings={onSettings} save={save} />

        <details className="group" open={OTHER_MODES.some((mode) => mode.value === settings.vtonMode) || undefined}>
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-accent">{t("Advanced")}</summary>
          <div className="mt-2 space-y-5">
            <fieldset>
              <legend className="mb-2 text-sm font-medium">{t("Other try-on models")}</legend>
              {choices(OTHER_MODES)}
            </fieldset>
            <div>
              <p className="text-sm">
                <span className="font-medium">{t("Realistic try-on workflow:")} </span>
                {settings.customWorkflowName || t("Qwen Image Edit 2509 (built in)")}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button busy={installing} onClick={() => void install(() => api.useWorkflowPreset("qwen_image_edit"))}>{t("Use the built-in one")}</Button>
                <Button busy={installing} icon={<FileUp className="size-4" aria-hidden />} onClick={() => input.current?.click()}>{t("Upload your own")}</Button>
              </div>
              <input ref={input} type="file" accept=".json,application/json" hidden onChange={upload} />
              <p className="mt-3 text-xs text-muted">
                {t("For your own: in ComfyUI, title one Load Image node “Person” and the other “Garment”, then use Export (API).")}
              </p>
            </div>
            <TextSetting label={t("ComfyUI address")} type="url" value={settings.comfyUiUrl} onSave={(comfyUiUrl) => save({ comfyUiUrl })} />
            <div className="flex flex-wrap items-center gap-3">
              <Button busy={pinging} onClick={() => void ping()}>{t("Test connection")}</Button>
              {result && (
                <div className="flex flex-wrap items-center gap-2 text-sm" role="status">
                  <Badge tone={result.ok ? "good" : "bad"}>{result.ok ? t("Pass") : t("Fail")}</Badge>
                  {result.latencyMs !== undefined && <span className="tabular-nums">{result.latencyMs} ms</span>}
                  {result.device && <span className="text-muted">{t("{device}, {free} of {total} GB free", { device: result.device, free: result.vramFreeGb ?? "?", total: result.vramTotalGb ?? "?" })}</span>}
                </div>
              )}
            </div>
            {pinging && <p className="text-sm text-muted">{t("If ComfyUI isn't open yet, Hemline opens it. That can take a minute.")}</p>}
            {result && !result.ok && <p className="text-sm text-muted">{result.message}</p>}
          </div>
        </details>
      </div>
  );
}
