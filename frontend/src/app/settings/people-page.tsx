"use client";

import { Check, Pencil, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useToast } from "@/components/toast";
import { Badge, Button, Field, IconButton, inputClass } from "@/components/ui";
import { AddPerson, openWardrobe, PersonDot, useWardrobe } from "@/components/wardrobe-gate";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import type { Person } from "@/lib/types";
import { Section } from "./section";

export function PeoplePage() {
  const { notify, fail } = useToast();
  const wardrobe = useWardrobe();
  const [editing, setEditing] = useState<Person | null>(null);
  const [removing, setRemoving] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  if (!wardrobe) return null;
  const { session, setSession } = wardrobe;

  async function run(action: () => Promise<unknown>, message?: string) {
    setBusy(true);
    try {
      await action();
      setSession(await api.session());
      if (message) notify(message);
      setEditing(null);
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
      setRemoving(null);
    }
  }

  return (
    <Section title={t("People and password")} intro={t("Each person has their own closet, photos, outfits and plans. Everyone shares the same city, AI helper and try-on settings.")}>
      <ul className="divide-y divide-line">
        {session.people.map((person) => {
          const current = person.id === session.person?.id;
          return (
            <li key={person.id} className="flex min-h-16 flex-wrap items-center gap-x-3 gap-y-2 py-2">
              {editing?.id === person.id ? (
                <form
                  className="flex w-full flex-wrap gap-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void run(() => api.updatePerson(person.id, { name: editing.name }), t("Name changed"));
                  }}
                >
                  <input autoFocus aria-label={t("Name")} maxLength={40} value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} className={`${inputClass} min-w-0 flex-1 basis-40`} />
                  <Button type="submit" variant="primary" busy={busy} disabled={!editing.name.trim()} icon={<Check className="size-4" aria-hidden />}>{t("Save")}</Button>
                  {!current && (
                    <Button variant="quiet" className="-ml-3 text-bad" disabled={busy} icon={<Trash2 className="size-4" aria-hidden />} onClick={() => { setEditing(null); setRemoving(person.id); }}>
                      {t("Remove {name}", { name: person.name })}
                    </Button>
                  )}
                </form>
              ) : (
                <>
                  <PersonDot name={person.name} />
                  <span className="min-w-0 flex-1 truncate font-medium">{person.name}</span>
                  {removing === person.id ? (
                    <>
                      <Button variant="danger" busy={busy} onClick={() => void run(() => api.removePerson(person.id), t("{name} removed", { name: person.name }))}>{t("Remove")}</Button>
                      <Button onClick={() => setRemoving(null)}>{t("Keep")}</Button>
                    </>
                  ) : (
                    <>
                      {current ? <Badge tone="good">{t("Open now")}</Badge> : <Button disabled={busy} onClick={() => void openWardrobe(person).catch(fail)}>{t("Open")}</Button>}
                      <IconButton label={current ? t("Rename {name}", { name: person.name }) : t("Rename or remove {name}", { name: person.name })} onClick={() => setEditing(person)}><Pencil className="size-4" aria-hidden /></IconButton>
                    </>
                  )}
                </>
              )}
            </li>
          );
        })}
      </ul>
      <AddPerson className="-ml-5" onAdded={(person) => void run(async () => undefined, t("{name} added", { name: person.name }))} />
      <PasswordSettings />
    </Section>
  );
}

function PasswordSettings() {
  const { notify, fail } = useToast();
  const wardrobe = useWardrobe();
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);
  if (!wardrobe) return null;
  const { session, setSession } = wardrobe;
  const locked = session.hasPassword;

  async function change(password: string | null) {
    setBusy(true);
    try {
      setSession(await api.changePassword(current, password));
      notify(password === null ? t("Password removed") : locked ? t("Password changed. You'll need it on your other devices too.") : t("Password set"));
      setOpen(false);
      setCurrent("");
      setNext("");
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-7">
      <h2 className="text-2xl font-medium">{t("Shared password")}</h2>
      <p className="mt-1 max-w-prose text-sm text-muted">
        {locked
          ? t("You enter it once on each device. Anyone who has it can open everyone's closet.")
          : t("There's no password, so anyone on your network can open Hemline.")}
      </p>
      {open ? (
        <form
          className="mt-4 max-w-sm space-y-4"
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            void change(next);
          }}
        >
          {locked && (
            <Field label={t("Current password")}>
              <input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} className={inputClass} />
            </Field>
          )}
          <Field label={locked ? t("New password") : t("Password")} hint={t("Use at least 4 characters, and not a password you use somewhere else.")}>
            <input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} className={inputClass} />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="primary" busy={busy} disabled={next.length < 4 || (locked && !current)}>{t("Save")}</Button>
            {locked && <Button variant="danger" disabled={busy || !current} onClick={() => void change(null)}>{t("Remove password")}</Button>}
            <Button variant="quiet" onClick={() => setOpen(false)}>{t("Cancel")}</Button>
          </div>
        </form>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button onClick={() => setOpen(true)}>{locked ? t("Change password") : t("Set a password")}</Button>
          {locked && <Button variant="quiet" onClick={() => void api.signOut().then(() => window.location.assign("/")).catch(fail)}>{t("Sign out on this device")}</Button>}
        </div>
      )}
    </div>
  );
}
