"use client";

import { Copy, Download } from "lucide-react";
import { Button, buttonClass } from "@/components/ui";
import { useToast } from "@/components/toast";
import { DOWNLOAD_PAGE, NAME } from "@/lib/brand";
import { useStore } from "@/lib/store";
import { Section } from "./section";

const WARNING = "Windows may show a blue warning because it doesn't recognize the app. They should choose More info, then Run anyway.";
const SEND = { title: "Send them the file", detail: "Use Google Drive, OneDrive or a USB stick. Email often blocks this kind of file." };
const SETUP = [
  SEND,
  { title: "They open it on their Windows computer", detail: WARNING },
  { title: "They press Install", detail: "This takes 5 to 10 minutes. After that, they open Hemline with the hanger icon on their desktop." },
];
const ZIP = [
  SEND,
  { title: "They unzip it on a Windows computer", detail: "Right-click the file and choose Extract All." },
  { title: "They open start.bat", detail: `${WARNING} The first time takes a few minutes while everything gets set up.` },
];

const LINK = [
  { title: "Send them the link", detail: "In a message or an email." },
  { title: "They press the Download button for their computer", detail: "There's one for Windows and one for Mac." },
  { title: "They follow the steps on that page", detail: "Windows and Macs both show a warning for apps they don't recognize. The page explains what to press. The rest takes 5 to 10 minutes." },
];

export function SharePage() {
  const { notify, fail } = useToast();
  const { data: status } = useStore("status");
  return (
    <Section title="Give it to a friend" intro="Share Hemline with someone who has their own computer. Their copy starts empty, without your clothes, photos, keys or settings.">
      {status?.mac ? (
        <Button variant="primary" className="w-full sm:w-auto" icon={<Copy className="size-5" aria-hidden />} onClick={() => navigator.clipboard ? void navigator.clipboard.writeText(DOWNLOAD_PAGE).then(() => notify("Link copied")).catch(fail) : window.open(DOWNLOAD_PAGE, "_blank", "noopener")}>Copy the link</Button>
      ) : <a href="/api/share" download className={buttonClass("primary", "w-full sm:w-auto")}><Download className="size-5" aria-hidden /> Download {NAME}</a>}
      {status && (
        <ol className="mt-9 max-w-prose space-y-5">
          {(status.mac ? LINK : status.hasSetupFile ? SETUP : ZIP).map(({ title, detail }, n) => (
            <li key={title} className="flex gap-4">
              <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-full bg-accent-soft font-semibold text-accent">{n + 1}</span>
              <span><span className="block text-lg font-semibold">{title}</span><span className="block text-muted">{detail}</span></span>
            </li>
          ))}
        </ol>
      )}
      <p className="mt-9 max-w-prose text-sm text-muted">If you live together, you don&apos;t need this. Add them under People and password, and they can open Hemline on their phone.</p>
    </Section>
  );
}
