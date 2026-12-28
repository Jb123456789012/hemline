"use client";

import { Camera, Check, Plus, ScanSearch, Tag, X } from "lucide-react";
import { useRef, useState } from "react";
import { api } from "@/lib/api";
import { type Advice, adviceFor, CONDITIONS, fixFor, FLAWS, flawText, LEAVING, openFlaws, warningFor } from "@/lib/condition";
import { onDay } from "@/lib/format";
import { plural, t } from "@/lib/i18n";
import { putItem, useStore } from "@/lib/store";
import type { Flaw, FlawKind, Item, Leaving } from "@/lib/types";
import { ListingSheet } from "./listing-sheet";
import { useToast } from "./toast";
import { Button, Fold, inputClass, Pill, Segmented } from "./ui";

const WAYS = ["sell", "donate", "recycle"] as const;

/** Whether the advice is to let it go, which belongs with the buttons for that. */
const isLeaving = (advice: Advice) => advice.action !== "fix" && advice.action !== "wear";

/** Changes the item, and keeps track of which change is on its way. */
function useChange<Kind extends string>() {
  const { fail } = useToast();
  const [busy, setBusy] = useState<Kind | null>(null);
  async function run(kind: Kind, action: () => Promise<Item>): Promise<Item | null> {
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
  return { busy, run };
}

function useAdvice(item: Item) {
  const { data: buying } = useStore("buying");
  return item.leaving ? null : adviceFor(item, buying?.plenty);
}

function AdviceBox({ advice }: { advice: Advice }) {
  return (
    <div className="rounded-2xl bg-accent-soft px-4 py-3">
      <p className="font-semibold">{advice.title}</p>
      <p className="mt-0.5 text-sm">{advice.why}</p>
    </div>
  );
}

/** Stains and damage on an item, and what to do about them. */
export function ItemCondition({ item }: { item: Item }) {
  const { notify } = useToast();
  const { data: status } = useStore("status");
  const { busy, run } = useChange<"check" | "spot" | "flaws">();
  const [adding, setAdding] = useState(false);
  const spot = useRef<HTMLInputElement>(null);
  const flaws = openFlaws(item);
  const advice = useAdvice(item);
  const found = flaws.length > 1 ? plural(flaws.length, "{n} flaw", "{n} flaws") : flaws[0] ? flawText(flaws[0]) : item.checkedOn ? t("No stains or damage found") : item.condition ? "" : t("Not checked yet");

  async function look(photo?: File) {
    const next = await run(photo ? "spot" : "check", () => api.checkCondition(item.id, photo));
    if (!next) return;
    const more = openFlaws(next).length - flaws.length;
    if (photo) notify(more > 0 ? t("Added what the AI helper saw") : t("Nothing new found in that photo"));
    else if (openFlaws(next).length === 0) notify(t("No stains or damage found in this photo"));
  }
  const settle = (flaw: Flaw, state: Flaw["state"]) => void run("flaws", () => api.writeFlaws(item.id, item.flaws.map((f) => (f === flaw ? { ...f, state } : f))));

  return (
    <Fold group="item" title={item.condition ? t("Condition: {condition}", { condition: CONDITIONS[item.condition].toLowerCase() }) : t("Condition")} detail={found}>
      {flaws.length === 0 && (
        <p className="text-sm text-muted">{item.checkedOn ? t("No stains or damage found in the photo {checkedOn}. Small spots can be hard to see, so have a look yourself too.", { checkedOn: onDay(item.checkedOn) }) : t("Not checked for stains and damage yet.")}</p>
      )}
      {flaws.length > 0 && (
        <ul className="space-y-4">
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
      {advice && !isLeaving(advice) && <div className="mt-3"><AdviceBox advice={advice} /></div>}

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
    </Fold>
  );
}

/** The way out of the closet: a list of what to sell, donate or recycle. */
export function ItemLeaving({ item }: { item: Item }) {
  const { busy, run } = useChange<"leave">();
  const [listing, setListing] = useState(false);
  const advice = useAdvice(item);
  const letGo = advice && isLeaving(advice) ? advice : null;
  const warning = warningFor(item);
  const leave = async (leaving: Leaving) => {
    const next = await run("leave", () => api.planToLeave(item.id, leaving));
    if (next?.leaving === "sell") setListing(true);
  };
  return (
    <Fold group="item" title={t("Done with it?")} detail={item.leaving ? LEAVING[item.leaving].list : letGo?.title ?? t("Sell, donate or recycle it")}>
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
          {letGo && <div className="mb-3"><AdviceBox advice={letGo} /></div>}
          <div className="flex flex-wrap gap-2">
            {WAYS.map((value) => <Button key={value} variant={letGo?.action === value ? "primary" : "secondary"} className="flex-1 px-3" disabled={busy !== null} onClick={() => void leave(value)}>{LEAVING[value].button}</Button>)}
          </div>
        </>
      )}
      {listing && <ListingSheet item={item} onClose={() => setListing(false)} />}
    </Fold>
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
