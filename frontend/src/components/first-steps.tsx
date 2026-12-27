"use client";

import { Camera, Check, Compass, Heart, MapPin, Shirt, Sparkles, UserRound, X, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { useToast } from "@/components/toast";
import { Button, buttonClass, IconButton, Row } from "@/components/ui";
import { useWardrobe } from "@/components/wardrobe-gate";
import { api } from "@/lib/api";
import { NAME } from "@/lib/brand";
import { useStore } from "@/lib/store";

/** Enough for the stylist to have a choice. */
const ENOUGH = 5;

interface Step {
  id: string;
  icon: LucideIcon;
  title: string;
  detail: string;
  href: string;
  done: boolean;
}

/** What makes the app work well, each ticked off by doing it. Undefined until everything has loaded. */
function useFirstSteps(): Step[] | undefined {
  const person = useWardrobe()?.session.person;
  const { data: status } = useStore("status");
  const { data: items } = useStore("items");
  const { data: saved } = useStore("favorites");
  const { data: photos } = useStore("avatars");
  if (!person || !status || !items || !saved || !photos) return undefined;
  return [
    { id: "city", icon: MapPin, title: "Set your city", detail: "So looks match the weather", href: "/settings/weather", done: status.locationSet },
    { id: "clothes", icon: Shirt, title: `Add ${ENOUGH} pieces`, detail: items.length ? `${items.length} of ${ENOUGH} so far` : "With photos, or by tapping basics", href: "/scan", done: items.length >= ENOUGH },
    { id: "style", icon: Heart, title: "Pick outfits you like", detail: "A minute, and looks get more you", href: "/settings/style#pick", done: person.style !== null },
    { id: "look", icon: Sparkles, title: "Wear or save a look", detail: "On Today, once clothes are in", href: "/", done: saved.length > 0 || items.some((item) => item.lastWornAt !== null) },
    { id: "photo", icon: UserRound, title: "Add a photo of yourself", detail: "To see looks on you", href: "/settings/photos", done: photos.length > 0 },
  ];
}

const doneOf = (steps: Step[]) => steps.filter((step) => step.done).length;

function Progress({ steps }: { steps: Step[] }) {
  return (
    <div className="flex gap-1.5" aria-hidden>
      {steps.map((step, n) => <span key={step.id} className={`h-1.5 flex-1 rounded-full transition-colors duration-500 ${n < doneOf(steps) ? "bg-accent" : "bg-line"}`} />)}
    </div>
  );
}

/** All of them, at the end of the tour. */
export function StepList() {
  const steps = useFirstSteps();
  if (!steps) return <div className="min-h-80" aria-busy />;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <p className="mb-2 text-muted max-md:short:hidden">{doneOf(steps)} of {steps.length} done</p>
      <Progress steps={steps} />
      {/* The rows share the height there is. */}
      <ul className="mt-3 flex min-h-0 flex-col rounded-[1.75rem] bg-panel p-2 max-md:max-h-[25rem] max-md:flex-1">
        {steps.map((step) => (
          <li key={step.id} className="flex min-h-12 flex-1 items-center *:min-h-0 *:py-1 md:min-h-[3.25rem] max-md:short:min-h-11 max-md:short:[&_.size-11]:size-9">
            {step.done ? (
              <p className="flex items-center gap-4 px-3 text-muted">
                <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-accent text-accent-ink"><Check className="size-5" aria-hidden /></span>
                <span><span className="sr-only">Done: </span>{step.title}</span>
              </p>
            ) : (
              <Row href={step.href} icon={step.id === "clothes" ? Camera : step.icon} title={step.title} detail={step.detail} />
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Whether Today still shows someone their first steps. */
export function useGuided(): boolean {
  return useWardrobe()?.session.person?.guided ?? true;
}

/** The next of them, on Today until they are all done or put away. */
export function FirstSteps({ className = "" }: { className?: string }) {
  const wardrobe = useWardrobe();
  const steps = useFirstSteps();
  const pathname = usePathname();
  const { fail } = useToast();
  const [busy, setBusy] = useState(false);
  const person = wardrobe?.session.person;
  if (!wardrobe || !person || person.guided || !steps) return null;
  const next = steps.find((step) => !step.done);

  async function putAway() {
    if (!wardrobe || !person) return;
    setBusy(true);
    try {
      const changed = await api.updatePerson(person.id, { guided: true });
      wardrobe.setSession({ ...wardrobe.session, person: changed, people: wardrobe.session.people.map((p) => (p.id === changed.id ? changed : p)) });
    } catch (error) {
      fail(error);
      setBusy(false);
    }
  }

  return (
    <section aria-label="First steps" className={`rise rounded-[1.75rem] bg-panel p-5 ${className}`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="mb-1 flex items-center gap-1.5 text-sm font-semibold text-accent"><Sparkles className="size-4" aria-hidden /> Today</p>
          <h2 className="text-2xl leading-tight font-medium">{next ? "Your first steps" : "You know the way"}</h2>
          <p className="mt-0.5 text-sm text-muted">{next ? `${doneOf(steps)} of ${steps.length} done` : `That's everything. The tour stays under You, if you want it again.`}</p>
        </div>
        {next && <IconButton label="Put the first steps away" className="-mt-2 -mr-2" disabled={busy} onClick={() => void putAway()}><X className="size-5" aria-hidden /></IconButton>}
      </div>
      <div className="mt-3"><Progress steps={steps} /></div>
      {next ? (
        <div className="-mx-2 mt-2">
          {next.href === pathname
            ? <Row icon={next.icon} title={next.title} detail={next.detail} onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })} />
            : <Row href={next.href} icon={next.icon} title={next.title} detail={next.detail} />}
        </div>
      ) : (
        <Button variant="primary" className="mt-4" busy={busy} onClick={() => void putAway()}>Done</Button>
      )}
      {next && <Link href="/settings/tour" transitionTypes={["forward"]} className={buttonClass("secondary", "mt-2 w-full sm:w-auto")}><Compass className="size-4" aria-hidden /> See how {NAME} works</Link>}
    </section>
  );
}
