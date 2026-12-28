"use client";

import { Download, Trash2 } from "lucide-react";
import { useState } from "react";
import { useToast } from "@/components/toast";
import { Button, buttonClass, Notice } from "@/components/ui";
import { api } from "@/lib/api";
import { NAME } from "@/lib/brand";
import { t } from "@/lib/i18n";
import { useStore } from "@/lib/store";
import { Section } from "./section";

/** The question itself comes up in a window on the computer, because this page is gone once the app is. */
export function RemovePage() {
  const { fail } = useToast();
  const { data: status } = useStore("status");
  const [busy, setBusy] = useState(false);
  const [asked, setAsked] = useState(false);
  const here = typeof window !== "undefined" && ["localhost", "127.0.0.1"].includes(window.location.hostname);

  async function ask() {
    setBusy(true);
    try {
      await api.askToRemove();
      setAsked(true);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section title={t("Remove {NAME}", { NAME })} intro={t("This takes {NAME} off the computer. You can keep your clothes and photos there, or delete them too.", { NAME })}>
      {status?.remover && (
        <div className="space-y-9">
          {status.remover === "byHand" ? (
            <p className="max-w-prose">{status.mac ? t("On the computer, click the hanger at the top of the screen and choose Remove {NAME}.", { NAME }) : t("On the computer, open Settings, then Apps, then Installed apps. Find {NAME} and choose Uninstall.", { NAME })}</p>
          ) : !here ? (
            <p className="max-w-prose">{status.mac ? t("On the computer, click the hanger at the top of the screen and choose Remove {NAME}.", { NAME }) : t("On the computer, right-click the hanger by the clock and choose Remove {NAME}.", { NAME })}</p>
          ) : (
            <div>
              <Button variant="primary" className="w-full sm:w-auto" busy={busy} icon={<Trash2 className="size-5" aria-hidden />} onClick={() => void ask()}>{t("Remove {NAME}", { NAME })}</Button>
              <div role="status" className="mt-4">{asked && <Notice tone="good">{t("A window opened on your computer. Finish there. If you don't see it, look behind this one.")}</Notice>}</div>
            </div>
          )}
          <div>
            <h2 className="text-2xl font-medium">{t("Save a copy first")}</h2>
            <p className="mt-2 mb-4 max-w-prose text-muted">{t("One file with everyone's clothes, photos and outfits. You can restore it later, even on another computer.")}</p>
            <a href="/api/backup" download className={buttonClass("secondary", "w-full sm:w-auto")}><Download className="size-5" aria-hidden /> {t("Download a backup")}</a>
          </div>
          <p className="max-w-prose text-sm text-muted">{t("If you added {NAME} to your phone, delete its icon there.", { NAME })}</p>
        </div>
      )}
      {status && !status.remover && <p className="max-w-prose">{t("To remove this copy, close {NAME} and delete its folder. Your clothes and photos are in that folder, so download a backup first if you want to keep them.", { NAME })}</p>}
    </Section>
  );
}
