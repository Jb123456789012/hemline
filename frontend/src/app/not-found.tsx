"use client";

import Link from "next/link";
import { PageTitle } from "@/components/ui";
import { t } from "@/lib/i18n";

export default function NotFound() {
  return (
    <>
      <PageTitle title={t("This page doesn't exist")} />
      <Link href="/" className="inline-flex min-h-12 items-center rounded-full bg-accent px-6 font-semibold text-accent-ink">{t("Back to today")}</Link>
    </>
  );
}
