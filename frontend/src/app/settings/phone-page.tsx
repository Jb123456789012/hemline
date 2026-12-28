"use client";

import { Check, ChevronDown, Copy, EllipsisVertical, QrCode, Share, ShieldCheck, Smartphone, SquarePlus, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { useToast } from "@/components/toast";
import { Button, buttonClass, IconButton, Loading, Notice, Segmented } from "@/components/ui";
import { api, errorText } from "@/lib/api";
import { NAME } from "@/lib/brand";
import { rich, t } from "@/lib/i18n";
import { refresh, useStore } from "@/lib/store";
import type { PhoneAddress, SecureAnswer } from "@/lib/types";
import { Section } from "./section";

const WHERE: Record<PhoneAddress["kind"], { label: string; detail: string }> = {
  secure: { get label() { return t("Anywhere"); }, get detail() { return t("Works at home and away, on phones with Tailscale turned on."); } },
  tailscale: { get label() { return t("Anywhere"); }, get detail() { return t("Works at home and away, on phones with Tailscale turned on."); } },
  wifi: { get label() { return t("At home"); }, get detail() { return t("Works while the phone is on the same Wi-Fi as this computer."); } },
};

/** The port the app itself is on. The secure address has another one. */
function appPort() {
  const { protocol, port } = window.location;
  return protocol === "http:" && port ? port : "3000";
}

export function PhonePage() {
  const { notify, fail } = useToast();
  const [addresses, setAddresses] = useState<PhoneAddress[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [kind, setKind] = useState<PhoneAddress["kind"]>("wifi");
  const [turningOn, setTurningOn] = useState(false);
  const { data: status } = useStore("status");
  const [refusal, setRefusal] = useState<SecureAnswer | null>(null);

  const load = useCallback(async () => {
    const found = await api.phoneAddresses(appPort());
    setAddresses(found);
    // The secure one can do the most.
    const best = found.find((address) => address.kind === "secure") ?? found.find((address) => address.kind === "wifi") ?? found[0];
    if (best) setKind(best.kind);
  }, []);
  useEffect(() => {
    load().catch((e: unknown) => setError(errorText(e)));
  }, [load]);

  async function turnOn() {
    setTurningOn(true);
    try {
      const answer = await api.secureAddress(appPort());
      setRefusal(answer.ok ? null : answer);
      if (answer.ok) {
        await load();
        notify(t("The secure address is on"));
      }
    } catch (e) {
      fail(e);
    } finally {
      setTurningOn(false);
    }
  }

  if (!addresses) return <Section title={t("Open on your phone")}><Loading error={error} /></Section>;
  const best = (["wifi", "secure", "tailscale"] as const).flatMap((k) => addresses.filter((address) => address.kind === k).slice(0, 1));
  // The secure address makes the other one from Tailscale unnecessary.
  const choices = best.filter((address) => address.kind !== "tailscale" || !best.some((other) => other.kind === "secure"));
  const shown = choices.find((address) => address.kind === kind) ?? choices[0];
  const secure = addresses.find((address) => address.kind === "secure");
  const others = addresses.filter((address) => address.kind === "wifi" && address !== shown);
  // Someone who reads this on a phone has the link open already, and needs the code only for the next phone.
  const phone = window.matchMedia("(pointer: coarse) and (max-width: 48rem)").matches;
  const hasIcon = phone && window.matchMedia("(display-mode: standalone)").matches;

  const code = shown && (
    <div className="mx-auto w-full max-w-72">
      {choices.length > 1 && <Segmented label={t("Where")} value={shown.kind} onChange={setKind} className="mb-4" options={choices.map((address) => ({ value: address.kind, label: WHERE[address.kind].label }))} />}
      <Code address={shown} />
      <p className="mt-3 flex items-center justify-center gap-1 pl-11 text-center text-sm font-medium break-all">
        {shown.url.replace(/^https?:\/\//, "")}
        <IconButton label={t("Copy the address")} onClick={() => void navigator.clipboard?.writeText(shown.url).then(() => notify(t("Address copied")))}><Copy className="size-4" aria-hidden /></IconButton>
      </p>
      <p className="text-center text-sm text-muted">{WHERE[shown.kind].detail}</p>
      {others.length > 0 && kind === "wifi" && <p className="mt-2 text-center text-sm text-muted">{t("Not opening? Try {address}.", { address: others.map((address) => address.url.replace("http://", "")).join(t(" or ")) })}</p>}
    </div>
  );

  return (
    <Section title={t("Open on your phone")} intro={!shown ? undefined : hasIcon ? t("{NAME} is on your Home Screen. Keep the computer on while you use it.", { NAME }) : t("Add {NAME} to your Home Screen and it opens like any other app. Keep the computer on while you use it.", { NAME })}>
      {!shown ? (
        status?.phonesOff ? <LetPhonesIn mac={status.mac} onDone={load} /> : <p className="text-muted">{t("This computer isn't connected to a network right now.")}</p>
      ) : (
        <>
          {hasIcon ? code : phone ? <Steps here /> : <div className="grid items-start gap-8 md:grid-cols-[18rem_1fr] md:gap-12">{code}<Steps /></div>}
          <div className="mt-10 divide-y divide-line border-y border-line">
            {phone && !hasIcon && <More title={t("Open it on another phone")}>{code}</More>}
            <More title={t("It doesn't open")}>
              <p className="text-muted">{status?.mac
                ? t("Check that the phone is on the same Wi-Fi. If the Mac asks whether Node.js may use the network, choose Allow. A Mac that is asleep doesn't answer.")
                : t("Check that the phone is on the same Wi-Fi. If Windows asks whether Node.js may use the network, choose Allow.")}</p>
            </More>
            <More title={t("Use it away from home")}>
              <p className="text-muted">
                {choices.some((address) => address.kind !== "wifi")
                  ? t("Tailscale is on, so choose Anywhere above the code. Your phone needs the Tailscale app too, signed in to the same account.")
                  : t("Install Tailscale on this computer and on your phone, and sign in to the same account on both. It's free for personal use. You'll then see a second code here.")}
              </p>
            </More>
            <More title={t("Use the guided camera")}>
              {secure ? (
                <>
                  <p className="text-muted">{t("The guided camera finds your item, tells you what to fix and takes the photo for you. Phones only allow this on the secure address, which is now on. Open it on your phone, enter the password if you have one, and add Hemline to your Home Screen again.")}</p>
                  <a href={secure.url} className={buttonClass("secondary", "mt-3 pointer-fine:hidden")}>{t("Open it on this phone")}</a>
                </>
              ) : addresses.some((address) => address.kind === "tailscale") ? (
                <>
                  <p className="text-muted">{t("The guided camera finds your item, tells you what to fix and takes the photo for you. Phones only allow this on a secure address, which you can get for free with Tailscale. Only devices on your Tailscale can open it.")}</p>
                  <Button variant="primary" className="mt-3" busy={turningOn} icon={<ShieldCheck className="size-4" aria-hidden />} onClick={() => void turnOn()}>{t("Turn on the secure address")}</Button>
                  {refusal && (
                    <div className="mt-3">
                      <Notice>
                        {refusal.message}
                        {refusal.link && <> {rich("<page>Open that page</page>, turn it on, then press the button again.", { page: (text) => <a href={refusal.link ?? ""} target="_blank" rel="noreferrer" className="font-semibold underline underline-offset-4">{text}</a> })}</>}
                      </Notice>
                    </div>
                  )}
                </>
              ) : (
                <p className="text-muted">{t("The guided camera finds your item, tells you what to fix and takes the photo for you. Phones only allow this on a secure address, which comes from Tailscale. Set that up first, under Use it away from home.")}</p>
              )}
            </More>
          </div>
        </>
      )}
    </Section>
  );
}

interface Step {
  icon: LucideIcon;
  title: string;
  detail: string;
}

const OPEN: Step = { icon: QrCode, get title() { return t("Open the link"); }, get detail() { return t("Point your phone's camera at the code and tap the link that appears."); } };
const STEPS: Record<"iphone" | "android", Step[]> = {
  iphone: [
    OPEN,
    { icon: Share, get title() { return t("Tap Share"); }, get detail() { return t("Not there? Tap the three dots first."); } },
    { icon: ChevronDown, get title() { return t("Tap View More"); }, get detail() { return t("Skip this if you already see Add to Home Screen."); } },
    { icon: SquarePlus, get title() { return t("Tap Add to Home Screen"); }, get detail() { return t("Then tap Add, and you're done."); } },
  ],
  android: [
    OPEN,
    { icon: EllipsisVertical, get title() { return t("Tap the three dots"); }, get detail() { return t("In Chrome, at the top right."); } },
    { icon: SquarePlus, get title() { return t("Tap Add to Home screen"); }, get detail() { return t("You may need to scroll down."); } },
    { icon: Check, get title() { return t("Tap Install"); }, get detail() { return t("Or Add, on some phones. That's it."); } },
  ],
};

/** From the link to an icon, with the signs to look for on the phone. `here` is for someone who has the link open already. */
function Steps({ here = false }: { here?: boolean }) {
  const [kind, setKind] = useState<keyof typeof STEPS>(() => (navigator.userAgent.includes("Android") ? "android" : "iphone"));
  return (
    <div>
      <Segmented label={t("Kind of phone")} value={kind} onChange={setKind} className="mb-5 max-w-72" options={[{ value: "iphone", label: t("iPhone") }, { value: "android", label: t("Android") }]} />
      <ol className="space-y-2">
        {STEPS[kind].map(({ icon, title, detail }, n) => {
          const done = here && n === 0;
          const Icon = done ? Check : icon;
          return (
            <li key={title} className="appear flex items-center gap-4 rounded-3xl bg-panel p-2.5 pr-4 md:p-3.5 md:pr-5" style={{ "--wait": `${n * 70}ms` } as CSSProperties}>
              <span aria-hidden className={`flex size-13 shrink-0 items-center justify-center rounded-2xl ${done ? "bg-accent text-accent-ink" : "bg-raised text-accent shadow-sm"}`}><Icon className="size-6.5" strokeWidth={1.9} /></span>
              <span>
                <span className={`block text-lg leading-snug font-semibold ${done ? "text-muted" : ""}`}>{n + 1}. {title}</span>
                <span className="block text-sm text-muted">{done ? t("You've already done this one.") : detail}</span>
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** Something not everyone needs, behind its question. */
function More({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="group">
      <summary className="flex min-h-14 list-none items-center justify-between gap-3 font-semibold [&::-webkit-details-marker]:hidden">
        {title}
        <ChevronDown className="size-5 shrink-0 text-muted transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <div className="max-w-prose pb-5">{children}</div>
    </details>
  );
}

/** For the installed app, which starts closed to phones when Windows' question about them was turned down. */
function LetPhonesIn({ mac, onDone }: { mac: boolean; onDone: () => Promise<void> }) {
  const { fail } = useToast();
  const [waiting, setWaiting] = useState(false);

  useEffect(() => {
    if (!waiting) return;
    // The app restarts once they said yes, so it doesn't answer for a few seconds.
    const timer = setInterval(() => {
      api.status().then(async ({ phonesOff }) => {
        if (phonesOff) return;
        await onDone();
        void refresh("status");
      }).catch(() => {});
    }, 2000);
    return () => clearInterval(timer);
  }, [waiting, onDone]);

  return (
    <div className="max-w-prose">
      <p className="text-muted">{t("Right now, only this computer can open {NAME}. To use it on your phone, allow phones on your Wi-Fi.", { NAME })}</p>
      <Button variant="primary" className="mt-5" icon={<Smartphone className="size-4" aria-hidden />} onClick={() => api.letPhonesIn().then(() => setWaiting(true)).catch(fail)}>{t("Allow my phone")}</Button>
      {waiting && <p role="status" className="mt-4 text-muted">{mac ? t("{NAME} restarts, which takes a few seconds. You'll then see the code here.", { NAME }) : t("Look for the {NAME} window on this computer, press Continue, and choose Yes. You'll then see the code here.", { NAME })}</p>}
    </div>
  );
}

/** Always dark on white, or cameras can't read it. */
function Code({ address }: { address: PhoneAddress }) {
  const size = address.code.length;
  const margin = 4;
  const squares = address.code.flatMap((row, y) => [...row].flatMap((on, x) => (on === "1" ? [`M${x + margin} ${y + margin}h1v1h-1z`] : []))).join("");
  return (
    <svg viewBox={`0 0 ${size + margin * 2} ${size + margin * 2}`} role="img" aria-label={t("QR code for {url}", { url: address.url })} shapeRendering="crispEdges" className="aspect-square w-full rounded-[1.75rem] bg-white">
      <path d={squares} fill="#260d13" />
    </svg>
  );
}
