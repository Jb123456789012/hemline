"use client";

import { Copy, Download } from "lucide-react";
import { Button, buttonClass } from "@/components/ui";
import { useToast } from "@/components/toast";
import { DOWNLOAD_PAGE, NAME } from "@/lib/brand";
import { useStore } from "@/lib/store";
import { Section } from "./section";

const WARNING = "Windows doesn't know the app, so it may show a blue warning. They choose More info, then Run anyway.";
const SEND = { title: "Send them the file", detail: "Through Google Drive, OneDrive or a USB stick. Email often blocks it, because it's a program." };
const SETUP = [
  SEND,
  { title: "They open it on their Windows PC", detail: WARNING },
  { title: "They press Install", detail: "It gets everything it needs by itself, which takes 5 to 10 minutes. Then there's a hanger on their desktop to open the app with." },
];
const ZIP = [
  SEND,
  { title: "They unzip it on a Windows PC", detail: "Right-click the file and choose Extract All." },
  { title: "They open start.bat", detail: `${WARNING} The first start sets everything up, which takes a few minutes.` },
];

const LINK = [
  { title: "Send them the link", detail: "In a message or an email." },
  { title: "They press the Download button for their computer", detail: "There's one for Windows and one for Mac." },
  { title: "They follow the steps on that page", detail: "Windows and Macs both warn about apps they don't know, and the page shows what to press. The rest goes by itself, in 5 to 10 minutes." },
];

export function SharePage() {
  const { notify, fail } = useToast();
  const { data: status } = useStore("status");
  return (
    <Section title="Give it to a friend" intro="A copy of the app for someone with their own computer. It starts empty: none of your clothes, photos, keys or settings are in it.">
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
      <p className="mt-9 max-w-prose text-sm text-muted">Someone in your own home doesn&apos;t need this. Add them under People, and they open the app on their phone.</p>
    </Section>
  );
}
