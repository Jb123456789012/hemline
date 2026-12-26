import Link from "next/link";
import { PageTitle } from "@/components/ui";

export default function NotFound() {
  return (
    <>
      <PageTitle title="This page doesn't exist" />
      <Link href="/" className="inline-flex min-h-12 items-center rounded-full bg-accent px-6 font-semibold text-accent-ink">Back to today</Link>
    </>
  );
}
