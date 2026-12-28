"use client";

import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { addTransitionType, startTransition, useCallback, useLayoutEffect, useState, type ReactNode } from "react";
import { useToast } from "@/components/toast";
import { BackButton, Loading } from "@/components/ui";
import { api } from "@/lib/api";
import { cameFrom, visit } from "@/lib/came-from";
import { t } from "@/lib/i18n";
import { put, refresh, useStore } from "@/lib/store";
import type { Settings, SettingsPatch } from "@/lib/types";

export interface CardProps {
  settings: Settings;
  onSettings: (settings: Settings) => void;
  /** Saves a change and returns whether it worked. */
  save: (patch: SettingsPatch) => Promise<boolean>;
}

/** Back to You, or to the screen that led straight to this page. */
export function WayBack({ className = "" }: { className?: string }) {
  const path = usePathname();
  const router = useRouter();
  const [from, setFrom] = useState<string | null>(null);
  useLayoutEffect(() => {
    visit(path);
    setFrom(cameFrom());
  }, [path]);
  const look = `max-md:-mt-2 ${className}`;
  if (from) return <BackButton label={from} className={look} onClick={() => startTransition(() => { addTransitionType("back"); router.back(); })} />;
  return (
    <Link href="/settings" transitionTypes={["back"]} className={`-ml-2 inline-flex min-h-11 items-center gap-1 pr-3 font-semibold text-accent ${look}`}>
      <ChevronLeft className="size-5" aria-hidden /> {t("You")}
    </Link>
  );
}

/** One subject on its own page, with the way back above it. */
export function Section({ title, intro, children }: { title: string; intro?: ReactNode; children: ReactNode }) {
  return (
    <div className="mx-auto max-w-3xl">
      <WayBack />
      <h1 className="mt-1 text-[2.75rem] leading-[1.05] font-medium md:text-6xl">{title}</h1>
      {intro && <p className="mt-3 max-w-prose text-muted">{intro}</p>}
      <div className="mt-6">{children}</div>
    </div>
  );
}

/** Loads the settings for a page and saves what it changes. */
export function WithSettings({ children }: { children: (props: CardProps) => ReactNode }) {
  const { fail } = useToast();
  const { data: settings, error } = useStore("settings");

  const onSettings = useCallback((next: Settings) => {
    put("settings", next);
    void refresh("status");
  }, []);
  const save = useCallback(
    async (patch: SettingsPatch) => {
      try {
        onSettings(await api.updateSettings(patch));
        return true;
      } catch (e) {
        fail(e);
        return false;
      }
    },
    [fail, onSettings],
  );

  return settings ? children({ settings, onSettings, save }) : <Loading error={error} />;
}
