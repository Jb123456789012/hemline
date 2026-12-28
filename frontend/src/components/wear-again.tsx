"use client";

import { CalendarPlus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { api } from "@/lib/api";
import { idleDays, notWorn, YEAR } from "@/lib/condition";
import { daysUntil, itOrThem, onDay, sentenceCase, shortDate } from "@/lib/format";
import { t } from "@/lib/i18n";
import { put, reload } from "@/lib/store";
import type { Again } from "@/lib/types";
import { small } from "@/lib/words";
import { cloth, colorName, lookColor } from "./garment";
import { FlatLay } from "./outfit-card";
import { useToast } from "./toast";
import { Button, buttonClass } from "./ui";

/** Something they forgot about, or an outfit they loved, ready to plan for the next free day. */
export function WearAgain({ again, className = "" }: { again: Again; className?: string }) {
  const { notify, fail } = useToast();
  const [busy, setBusy] = useState(false);
  const item = again.items.find((one) => one.id === again.itemId);
  const day = onDay(again.day);
  const long = item !== undefined && idleDays(item) >= YEAR;

  async function plan() {
    setBusy(true);
    try {
      const planned = await api.answerAgain(again, true);
      put("again", null);
      await reload("plan");
      notify(t("Planned for {day}", { day }), planned ? { label: t("Undo"), run: () => void api.unplanLook(planned.id).then(() => reload("plan")).catch(fail) } : undefined);
    } catch (error) {
      fail(error);
      setBusy(false);
    }
  }

  function notNow() {
    put("again", null);
    api.answerAgain(again, false).then(() => notify(t("Got it. You won't see this one for a month")), fail);
  }

  return (
    <section aria-label={t("Wear it again")} className={`rounded-[1.75rem] bg-panel p-4 sm:p-5 ${className}`}>
      <div className="flex gap-4 sm:gap-6">
        <span className="stage relative block h-48 w-36 shrink-0 overflow-hidden rounded-2xl sm:h-56 sm:w-44" style={cloth(lookColor(again))}><FlatLay outfit={{ id: 0, items: again.items }} still /></span>
        <div className="flex min-w-0 flex-1 flex-col justify-center">
          <h2 className="text-2xl leading-tight font-medium text-balance">
            {item ? t("You haven't worn your {item} {since}", { item: colorName(item), since: notWorn(item), your: small(item.subCategory).your, it: itOrThem(item) }) : again.lovedDay && daysUntil(again.lovedDay) < -1 ? t("You loved this outfit on {date}", { date: shortDate(again.lovedDay) }) : t("You loved this outfit {day}", { day: again.lovedDay ? onDay(again.lovedDay) : "" })}
          </h2>
          <p className="mt-2 text-muted">{item ? t("Here's an outfit with {it} for {day}.", { it: itOrThem(item), day }) : t("{day} would be a good day to wear it again.", { day: sentenceCase(day) })}</p>
        </div>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button variant="primary" className="flex-1 px-4 sm:flex-none" busy={busy} icon={<CalendarPlus className="size-4" aria-hidden />} onClick={() => void plan()}>{t("Plan for {day}", { day })}</Button>
        <Button className="px-4" disabled={busy} onClick={notNow}>{t("Not now")}</Button>
        {long && <Link href="/settings/clearout" transitionTypes={["forward"]} className={buttonClass("quiet", "px-4 max-sm:w-full")}>{t("Sell or donate {it}", { it: itOrThem(item) })}</Link>}
      </div>
    </section>
  );
}
