"use client";

import { Camera, Check, HandHeart, Plus, Recycle, ScanSearch, Tag, X, type LucideIcon } from "lucide-react";
import { useRef, useState } from "react";
import { api } from "@/lib/api";
import { adviceFor, CONDITIONS, fixFor, FLAWS, flawText, LEAVING, openFlaws, warningFor } from "@/lib/condition";
import { onDay } from "@/lib/format";
import { t } from "@/lib/i18n";
import { putItem, useStore } from "@/lib/store";
import type { Flaw, FlawKind, Item, Leaving } from "@/lib/types";
import { ListingSheet } from "./listing-sheet";
import { useToast } from "./toast";
import { Button, inputClass, Pill, Segmented } from "./ui";

const WAYS: { value: Exclude<Leaving, "">; icon: LucideIcon }[] = [{ value: "sell", icon: Tag }, { value: "donate", icon: HandHeart }, { value: "recycle", icon: Recycle }];

/** Stains and damage on an item, what to do about them, and the way out of the closet. */
export function ItemCondition({ item }: { item: Item }) {
  const { fail, notify } = useToast();
  const { data: status } = useStore("status");
  const [busy, setBusy] = useState<"check" | "spot" | "flaws" | "leave" | null>(null);
  const [adding, setAdding] = useState(false);
  const [listing, setListing] = useState(false);
  const spot = useRef<HTMLInputElement>(null);
  const flaws = openFlaws(item);
  const { data: buying } = useStore("buying");
  const advice = item.leaving ? null : adviceFor(item, buying?.plenty);
  const warning = warningFor(item);

  async function run(kind: NonNullable<typeof busy>, action: () => Promise<Item>): Promise<Item | null> {
    setBusy(kind);
    try {
      const next = await action();
      putItem(next);
      return next;
    } catch (error) {
      fail(error);
      return null;
    } finally {
      setBusy(null);
    }
  }

  async function look(photo?: File) {
    const next = await run(photo ? "spot" : "check", () => api.checkCondition(item.id, photo));
    if (!next) return;
    const more = openFlaws(next).length - flaws.length;
    if (photo) notify(more > 0 ? t("Added what the AI helper saw") : t("Nothing new found in that photo"));
    else if (openFlaws(next).length === 0) notify(t("No stains or damage found in this photo"));
  }
  const settle = (flaw: Flaw, state: Flaw["state"]) => void run("flaws", () => api.writeFlaws(item.id, item.flaws.map((f) => (f === flaw ? { ...f, state } : f))));
  const leave = async (leaving: Leaving) => {
    const next = await run("leave", () => api.planToLeave(item.id, leaving));
    if (next?.leaving === "sell") setListing(true);
  };

  return (
    <section aria-label={t("Condition")} className="mt-6 rounded-3xl bg-panel p-5">
      <h3 className="text-xl font-medium">{item.condition ? t("Condition: {condition}", { condition: CONDITIONS[item.condition].toLowerCase() }) : t("Condition")}</h3>
      {flaws.length === 0 && (
        <p className="mt-1.5 text-sm text-muted">{item.checkedOn ? t("No stains or damage found in the photo {checkedOn}. Small spots can be hard to see, so have a look yourself too.", { checkedOn: onDay(item.checkedOn) }) : t("Not checked for stains and damage yet.")}</p>
      )}
      {flaws.length > 0 && (
        <ul className="mt-3 space-y-4">
          {flaws.map((flaw, n) => (
            <li key={`${flaw.kind}-${flaw.where}-${n}`}>
              <p className="font-semibold">{flawText(flaw)}</p>
              <p className="mt-0.5 text-sm leading-snug text-muted">{fixFor(item, flaw)}</p>
              <div className="-ml-3.5 flex flex-wrap">
                <Button variant="quiet" className="min-h-11 px-3.5" disabled={busy !== null} icon={<Check className="size-4" aria-hidden />} onClick={() => settle(flaw, "fixed")}>{t("Fixed")}</Button>
                <Button variant="quiet" className="min-h-11 px-3.5" disabled={busy !== null} icon={<X className="size-4" aria-hidden />} onClick={() => settle(flaw, "wrong")}>{t("Not a flaw")}</Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {advice && (
        <div className="mt-3 rounded-2xl bg-accent-soft px-4 py-3">
          <p className="font-semibold">{advice.title}</p>
          <p className="mt-0.5 text-sm">{advice.why}</p>
        </div>
      )}

      {adding ? (
        <AddFlaw busy={busy === "flaws"} onCancel={() => setAdding(false)} onAdd={async (flaw) => { if (await run("flaws", () => api.writeFlaws(item.id, [...item.flaws, flaw]))) setAdding(false); }} />
      ) : (
        <div className="mt-4 flex flex-wrap gap-2">
          {status?.aiReady && !item.isBasic && <Button className="px-4" busy={busy === "check"} disabled={busy !== null} icon={<ScanSearch className="size-4" aria-hidden />} onClick={() => void look()}>{busy === "check" ? t("Checking") : item.checkedOn ? t("Check again") : t("Check the photo")}</Button>}
          {status?.aiReady && <Button className="px-4" busy={busy === "spot"} disabled={busy !== null} icon={<Camera className="size-4" aria-hidden />} onClick={() => spot.current?.click()}>{busy === "spot" ? t("Checking") : t("Photo of a spot")}</Button>}
          <Button className="px-4" disabled={busy !== null || item.flaws.length >= 20} icon={<Plus className="size-4" aria-hidden />} onClick={() => setAdding(true)}>{t("Add a flaw")}</Button>
        </div>
      )}
      <input ref={spot} type="file" accept="image/*" hidden onChange={(event) => { const photo = event.target.files?.[0]; event.target.value = ""; if (photo) void look(photo); }} />

      <div className="mt-5 border-t border-line pt-4">
        {item.leaving ? (
          <>
            <p className="font-semibold">{LEAVING[item.leaving].list}</p>
            <p className="mt-0.5 text-sm text-muted">{t("It's left out of new outfits. You can find it under You > Clear out.")} {warning}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {item.leaving === "sell" && <Button variant="primary" className="px-4" icon={<Tag className="size-4" aria-hidden />} onClick={() => setListing(true)}>{t("Listing")}</Button>}
              <Button className="px-4" busy={busy === "leave"} onClick={() => void leave("")}>{t("Keep it after all")}</Button>
            </div>
          </>
        ) : (
          <>
            <p className="font-semibold">{t("Done with it?")}</p>
            <div className="mt-2.5 flex flex-wrap gap-2">
              {WAYS.map(({ value, icon: Icon }) => <Button key={value} variant={advice?.action === value ? "primary" : "secondary"} className="px-4" disabled={busy !== null} icon={<Icon className="size-4" aria-hidden />} onClick={() => void leave(value)}>{LEAVING[value].button}</Button>)}
            </div>
          </>
        )}
      </div>
      {listing && <ListingSheet item={item} onClose={() => setListing(false)} />}
    </section>
  );
}

function AddFlaw({ busy, onAdd, onCancel }: { busy: boolean; onAdd: (flaw: Flaw) => void; onCancel: () => void }) {
  const [kind, setKind] = useState<FlawKind>("stain");
  const [size, setSize] = useState<Flaw["size"]>("small");
  const [where, setWhere] = useState("");
  return (
    <div className="mt-4 space-y-4">
      <div role="group" aria-label={t("What is wrong")} className="flex flex-wrap gap-2">
        {(Object.keys(FLAWS) as FlawKind[]).map((option) => <Pill key={option} selected={kind === option} onClick={() => setKind(option)}>{FLAWS[option]}</Pill>)}
      </div>
      <Segmented label={t("Size|of a flaw")} value={size} onChange={setSize} options={[{ value: "small", label: t("Small") }, { value: "large", label: t("Large") }]} />
      <input className={inputClass} aria-label={t("Where it is")} placeholder={t("Where? For example, left cuff")} maxLength={80} value={where} onChange={(event) => setWhere(event.target.value)} />
      <div className="flex gap-2">
        <Button variant="primary" busy={busy} onClick={() => onAdd({ kind, size, where: where.trim(), by: "you", state: "open" })}>{t("Add")}</Button>
        <Button variant="quiet" onClick={onCancel}>{t("Cancel")}</Button>
      </div>
    </div>
  );
}
