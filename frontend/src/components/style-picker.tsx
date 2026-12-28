"use client";

import { Check } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState, type CSSProperties, type RefObject } from "react";
import { api } from "@/lib/api";
import { listed, sentenceCase, swatch } from "@/lib/format";
import { t } from "@/lib/i18n";
import { useStore } from "@/lib/store";
import type { PersonStyle, Pick, StyleRound, Taste, Who } from "@/lib/types";
import { colorWord } from "@/lib/words";
import { Picture } from "./picture";
import { useToast } from "./toast";
import { Button } from "./ui";

const ROUNDS = 10;
const MORE = 5;
const WEATHER = 3;

const picture = (id: string) => `/looks/${id}.webp`;
const SHELVES: { who: Who; title: string; looks: string[] }[] = [
  { who: "women", get title() { return t("Women's"); }, looks: ["w07", "w15", "w04"] },
  { who: "men", get title() { return t("Men's"); }, looks: ["m18", "m17", "m13"] },
  { who: "mix", get title() { return t("A bit of both"); }, looks: ["w11", "s01", "m15"] },
];

const isWeather = (pick: Pick) => pick.a.startsWith("t");
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Resolves when a picture is ready to show, or after a moment if the connection is slow. */
const ready = (src: string) => {
  const image = new Image();
  image.src = src;
  return Promise.race([image.decode().catch(() => undefined), wait(1500)]);
};

interface StylePickerProps {
  taste: Taste;
  /** Continue with the picks made earlier instead of starting over. */
  more?: boolean;
  /** Set to a function that takes back the last step, and says whether there was one. */
  undo: RefObject<(() => boolean) | null>;
  doneLabel: string;
  busy: boolean;
  onDone: (taste: Taste) => void;
  /** Leaving early. The picks so far are worth keeping, and null means there are none. */
  onQuit: (taste: Taste | null) => void;
}

