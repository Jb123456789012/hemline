"use client";

import { Settled } from "@/components/screen";
import { PageTitle, Segmented } from "@/components/ui";
import { t } from "@/lib/i18n";
import { useKept } from "@/lib/store";
import { ComingUp } from "./coming-up";
import { Trips } from "./trips";
import { Worn } from "./worn";

type View = "ahead" | "trips" | "worn";

export function Planner() {
  const [view, setView] = useKept<View>("plan.view", "ahead");
  return (
    <>
      <PageTitle title={t("Plan")}>
        <Segmented
          label={t("Show")}
          value={view}
          onChange={setView}
          className="w-full sm:w-auto"
          options={[{ value: "ahead", label: t("Coming up") }, { value: "trips", label: t("Trips") }, { value: "worn", label: t("Worn|days in the past") }]}
        />
      </PageTitle>
      <Settled key={view}>{view === "ahead" ? <ComingUp /> : view === "trips" ? <Trips /> : <Worn />}</Settled>
    </>
  );
}
