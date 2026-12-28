"use client";

import { Plus } from "lucide-react";
import { createContext, startTransition, useCallback, useContext, useEffect, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { Logo, Mark, Signature } from "@/components/brand";
import { Button, Field, inputClass, Notice, Sheet } from "@/components/ui";
import { api, errorText, SIGNED_OUT } from "@/lib/api";
import { LINE, NAME } from "@/lib/brand";
import { languageCode, speak, startLanguage, t } from "@/lib/i18n";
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

/** Who is here, with their language ready before anything is shown to them. */
async function ask(): Promise<Session> {
  await speak(startLanguage());
  const session = await api.session();
  await greet(session);
  return session;
}

async function greet({ person }: Session): Promise<void> {
  if (person) await speak(person.language);
}

/** Page titles come from the server in English. */
function useTitles(ready: boolean) {
  useEffect(() => {
    if (!ready || languageCode() === "en") return;
    const translate = () => {
      const [page = "", ...rest] = document.title.split(" · ");
      const said = [t(page.replace(NAME, "{NAME}"), { NAME }), ...rest].join(" · ");
      if (said !== document.title) document.title = said;
    };
    translate();
    const observer = new MutationObserver(translate);
    observer.observe(document.head, { subtree: true, childList: true, characterData: true });
    return () => observer.disconnect();
  }, [ready]);
}

/** Asks for the shared password and whose wardrobe to show before anything else loads. */
export function WardrobeGate({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);

  useTitles(session !== null);

  const check = useCallback(() => {
    setError(null);
    ask().then(setSession).catch((e: unknown) => setError(errorText(e)));
  }, []);

  useEffect(() => {
    let active = true;
    ask().then((s) => active && setSession(s)).catch((e: unknown) => active && setError(errorText(e)));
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
            <Button variant="primary" className="mt-4 w-full" onClick={check}>{t("Try again")}</Button>
          </>
        ) : (
          <div role="status" aria-label={t("Loading")} className="appear" style={{ "--wait": "500ms" } as CSSProperties}><Signature /></div>
        )}
      </Screen>
    );
  }
  if (!session.signedIn) return <Screen bold><PasswordForm onDone={setSession} /></Screen>;
  if (!session.person) {
    return (
      <Screen bold>
        <Logo className="mb-8 self-start text-xl" />
        <h1 className="mb-7 text-5xl leading-none font-medium">{t("Whose closet?")}</h1>
        <People people={session.people} />
      </Screen>
    );
  }
  if (!session.person.setUp) return <Welcome key={session.person.id} person={session.person} alone={session.people.length === 1} onDone={setSession} />;
  return (
    <Context.Provider value={{ session, setSession, openPeople: () => startTransition(() => setChoosing(true)) }}>
      {children}
      {choosing && (
        <Sheet title={t("Whose closet?")} onClose={() => setChoosing(false)}>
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
      const session = await api.signIn(password);
      await greet(session);
      onDone(session);
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)}>
      <Mark weight="large" className="hanger settle mb-7 w-32 text-accent" />
      <h1 className="text-7xl leading-[0.95] font-medium">{NAME}</h1>
      <p className="mt-4 mb-10 text-lg text-muted">{t(LINE)}</p>
      <Field label={t("Password")}>
        <input type="password" autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} className={inputClass} />
      </Field>
      {error && <div role="alert" className="mt-3"><Notice tone="bad">{error}</Notice></div>}
      <Button type="submit" variant="primary" className="mt-4 w-full" busy={busy} disabled={!password}>{t("Open")}</Button>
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
    return <Button variant="quiet" className={`mt-3 ${className}`} icon={<Plus className="size-4" aria-hidden />} onClick={() => setAdding(true)}>{t("Add a person")}</Button>;
  }
  return (
    <form onSubmit={(event) => void submit(event)} className="mt-4">
      <Field label={t("Name")}>
        <input autoFocus maxLength={40} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
      </Field>
      {error && <div role="alert" className="mt-3"><Notice tone="bad">{error}</Notice></div>}
      <div className="mt-3 flex gap-2">
        <Button type="submit" variant="primary" busy={busy} disabled={!name.trim()}>{t("Add")}</Button>
        <Button variant="quiet" onClick={() => setAdding(false)}>{t("Cancel")}</Button>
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
    <button type="button" onClick={wardrobe.openPeople} aria-label={t("{name}'s closet. Switch person", { name })} title={t("{name}'s closet", { name })} className={`size-11 shrink-0 items-center justify-center rounded-full ${className}`}>
      <PersonDot name={name} className="size-9 text-sm" />
    </button>
  );
}
