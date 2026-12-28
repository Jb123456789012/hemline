"use client";

import { Check } from "lucide-react";
import { useState } from "react";
import { useToast } from "@/components/toast";
import { useWardrobe } from "@/components/wardrobe-gate";
import { api } from "@/lib/api";
import { deviceLanguage, LANGUAGES, speak, t } from "@/lib/i18n";
import { Section } from "./section";

export function LanguagePage() {
  const person = useWardrobe()?.session.person;
  const { fail } = useToast();
  const [busy, setBusy] = useState(false);
  if (!person) return null;
  const { id, language } = person;

  async function choose(next: string) {
    if (next === language) return;
    setBusy(true);
    try {
      await api.updatePerson(id, { language: next });
      await speak(next);
      window.location.reload(); // so that nothing in the old language stays on screen
    } catch (error) {
      fail(error);
      setBusy(false);
    }
  }

  const device = LANGUAGES.find(({ code }) => code === deviceLanguage())?.name ?? "";
  const options = [{ code: "", name: t("Same as this device"), detail: device }, ...LANGUAGES.map((option) => ({ ...option, detail: "" }))];
  return (
    <Section title={t("Language")} intro={t("This only changes your own closet. Everyone else here can choose their own.")}>
      <div role="radiogroup" aria-label={t("Language")} className="max-w-lg divide-y divide-line">
        {options.map(({ code, name, detail }) => {
          const chosen = code === language;
          return (
            <button key={code} type="button" role="radio" aria-checked={chosen} disabled={busy} lang={code || undefined} onClick={() => void choose(code)} className="flex min-h-16 w-full items-center gap-4 py-2.5 text-left transition hover:text-accent disabled:opacity-55">
              <span className="min-w-0 flex-1">
                <span className="block text-lg font-semibold">{name}</span>
                {detail && <span className="block text-sm text-muted">{detail}</span>}
              </span>
              {chosen && <Check className="size-6 shrink-0 text-accent" aria-hidden />}
            </button>
          );
        })}
      </div>
    </Section>
  );
}
