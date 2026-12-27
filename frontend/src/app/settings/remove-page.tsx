"use client";

import { Download, Trash2 } from "lucide-react";
import { useState } from "react";
import { useToast } from "@/components/toast";
import { Button, buttonClass, Notice } from "@/components/ui";
import { api } from "@/lib/api";
import { NAME } from "@/lib/brand";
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
    <Section title={`Remove ${NAME}`} intro={`This takes ${NAME} off the computer. You choose whether your clothes and photos stay there, in case you come back.`}>
      {status?.remover && (
        <div className="space-y-9">
          {status.remover === "byHand" ? (
            <p className="max-w-prose">{status.mac ? `On the computer, click the hanger at the top of the screen and choose Remove ${NAME}.` : `On the computer, open Settings, then Apps, then Installed apps. Find ${NAME} and choose Uninstall.`}</p>
          ) : !here ? (
            <p className="max-w-prose">{status.mac ? `On the computer, click the hanger at the top of the screen and choose Remove ${NAME}.` : `On the computer, right-click the hanger by the clock and choose Remove ${NAME}.`}</p>
          ) : (
            <div>
              <Button variant="primary" className="w-full sm:w-auto" busy={busy} icon={<Trash2 className="size-5" aria-hidden />} onClick={() => void ask()}>Remove {NAME}</Button>
              <div role="status" className="mt-4">{asked && <Notice tone="good">A window has opened with the last question. If you don&apos;t see it, look behind this one.</Notice>}</div>
            </div>
          )}
          <div>
            <h2 className="text-2xl font-medium">Keep a copy</h2>
            <p className="mt-2 mb-4 max-w-prose text-muted">One file with everyone&apos;s clothes, photos and looks. You can bring it back later, also on another computer.</p>
            <a href="/api/backup" download className={buttonClass("secondary", "w-full sm:w-auto")}><Download className="size-5" aria-hidden /> Download a backup</a>
          </div>
          <p className="max-w-prose text-sm text-muted">If {NAME} has an icon on your phone, delete it there like any other app.</p>
        </div>
      )}
      {status && !status.remover && <p className="max-w-prose">This copy runs from its own folder. Close {NAME}, then delete that folder. Your clothes and photos are in it, so download a backup first if you want to keep them.</p>}
    </Section>
  );
}
