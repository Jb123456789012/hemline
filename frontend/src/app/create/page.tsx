import type { Metadata } from "next";
import { Suspense } from "react";
import { Screen } from "@/components/screen";
import { later } from "@/lib/i18n";
import { Mixer } from "./mixer";

export const metadata: Metadata = { title: later("Mix and match") };

export default function CreatePage() {
  return (
    <Screen>
      <Suspense>
        <Mixer />
      </Suspense>
    </Screen>
  );
}