/** Two outfits at a time, and a tap on the nicer one. Easier than putting your own style into words. */
export function StylePicker({ taste, more = false, undo, doneLabel, busy, onDone, onQuit }: StylePickerProps) {
  const { fail } = useToast();
  const { data: settings } = useStore("settings");
  const kept = more ? taste.picks : [];
  const [who, setWho] = useState<Who | "">(more ? taste.who : "");
  const [picks, setPicks] = useState(kept);
  const [first, setFirst] = useState(kept.length); // where this sitting began
  const [goal, setGoal] = useState(more ? kept.filter((pick) => !isWeather(pick)).length + MORE : ROUNDS);
  const [round, setRound] = useState<StyleRound | null>(null);
  const [tapped, setTapped] = useState<Pick["choice"] | null>(null);
  const [seed] = useState(() => Math.floor(Math.random() * 1_000_000));
  const latest = useRef(0);

  /** Shows the round that follows these picks. What is on screen stays until the next pictures are in. */
  async function show(nextWho: Who, nextPicks: Pick[], nextGoal: number, pause = 0): Promise<boolean> {
    const turn = ++latest.current;
    try {
      const [next] = await Promise.all([api.styleRound({ who: nextWho, picks: nextPicks, rounds: nextGoal, seed }), wait(pause)]);
      await Promise.all([...next.looks, ...(next.style?.favorites ?? [])].map((look) => ready(look.picture)));
      if (turn !== latest.current) return false;
      setWho(nextWho);
      setPicks(nextPicks);
      setGoal(nextGoal);
      setRound(next);
      for (const src of next.ahead) new Image().src = src;
      return true;
    } catch (error) {
      if (turn === latest.current) fail(error);
      return false;
    } finally {
      if (turn === latest.current) setTapped(null);
    }
  }

  const begin = useEffectEvent(() => {
    if (who) void show(who, picks, goal);
  });
  useEffect(() => {
    begin();
  }, []);

  const back = useEffectEvent(() => {
    if (!who || tapped) return who !== "";
    if (picks.length > first) void show(who, picks.slice(0, -1), goal);
    else if (more) return false;
    else {
      latest.current += 1;
      setWho("");
      setRound(null);
    }
    return true;
  });
  useEffect(() => {
    undo.current = () => back();
    return () => {
      undo.current = null;
    };
  }, [undo]);

  const stage = !who ? "who" : round && round.looks.length < 2 ? "result" : "pairs";
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [stage]);

  function choose(choice: Pick["choice"]) {
    const [a, b] = round?.looks ?? [];
    if (!who || !a || !b || tapped) return;
    setTapped(choice);
    void show(who, [...picks, { a: a.id, b: b.id, choice }], goal, 320);
  }

  function result(): Taste {
    // The weather rounds say more than the old "I'm usually cold", so they take its place.
    return { ...taste, who, picks, runs: picks.some(isWeather) ? "" : taste.runs };
  }

  const quit = (
    <Button variant="quiet" className="mt-2 w-full max-sm:short:mt-1" disabled={busy} onClick={() => onQuit(picks.length > first ? result() : null)}>
      {picks.length > first ? t("That's enough") : more ? t("Not now") : t("Skip for now")}
    </Button>
  );

  if (!who) {
    return (
      <div key="who" className="rise">
        <h1 className="text-[2.75rem] leading-[1.05] font-medium text-balance max-sm:short:text-[2.125rem]">{t("Which clothes should we show you?")}</h1>
        <p className="mt-3 mb-4 text-muted max-sm:short:mt-2 max-sm:short:mb-3.5">{t("Then tap the outfits you like. It takes about a minute.")}</p>
        <div className="grid gap-3 max-sm:short:gap-2">
          {SHELVES.map((shelf) => (
            <button key={shelf.who} type="button" onClick={() => void show(shelf.who, [], ROUNDS)} className="flex items-center justify-between gap-3 rounded-[1.75rem] bg-panel p-2.5 pl-5 text-left transition hover:brightness-97 active:scale-[0.98] dark:hover:brightness-115 sm:pl-6">
              <span className="font-display text-2xl leading-tight font-medium">{shelf.title}</span>
              <span className="flex shrink-0 gap-1.5" aria-hidden>
                {shelf.looks.map((id) => <Picture key={id} src={picture(id)} alt="" className="aspect-[2/3] h-[clamp(3.5rem,9.5svh,5.5rem)] rounded-xl object-cover sm:h-30" />)}
              </span>
            </button>
          ))}
        </div>
        {quit}
      </div>
    );
  }
  if (!round) return <div className="h-96" aria-busy />;

  if (round.looks.length < 2) {
    return (
      <div key="result" className="rise">
        <p className="font-medium text-muted">{t("Your style, based on your picks")}</p>
        <h1 className="mt-1 mb-6 text-[2.75rem] leading-[1.05] font-medium text-balance">{round.style?.line || t("A bit of everything")}</h1>
        {round.style && <StyleFacts style={round.style} />}
        <p className="mt-6 text-muted">{t("This is just a start. Hemline keeps learning from the outfits you save and wear.")}</p>
        <Button variant="primary" className="mt-6 w-full" busy={busy} onClick={() => onDone(result())}>{doneLabel}</Button>
        {round.style?.more && (
          <Button
            variant="quiet"
            className="mt-2 w-full"
            disabled={busy}
            onClick={() => {
              setFirst(picks.length);
              void show(who, picks, picks.filter((pick) => !isWeather(pick)).length + MORE);
            }}
          >
            {t("Not quite right? Pick {MORE} more", { MORE })}
          </Button>
        )}
      </div>
    );
  }

  const unit = settings?.tempUnit ?? "F";
  const degrees = round.celsius === null ? null : unit === "F" ? Math.round(round.celsius * 1.8 + 32) : round.celsius;
  const weatherLeft = WEATHER - picks.filter(isWeather).length;
  const total = Math.max(picks.length + 1, degrees === null ? goal + WEATHER : picks.length + weatherLeft) - first;
  const place = picks.length + 1 - first;
  const wins = (side: "a" | "b") => tapped === side || tapped === "both";

  return (
    <div>
      <div className="mb-4 flex items-center gap-3">
        <div role="progressbar" aria-label={t("Outfits compared")} aria-valuemin={0} aria-valuemax={total} aria-valuenow={place - 1} className="h-1.5 flex-1 overflow-hidden rounded-full bg-line">
          <div className="h-full rounded-full bg-accent transition-[width] duration-500" style={{ width: `${(100 * (place - 1 + (tapped ? 1 : 0))) / total}%` }} />
        </div>
        <span className="text-sm font-medium text-muted tabular-nums">{t("{place} of {total}", { place, total })}</span>
      </div>
      <h1 className="min-h-[2.1em] text-[2.25rem] leading-[1.05] font-medium text-balance sm:min-h-0 max-sm:short:text-[2rem]">{degrees === null ? t("Which would you rather wear?") : t("It's {degrees}° out. Which would you wear?", { degrees })}</h1>
      <div key={round.looks.map((look) => look.id).join()} role="group" aria-label={t("Two outfits")} className="mt-4 grid grid-cols-2 gap-3">
        {round.looks.map((look, n) => {
          const side = n === 0 ? "a" : "b";
          return (
            <button
              key={look.id}
              type="button"
              aria-label={look.alt}
              onClick={() => choose(side)}
              className={`appear relative mx-auto aspect-[2/3] w-[min(100%,max(100svh-25.5rem,10rem)*2/3)] rounded-[1.75rem] transition duration-300 active:scale-[0.98] ${wins(side) ? "outline-3 outline-offset-2 outline-accent" : tapped ? "opacity-35" : ""}`}
              style={{ "--wait": `${n * 70}ms` } as CSSProperties}
            >
              <Picture src={look.picture} alt="" draggable={false} className="size-full rounded-[1.75rem] object-cover" />
              {wins(side) && <span className="appear absolute right-3 bottom-3 flex size-10 items-center justify-center rounded-full bg-accent text-accent-ink"><Check className="size-5" strokeWidth={3} aria-hidden /></span>}
            </button>
          );
        })}
      </div>
      <div className="mt-4 grid auto-cols-fr grid-flow-col gap-3">
        <Button disabled={tapped !== null} onClick={() => choose("both")}>{degrees === null ? t("Both") : t("Either one")}</Button>
        {degrees === null && <Button disabled={tapped !== null} onClick={() => choose("neither")}>{t("Neither")}</Button>}
      </div>
      {quit}
    </div>
  );
}

