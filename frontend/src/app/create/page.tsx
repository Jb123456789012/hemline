import type { Metadata } from "next";
import { Suspense } from "react";
import { Screen } from "@/components/screen";
import { Mixer } from "./mixer";

export const metadata: Metadata = { title: "Mix and match" };

export default function CreatePage() {
  return (
    <Screen>
      <Suspense>
        <Mixer />
      </Suspense>
    </Screen>
  );
}
