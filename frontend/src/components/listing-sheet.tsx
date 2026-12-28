"use client";

import { Copy, ExternalLink, Share } from "lucide-react";
import { useRef, useState, type ReactNode, type RefObject } from "react";
import { api } from "@/lib/api";
import { warningFor } from "@/lib/condition";
import { t } from "@/lib/i18n";
import { listingText, listingTitle, MARKETS, startPrice } from "@/lib/listing";
import { currencyCode } from "@/lib/looks";
import { saveFile, shareFiles } from "@/lib/share";
import { putItem } from "@/lib/store";
import type { Item } from "@/lib/types";
import { range, valueOf } from "@/lib/value";
import { Picture } from "./picture";
import { useToast } from "./toast";
import { Button, buttonClass, Field, inputClass, Sheet } from "./ui";

/** Everything a marketplace asks for, ready to copy. Hemline doesn't post anything itself. */
export function ListingSheet({ item, onClose }: { item: Item; onClose: () => void }) {
  const { notify, fail } = useToast();
  const [title, setTitle] = useState(() => listingTitle(item));
  const [text, setText] = useState(() => listingText(item));
  const [price, setPrice] = useState(() => String(startPrice(item) || ""));
  const pictures = item.isBasic ? [] : [
    { name: t("On white"), url: `/api/items/${item.id}/listing.jpg?of=${encodeURIComponent(item.cutoutUrl)}` },
    ...(item.backReady ? [{ name: t("The back"), url: `/api/items/${item.id}/listing.jpg?side=back&of=${encodeURIComponent(item.backUrl)}` }] : []),
    { name: t("Your original photo"), url: item.imageUrl },
  ];
  const [chosen, setChosen] = useState<string[]>(pictures.slice(0, item.backReady ? 2 : 1).map((picture) => picture.url));
  const [busy, setBusy] = useState(false);
  const titleBox = useRef<HTMLInputElement>(null);
  const textBox = useRef<HTMLTextAreaElement>(null);
  const value = valueOf(item);

  /** Phones only allow the modern way on a secure address, so there's the old way too. */
  async function copy(box: RefObject<HTMLInputElement | HTMLTextAreaElement | null>, what: string) {
    const field = box.current;
    if (!field) return;
    try {
      await navigator.clipboard.writeText(field.value);
    } catch {
      field.focus();
      field.setSelectionRange(0, field.value.length);
      if (!document.execCommand("copy")) return notify(t("Press and hold the text to copy it"));
    }
    notify(t("{what} copied", { what }));
  }

  async function savePrice() {
    const asking = Number(price.replace(",", ".")) || 0;
    if (asking === item.asking) return;
    try {
      putItem(await api.planToLeave(item.id, "sell", asking));
    } catch (error) {
      fail(error);
    }
  }

  async function handOver() {
    setBusy(true);
    try {
      const name = title.replace(/[^\p{L}\p{N} -]/gu, "").trim() || t("Item");
      const files = await Promise.all(chosen.map(async (url, n) => {
        const answer = await fetch(url);
        if (!answer.ok) throw new Error(t("The photo couldn't be loaded. Try again."));
        return new File([await answer.blob()], `${name} ${n + 1}.jpg`, { type: "image/jpeg" });
      }));
      const touch = window.matchMedia("(pointer: coarse)").matches;
      if (!touch) files.forEach(saveFile);
      const result = touch ? await shareFiles(files, title) : "saved";
      if (result === "saved") notify(files.length === 1 ? t("Photo saved to your downloads") : t("Photos saved to your downloads"));
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet title={t("Your listing")} onClose={() => { void savePrice(); onClose(); }}>
      <p className="text-muted">{t("Check the text, then copy it to where you want to sell. Hemline doesn't post anything for you.")}</p>
      <div className="mt-5 space-y-5">
        <Copyable label={t("Title")} onCopy={() => void copy(titleBox, t("Title"))}>
          <input ref={titleBox} aria-label={t("Title")} className={inputClass} value={title} onChange={(event) => setTitle(event.target.value)} />
        </Copyable>
        <Copyable label={t("Description")} onCopy={() => void copy(textBox, t("Description"))}>
          <textarea ref={textBox} aria-label={t("Description")} rows={6} className={`${inputClass} py-3 leading-relaxed`} value={text} onChange={(event) => setText(event.target.value)} />
        </Copyable>
        <p className="text-sm text-muted">{t("Buyers often ask for measurements. Lay it flat and add the width from armpit to armpit and the length, or the waist and inseam.")}</p>
        <Field label={currencyCode() ? t("Price ({currency})", { currency: currencyCode() }) : t("Price")} hint={value ? `${value.by === "you" ? t("You said it's worth {amount}.", { amount: range(value) }) : t("A rough guess for this one used is {amount}.", { amount: range(value) })} ${t("Look at what similar ones sold for before you decide.")}` : t("Look at what similar ones sold for before you decide.")}>
          <input className={inputClass} inputMode="decimal" maxLength={9} value={price} onChange={(event) => setPrice(event.target.value.replace(/[^\d.,]/g, ""))} onBlur={() => void savePrice()} />
        </Field>
        <div>
          <p className="mb-1.5 text-sm font-medium">{t("Photos")}</p>
          {pictures.length === 0 ? <p className="text-sm text-muted">{t("This item only has a drawing. Take photos of the real one for your listing.")}</p> : (
            <>
              <ul className="grid grid-cols-2 gap-3">
                {pictures.map(({ name, url }) => {
                  const on = chosen.includes(url);
                  return (
                    <li key={url}>
                      <button type="button" aria-pressed={on} onClick={() => setChosen(on ? chosen.filter((u) => u !== url) : [...chosen, url])} className={`block w-full overflow-hidden rounded-2xl border-2 text-left transition ${on ? "border-accent" : "border-line opacity-60"}`}>
                        <Picture src={url} alt="" className="aspect-square w-full bg-white object-contain" />
                        <span className="block px-3 py-2 text-sm font-medium">{name}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              <p className="mt-2 text-sm text-muted">{item.backReady
                ? item.flaws.some((flaw) => flaw.state === "open") ? t("The original shows the room behind it. Add photos of the label and each flaw.") : t("The original shows the room behind it. Add photos of the label and any flaws.")
                : item.flaws.some((flaw) => flaw.state === "open") ? t("The original shows the room behind it. Add photos of the back, the label and each flaw.") : t("The original shows the room behind it. Add photos of the back, the label and any flaws.")}</p>
              <Button className="mt-3" busy={busy} disabled={chosen.length === 0} icon={<Share className="size-4" aria-hidden />} onClick={() => void handOver()}>{chosen.length > 1 ? t("Save or share photos") : t("Save or share photo")}</Button>
            </>
          )}
        </div>
        {warningFor(item) && <p className="text-sm text-muted">{warningFor(item)}</p>}
        <div>
          <p className="mb-2 text-sm font-medium">{t("Start a listing on")}</p>
          <div className="flex flex-wrap gap-2">
            {MARKETS.map(({ name, url }) => <a key={name} href={url} target="_blank" rel="noopener noreferrer" className={buttonClass("secondary", "px-4")}>{name}<ExternalLink className="size-4" aria-hidden /></a>)}
          </div>
        </div>
      </div>
    </Sheet>
  );
}

function Copyable({ label, onCopy, children }: { label: string; onCopy: () => void; children: ReactNode }) {
  return (
    <div>
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium" aria-hidden>{label}</span>
        <Button variant="quiet" className="-mr-3 min-h-11 px-3" aria-label={t("Copy {label}", { label: label.toLowerCase() })} icon={<Copy className="size-4" aria-hidden />} onClick={onCopy}>{t("Copy")}</Button>
      </div>
      {children}
    </div>
  );
}
