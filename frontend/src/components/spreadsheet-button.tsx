"use client";

import { FileSpreadsheet } from "lucide-react";
import { useState } from "react";
import { t } from "@/lib/i18n";
import { saveFile, shareFile } from "@/lib/share";
import { closetSpreadsheet } from "@/lib/spreadsheet";
import { useStore } from "@/lib/store";
import { useToast } from "./toast";
import { Button, Row } from "./ui";
import { useWardrobe } from "./wardrobe-gate";

/** Hands over the closet as a spreadsheet: through the share menu on a phone, and as a download on a computer. */
function useSpreadsheet() {
  const { data: items } = useStore("items");
  const session = useWardrobe()?.session;
  const { notify, fail } = useToast();
  const [busy, setBusy] = useState(false);

  async function save() {
    if (!items || busy) return;
    setBusy(true);
    try {
      const file = closetSpreadsheet(items, session && session.people.length > 1 ? session.person?.name : "");
      const result = window.matchMedia("(pointer: coarse)").matches ? await shareFile(file, t("My closet")) : saveFile(file);
      if (result === "saved") notify(t("Spreadsheet saved to your downloads"));
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  }
  return { ready: Boolean(items?.length), busy, save };
}

export function SpreadsheetRow() {
  const { ready, busy, save } = useSpreadsheet();
  if (!ready) return null;
  return <Row icon={FileSpreadsheet} title={t("Closet spreadsheet")} detail={t("A list of your clothes for Excel, Numbers or Google Sheets")} busy={busy} onClick={() => void save()} />;
}

export function SpreadsheetButton({ className = "" }: { className?: string }) {
  const { ready, busy, save } = useSpreadsheet();
  if (!ready) return null;
  return <Button className={className} busy={busy} icon={<FileSpreadsheet className="size-4" aria-hidden />} onClick={() => void save()}>{t("Get a spreadsheet")}</Button>;
}