/** What the picks showed: favorites, colors, pieces, and how warm they dress. */
export function StyleFacts({ style }: { style: PersonStyle }) {
  const facts = [
    { label: t("You often pick"), text: listed(style.often) },
    { label: t("You passed on"), text: listed(style.rarely) },
    { label: t("For the weather"), text: style.warmth },
  ].filter((fact) => fact.text);
  return (
    <>
      {style.favorites.length > 0 && (
        <div className="grid grid-cols-3 gap-2.5">
          {style.favorites.map((look, n) => <Picture key={look.id} src={look.picture} alt={look.alt} className="appear aspect-[2/3] w-full rounded-3xl object-cover" style={{ "--wait": `${n * 90}ms` } as CSSProperties} />)}
        </div>
      )}
      <dl className="mt-5 grid gap-x-8 gap-y-4 sm:grid-cols-2">
        {style.colors.length > 0 && (
          <div>
            <dt className="text-sm text-muted">{t("Your colors")}</dt>
            <dd className="mt-1.5 flex flex-wrap gap-x-4 gap-y-2">
              {style.colors.map((color) => (
                <span key={color} className="inline-flex items-center gap-2 font-medium">
                  <span aria-hidden className="size-5 rounded-full border border-ink/15" style={{ backgroundColor: swatch(color) ?? undefined }} />
                  {sentenceCase(colorWord(color))}
                </span>
              ))}
            </dd>
          </div>
        )}
        {facts.map((fact) => (
          <div key={fact.label}>
            <dt className="text-sm text-muted">{fact.label}</dt>
            <dd className="mt-0.5 font-medium">{fact.text}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}
