"use client";

import { Copy, Download } from "lucide-react";
import { Button, buttonClass } from "@/components/ui";
import { useToast } from "@/components/toast";
import { DOWNLOAD_PAGE, NAME } from "@/lib/brand";
import { later, t } from "@/lib/i18n";
import { useStore } from "@/lib/store";
import { Section } from "./section";

const WARNING = later("Windows may show a blue warning because it doesn't recognize the app. They should choose More info, then Run anyway.");
const SEND = { get title() { return t("Send them the file"); }, get detail() { return t("Use Google Drive, OneDrive or a USB stick. Email often blocks this kind of file."); } };
const SETUP = [
  SEND,
  { get title() { return t("They open it on their Windows computer"); }, get detail() { return t(WARNING); } },
  { get title() { return t("They press Install"); }, get detail() { return t("This takes 5 to 10 minutes. After that, they open Hemline with the hanger icon on their desktop."); } },
];
const ZIP = [
  SEND,
  { get title() { return t("They unzip it on a Windows computer"); }, get detail() { return t("Right-click the file and choose Extract All."); } },
  { get title() { return t("They open start.bat"); }, get detail() { return `${t(WARNING)} ${t("The first time takes a few minutes while everything gets set up.")}`; } },
];

const LINK = [
  { get title() { return t("Send them the link"); }, get detail() { return t("In a message or an email."); } },
  { get title() { return t("They press the Download button for their computer"); }, get detail() { return t("There's one for Windows and one for Mac."); } },
  { get title() { return t("They follow the steps on that page"); }, get detail() { return t("Windows and Macs both show a warning for apps they don't recognize. The page explains what to press. The rest takes 5 to 10 minutes."); } },
];

export function SharePage() {
  const { notify, fail } = useToast();
  const { data: status } = useStore("status");
  return (
    <Section title={t("Give it to a friend")} intro={t("Share Hemline with someone who has their own computer. Their copy starts empty, without your clothes, photos, keys or settings.")}>
      {status?.mac ? (
        <Button variant="primary" className="w-full sm:w-auto" icon={<Copy className="size-5" aria-hidden />} onClick={() => navigator.clipboard ? void navigator.clipboard.writeText(DOWNLOAD_PAGE).then(() => notify(t("Link copied"))).catch(fail) : window.open(DOWNLOAD_PAGE, "_blank", "noopener")}>{t("Copy the link")}</Button>
      ) : <a href="/api/share" download className={buttonClass("primary", "w-full sm:w-auto")}><Download className="size-5" aria-hidden /> {t("Download {NAME}", { NAME })}</a>}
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
      <p className="mt-9 max-w-prose text-sm text-muted">{t("If you live together, you don't need this. Add them under People and password, and they can open Hemline on their phone.")}</p>
    </Section>
  );
}
