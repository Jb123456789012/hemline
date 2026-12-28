"use client";

import { ChevronLeft } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { StyleFacts, StylePicker } from "@/components/style-picker";
import { TasteForm } from "@/components/taste-form";
import { Picture } from "@/components/picture";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui";
import { useWardrobe } from "@/components/wardrobe-gate";
import { api } from "@/lib/api";
import type { Taste } from "@/lib/types";
import { Section } from "./section";

export function StylePage() {
  const { notify, fail } = useToast();
  const wardrobe = useWardrobe();
  const person = wardrobe?.session.person;
  const [taste, setTaste] = useState(person?.taste);
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState<"new" | "more" | null>(null);
  const undo = useRef<(() => boolean) | null>(null);

  useEffect(() => {
    if (window.location.hash !== "#pick") return;
    setPicking("new");
    window.history.replaceState(window.history.state, "", window.location.pathname); // so that going back here shows the page
  }, []);
  // In braces, because newer browsers return a promise from scrollTo, which React would take for a cleanup.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [picking]);

  if (!wardrobe || !person || !taste) return null;
  const changed = taste.notes !== person.taste.notes || taste.styles.join() !== person.taste.styles.join();

  async function save(next: Taste) {
    if (!person) return;
    setBusy(true);
    try {
      const saved = await api.updatePerson(person.id, { taste: next });
      wardrobe?.setSession(await api.session());
      setTaste(saved.taste);
      setPicking(null);
      notify("Style saved");
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  }

  if (picking) {
    return (
      <div className="mx-auto max-w-xl">
        <button type="button" onClick={() => undo.current?.() || setPicking(null)} className="mb-3 -ml-2 inline-flex min-h-11 items-center gap-1 pr-3 font-semibold text-accent">
          <ChevronLeft className="size-5" aria-hidden /> Back
        </button>
        <StylePicker taste={taste} more={picking === "more"} undo={undo} doneLabel="Save" busy={busy} onDone={(next) => void save(next)} onQuit={(next) => (next ? void save(next) : setPicking(null))} />
      </div>
    );
  }

  const { style } = person;
  return (
    <Section title={style?.line || "My style"} intro="Hemline uses this to pick your outfits. It also learns from the ones you save, wear or mark as Not for me, and from how warm they were.">
      {style ? (
        <>
          <StyleFacts style={style} />
          <div className="mt-6 flex flex-col gap-2 sm:flex-row">
            {style.more && <Button variant="primary" onClick={() => setPicking("more")}>Pick a few more</Button>}
            <Button onClick={() => setPicking("new")}>Start over</Button>
          </div>
        </>
      ) : (
        <div className="rounded-[1.75rem] bg-panel p-4 sm:p-6">
          <div className="grid grid-cols-4 gap-2 sm:gap-3" aria-hidden>
            {["w07", "m17", "m18", "w16"].map((id) => <Picture key={id} src={`/looks/${id}.webp`} alt="" className="aspect-[2/3] w-full rounded-2xl object-cover" />)}
          </div>
          <h2 className="mt-5 text-3xl leading-tight font-medium">Which outfits do you like?</h2>
          <p className="mt-1.5 text-muted">You&apos;ll see two at a time. Tap the one you like better. It takes about a minute.</p>
          <Button variant="primary" className="mt-5 w-full sm:w-auto" onClick={() => setPicking("new")}>Pick outfits</Button>
        </div>
      )}
      <div className="mt-10">
        <TasteForm taste={taste} onChange={setTaste} />
      </div>
      <Button variant="primary" className="mt-6 w-full sm:w-auto" busy={busy} disabled={!changed} onClick={() => void save(taste)}>Save</Button>
    </Section>
  );
}
