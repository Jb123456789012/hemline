"use client";

import { Plus } from "lucide-react";
import { createContext, startTransition, useCallback, useContext, useEffect, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { Logo, Mark, Signature } from "@/components/brand";
import { Button, Field, inputClass, Notice, Sheet } from "@/components/ui";
import { api, errorText, SIGNED_OUT } from "@/lib/api";
import { LINE, NAME } from "@/lib/brand";
import type { Person, Session } from "@/lib/types";
import { Welcome } from "./welcome";

interface GateContext {
  session: Session;
  setSession: (session: Session) => void;
  openPeople: () => void;
}

const Context = createContext<GateContext | null>(null);

/** Null on the password and "who are you" screens. */
export function useWardrobe(): GateContext | null {
  return useContext(Context);
}

/** Opens someone's wardrobe from the start, so nothing from the previous one stays on screen. */
export async function openWardrobe(person: Person): Promise<void> {
  await api.choosePerson(person.id);
  window.location.assign("/");
}

/** Asks for the shared password and whose wardrobe to show before anything else loads. */
export function WardrobeGate({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);

  const check = useCallback(() => {
    setError(null);
    api.session().then(setSession).catch((e: unknown) => setError(errorText(e)));
  }, []);

  useEffect(() => {
    let active = true;
    api.session().then((s) => active && setSession(s)).catch((e: unknown) => active && setError(errorText(e)));
    window.addEventListener(SIGNED_OUT, check);
    return () => {
      active = false;
      window.removeEventListener(SIGNED_OUT, check);
    };
  }, [check]);

  if (!session) {
    return (
      <Screen launch>
        {error ? (
          <>
            <Signature className="mb-9" />
            <Notice tone="bad">{error}</Notice>
            <Button variant="primary" className="mt-4 w-full" onClick={check}>Try again</Button>
          </>
        ) : (
          <div role="status" aria-label="Loading" className="appear" style={{ "--wait": "500ms" } as CSSProperties}><Signature /></div>
        )}
      </Screen>
    );
  }
  if (!session.signedIn) return <Screen bold><PasswordForm onDone={setSession} /></Screen>;
  if (!session.person) {
    return (
      <Screen bold>
        <Logo className="mb-8 self-start text-xl" />
        <h1 className="mb-7 text-5xl leading-none font-medium">Whose wardrobe?</h1>
        <People people={session.people} />
      </Screen>
    );
  }
  if (!session.person.setUp) return <Welcome key={session.person.id} person={session.person} alone={session.people.length === 1} onDone={setSession} />;
  return (
    <Context.Provider value={{ session, setSession, openPeople: () => startTransition(() => setChoosing(true)) }}>
      {children}
      {choosing && (
        <Sheet title="Whose wardrobe?" onClose={() => setChoosing(false)}>
          <People people={session.people} current={session.person} onStay={() => startTransition(() => setChoosing(false))} />
        </Sheet>
      )}
    </Context.Provider>
  );
}

/** The door to the app. The bold one is oxblood in either theme, and so is the launch screen of the installed app. */
function Screen({ children, bold = false, launch = false }: { children: ReactNode; bold?: boolean; launch?: boolean }) {
  return (
    <div className={bold ? "door min-h-dvh bg-canvas text-ink" : launch ? "launch min-h-dvh bg-canvas text-ink" : ""}>
      <main className="rise mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center px-6 py-10">{children}</main>
    </div>
  );
}

function PasswordForm({ onDone }: { onDone: (session: Session) => void }) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onDone(await api.signIn(password));
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)}>
      <Mark weight="large" className="hanger settle mb-7 w-32 text-accent" />
      <h1 className="text-7xl leading-[0.95] font-medium">{NAME}</h1>
      <p className="mt-4 mb-10 text-lg text-muted">{LINE}</p>
      <Field label="Password">
        <input type="password" autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} className={inputClass} />
      </Field>
      {error && <div role="alert" className="mt-3"><Notice tone="bad">{error}</Notice></div>}
      <Button type="submit" variant="primary" className="mt-4 w-full" busy={busy} disabled={!password}>Open</Button>
    </form>
  );
}

export function PersonDot({ name, className = "size-10" }: { name: string; className?: string }) {
  return (
    <span aria-hidden className={`inline-flex shrink-0 items-center justify-center rounded-full bg-accent-soft font-semibold text-accent ${className}`}>
      {[...name][0]?.toUpperCase()}
    </span>
  );
}

function People({ people, current, onStay }: { people: Person[]; current?: Person; onStay?: () => void }) {
  const [opening, setOpening] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function open(person: Person) {
    if (person.id === current?.id) return onStay?.();
    setOpening(person.id);
    setError(null);
    try {
      await openWardrobe(person);
    } catch (e) {
      setError(errorText(e));
      setOpening(null);
    }
  }

  return (
    <>
      <ul className="space-y-2">
        {people.map((person) => (
          <li key={person.id}>
            <button
              type="button"
              disabled={opening !== null}
              aria-current={person.id === current?.id || undefined}
              onClick={() => void open(person)}
              className={`flex w-full items-center gap-4 rounded-full bg-tile p-2.5 pr-5 text-left text-lg font-semibold transition active:scale-[0.98] disabled:opacity-55 ${person.id === current?.id ? "outline-2 outline-accent" : "hover:brightness-95 dark:hover:brightness-115"}`}
            >
              <PersonDot name={person.name} />
              <span className="min-w-0 truncate">{person.name}</span>
            </button>
          </li>
        ))}
      </ul>
      {error && <div role="alert" className="mt-3"><Notice tone="bad">{error}</Notice></div>}
      <AddPerson onAdded={(person) => void open(person)} />
    </>
  );
}

export function AddPerson({ onAdded, className = "" }: { onAdded: (person: Person) => void; className?: string }) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const person = await api.addPerson(name);
      setName("");
      setAdding(false);
      onAdded(person);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  if (!adding) {
    return <Button variant="quiet" className={`mt-3 ${className}`} icon={<Plus className="size-4" aria-hidden />} onClick={() => setAdding(true)}>Add a person</Button>;
  }
  return (
    <form onSubmit={(event) => void submit(event)} className="mt-4">
      <Field label="Name">
        <input autoFocus maxLength={40} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
      </Field>
      {error && <div role="alert" className="mt-3"><Notice tone="bad">{error}</Notice></div>}
      <div className="mt-3 flex gap-2">
        <Button type="submit" variant="primary" busy={busy} disabled={!name.trim()}>Add</Button>
        <Button variant="quiet" onClick={() => setAdding(false)}>Cancel</Button>
      </div>
    </form>
  );
}

/** Shows whose wardrobe is open and switches to another. Hidden while there is only one person. */
export function PersonButton({ className = "" }: { className?: string }) {
  const wardrobe = useWardrobe();
  if (!wardrobe?.session.person || wardrobe.session.people.length < 2) return null;
  const { name } = wardrobe.session.person;
  return (
    <button type="button" onClick={wardrobe.openPeople} aria-label={`${name}'s wardrobe. Switch person`} title={`${name}'s wardrobe`} className={`size-11 shrink-0 items-center justify-center rounded-full ${className}`}>
      <PersonDot name={name} className="size-9 text-sm" />
    </button>
  );
}
