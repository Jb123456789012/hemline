"use client";

import { Settled } from "@/components/screen";
import { PageTitle, Segmented } from "@/components/ui";
import { useKept } from "@/lib/store";
import { ComingUp } from "./coming-up";
import { Trips } from "./trips";
import { Worn } from "./worn";

type View = "ahead" | "trips" | "worn";

export function Planner() {
  const [view, setView] = useKept<View>("plan.view", "ahead");
  return (
    <>
      <PageTitle title="Plan">
        <Segmented
          label="Show"
          value={view}
          onChange={setView}
          className="w-full sm:w-auto"
          options={[{ value: "ahead", label: "Coming up" }, { value: "trips", label: "Trips" }, { value: "worn", label: "Worn" }]}
        />
      </PageTitle>
      <Settled key={view}>{view === "ahead" ? <ComingUp /> : view === "trips" ? <Trips /> : <Worn />}</Settled>
    </>
  );
}
