"use client";

import { Download, FileUp } from "lucide-react";
import { useRef, useState, type ChangeEvent } from "react";
import { Button, buttonClass, Notice, Sheet } from "@/components/ui";
import { api, errorText } from "@/lib/api";
import { rich, t } from "@/lib/i18n";
import { Section } from "./section";

export function BackupPage() {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [sent, setSent] = useState<number | null>(null); // null until the restore starts, 1 when all of it is on the PC
  const busy = sent !== null;
  const [error, setError] = useState<string | null>(null);

  function choose(event: ChangeEvent<HTMLInputElement>) {
    setError(null);
    setFile(event.target.files?.[0] ?? null);
    event.target.value = "";
  }

  async function restore() {
    if (!file) return;
    setSent(0);
    setError(null);
    try {
      await api.restoreBackup(file, setSent);
      window.location.assign("/"); // from the start, since everything on screen is from before
    } catch (e) {
      setError(errorText(e));
      setSent(null);
    }
  }

  return (
    <Section title={t("Backup")} intro={t("Save everyone's clothes, photos, outfits, plans and trips in one file. Keep it on another drive, or use it to move to a new computer.")}>
      <div className="space-y-9">
        <div>
          <a href="/api/backup" download className={buttonClass("primary", "w-full sm:w-auto")}><Download className="size-5" aria-hidden /> {t("Download a backup")}</a>
          <p className="mt-3 max-w-prose text-sm text-muted">{t("The file has personal photos in it, so keep it somewhere private. It doesn't include AI keys or the shared password.")}</p>
        </div>
        <div>
          <h2 className="text-2xl font-medium">{t("Restore a backup")}</h2>
          <p className="mt-2 mb-4 max-w-prose text-muted">{t("This replaces everything in Hemline with what's in the file.")}</p>
          <input ref={input} type="file" accept=".zip,application/zip" hidden onChange={choose} />
          <Button icon={<FileUp className="size-5" aria-hidden />} onClick={() => input.current?.click()}>{t("Choose a backup")}</Button>
        </div>
      </div>
      {file && (
        <Sheet title={t("Replace everything?")} onClose={() => !busy && setFile(null)}>
          <p className="break-words">{rich("This replaces every person, item and outfit with what's in {file}. You'll lose anything you added after that backup.", { file: <span className="font-semibold">{file.name}</span> })}</p>
          {error && <div role="alert" className="mt-4"><Notice tone="bad">{error}</Notice></div>}
          <div className="mt-6 flex flex-col gap-2.5 sm:flex-row">
            <Button variant="danger" busy={busy} onClick={() => void restore()}>{sent === null ? t("Replace everything") : sent < 1 ? t("Copying, {percent}%", { percent: Math.floor(sent * 100) }) : t("Restoring. Keep this page open")}</Button>
            <Button variant="quiet" disabled={busy} onClick={() => setFile(null)}>{t("Cancel")}</Button>
          </div>
        </Sheet>
      )}
    </Section>
  );
}
