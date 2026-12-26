import type { Metadata } from "next";
import { Screen } from "@/components/screen";
import { Planner } from "./planner";

export const metadata: Metadata = { title: "Plan" };

export default function PlanPage() {
  return (
    <Screen>
      <Planner />
    </Screen>
  );
}
