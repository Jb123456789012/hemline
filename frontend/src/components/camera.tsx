"use client";

import { Check, Crosshair, Flashlight, FlashlightOff, Repeat2, Images, RotateCcw, Tag, X } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import {
  askForLevel, checkPhoto, hasLiveCamera, isTouch, middle, mustAskForLevel, photoOf, remembered, sample, tiltOf, type Tilt,
} from "@/lib/camera";
import { t } from "@/lib/i18n";
import {
  advise, AutoShutter, blurOf, difference, isBlurred, isSteep, judge, lumaOf, sameColor, sameItem, type Box, type Shot, type Side,
} from "@/lib/shot";
import { Picture } from "./picture";
import { useToast } from "./toast";
import { useModal } from "./ui";

interface CameraOptions {
  /** Gets each photo. The name it answers with is what the calls below use. */
  onPhoto: (photo: File) => string | void;
  /**
   * For several photos in a row. `onLabel` gets a close-up of the label, and is null when nothing could read it.
   * `onBack` gets a photo of the item's back, for whoever wants one.
   */
  series?: { onLabel: ((id: string, photo: File) => void) | null; onBack: (id: string, photo: File) => void; onTakeBack: (id: string) => void };
}

/**
 * Takes photos of clothes. Where the browser allows it, that's a camera with live tips. Elsewhere the phone's own
 * camera opens, and the photo is checked afterwards.
 */
export function useCamera({ onPhoto, series }: CameraOptions): { open: () => void; screens: ReactNode } {
  const [live, setLive] = useState(false);
  const [doubt, setDoubt] = useState<{ photo: File; url: string; problem: string } | null>(null);
  const input = useRef<HTMLInputElement>(null);

  function pick(withCamera: boolean) {
    if (withCamera) input.current?.setAttribute("capture", "environment");
    else input.current?.removeAttribute("capture");
    input.current?.click();
  }

  function open() {
    if (!isTouch() || !hasLiveCamera()) return pick(series !== undefined);
    if (mustAskForLevel() && remembered.get("level") === "on") void askForLevel();
    setLive(true);
  }

  function settle() {
    if (doubt) URL.revokeObjectURL(doubt.url);
    setDoubt(null);
  }

  async function chosen(event: ChangeEvent<HTMLInputElement>) {
    const photo = event.target.files?.[0];
    event.target.value = "";
    if (!photo) return;
    const problem = await checkPhoto(photo);
    settle();
    if (problem) setDoubt({ photo, url: URL.createObjectURL(photo), problem });
    else onPhoto(photo);
  }

  const screens = (
    <>
      <input ref={input} type="file" accept="image/*" hidden onChange={(event) => void chosen(event)} />
      {live && (
        <LiveCamera
          onPhoto={onPhoto}
          series={series}
          onClose={() => setLive(false)}
          onPick={(withCamera) => {
            setLive(false);
            pick(withCamera);
          }}
        />
      )}
      {doubt && (
        <Screen label={t("Check the photo")} onClose={settle}>
          <div className="flex h-14 items-center"><Round label={t("Close")} onClick={settle}><X className="size-5" aria-hidden /></Round></div>
          <Verdict
            url={doubt.url}
            problem={doubt.problem}
            onAgain={() => pick(series !== undefined)}
            onKeep={() => {
              onPhoto(doubt.photo);
              settle();
            }}
          />
        </Screen>
      )}
    </>
  );
  return { open, screens };
}

const STUCK_MS = 5000;
const STILL = 8; // for the label, which is small print
const SAME_MS = 500; // the item that was just taken has to be gone for this long
const MOVED_ON = 20; // this different from the label's picture, the phone is somewhere else
const LABEL: Box = { x: 0.08, y: 0.34, width: 0.84, height: 0.32 };
const WAITING: Box = { x: 0.08, y: 0.07, width: 0.84, height: 0.86 };

const TROUBLE = {
  get refused() { return [t("Hemline can't use your camera"), t("Allow the camera in your browser's settings, or use your phone's camera app.")] as const; },
  get missing() { return [t("No camera found"), t("You can still choose a photo from this device.")] as const; },
  get failed() { return [t("The camera didn't start"), t("Another app may be using it. Close that app and try again.")] as const; },
};

type Phase = "starting" | "on" | keyof typeof TROUBLE;

function reason(error: unknown): keyof typeof TROUBLE {
  const name = error instanceof DOMException ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") return "refused";
  return name === "NotFoundError" || name === "OverconstrainedError" ? "missing" : "failed";
}

/** What the camera sees right now. */
interface View {
  box: Box;
  cut: Side[];
  tip: string;
  good: boolean;
  /** How much of the wait before an automatic photo is over, from 0 to 1. */
  progress: number;
  tilt: Tilt | null;
  stuck: boolean;
}

const NOTHING: View = { box: WAITING, cut: [], tip: "", good: false, progress: 0, tilt: null, stuck: false };

interface Taken {
  id: string;
  url: string;
  hasLabel: boolean;
  hasBack: boolean;
  /** What was photographed last, which is what "Retake" is about. */
  latest: "item" | "back";
}

interface LiveCameraProps extends CameraOptions {
  onClose: () => void;
  onPick: (withCamera: boolean) => void;
}

function LiveCamera({ onPhoto, series, onClose, onPick }: LiveCameraProps) {
  const { fail } = useToast();
  const video = useRef<HTMLVideoElement>(null);
  const track = useRef<MediaStreamTrack | null>(null);
  const tilt = useRef<Tilt | null>(null);
  const [phase, setPhase] = useState<Phase>("starting");
  const [attempt, setAttempt] = useState(0);
  const [wide, setWide] = useState(false);
  const [light, setLight] = useState<boolean | null>(null); // null when the phone has none to switch on
  const [auto, setAuto] = useState(() => remembered.get("auto") !== "off");
  const [askLevel, setAskLevel] = useState(() => mustAskForLevel() && remembered.get("level") !== "on");
  const [aim, setAim] = useState<"item" | "back" | "label">("item");
  const [view, setView] = useState(NOTHING);
  const [taken, setTaken] = useState<Taken[]>([]);
  const [flash, setFlash] = useState(0);
  const [doubt, setDoubt] = useState<{ photo: File; url: string; shot: Shot | null } | null>(null);
  const last = taken.at(-1);
  // What it remembers from one look to the next.
  const run = useRef({
    before: null as Float32Array | null,
    shutter: new AutoShutter(),
    goodAt: 0,
    tip: "",
    tipAt: 0,
    done: null as Shot | null, // the last item, which isn't taken twice
    doneAt: 0, // when it was last in view
    label: null as Float32Array | null, // the last label, which isn't an item
    turned: false, // whether the item was picked up since its back was asked for
    stirred: false, // whether anything moved since then
    busy: false,
  });

  // The camera runs while this screen is in view, and not a moment longer.
  useEffect(() => {
    let turn = 0;
    const element = video.current;
    const stop = () => {
      turn++;
      track.current?.stop();
      track.current = null;
      if (element) element.srcObject = null;
      setLight(null);
    };
    const start = async () => {
      stop();
      const mine = turn;
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: "environment" }, width: { ideal: 2880 }, height: { ideal: 2160 } },
        });
        const [found] = stream.getVideoTracks();
        if (!found) return setPhase("missing");
        if (mine !== turn || !element) return found.stop();
        track.current = found;
        found.onended = () => setPhase("failed");
        element.srcObject = stream;
        void element.play().catch(() => undefined); // it also starts by itself
        const can = found.getCapabilities?.() as (MediaTrackCapabilities & { torch?: boolean }) | undefined;
        setLight(can?.torch ? false : null);
      } catch (error) {
        if (mine === turn) setPhase(reason(error));
      }
    };
    const onVisibility = () => (document.hidden ? stop() : void start());
    void start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      stop();
    };
  }, [attempt]);

  useEffect(() => {
    const onTilt = ({ beta, gamma }: DeviceOrientationEvent) => {
      tilt.current = beta === null || gamma === null ? null : tiltOf(beta, gamma);
      if (tilt.current) setAskLevel(false); // it was allowed already
    };
    window.addEventListener("deviceorientation", onTilt);
    return () => window.removeEventListener("deviceorientation", onTilt);
  }, []);

  const urls = useRef(new Set<string>());
  useEffect(() => {
    const all = urls.current;
    return () => all.forEach((url) => URL.revokeObjectURL(url));
  }, []);

  function say(tip: string, rest: Omit<View, "tip" | "tilt" | "stuck">) {
    const memory = run.current, now = performance.now();
    if (rest.good || memory.goodAt === 0) memory.goodAt = now;
    if (tip !== memory.tip) Object.assign(memory, { tip, tipAt: now });
    setView((before) => ({
      ...rest,
      // A tip that would be gone again at once isn't shown.
      tip: rest.good || now - memory.tipAt > 250 || !before.tip ? tip : before.tip,
      tilt: tilt.current,
      stuck: now - memory.goodAt > STUCK_MS,
    }));
  }

  const look = useEffectEvent(() => {
    const element = video.current, memory = run.current;
    if (!element || element.readyState < 2 || !element.videoWidth || memory.busy) return;
    const frame = middle(element.videoWidth, element.videoHeight);
    const { shape, focus } = sample(element, frame);
    const luma = lumaOf(shape);
    const moved = memory.before?.length === luma.length ? difference(luma, memory.before) : null;
    memory.before = luma;

    if (aim === "label") {
      const sharp = !isBlurred(blurOf(lumaOf(focus), focus.width, focus.height, LABEL));
      return say(sharp ? t("Fill the box with the label, then tap") : t("Move back a little until it's sharp"), { box: LABEL, cut: [], good: sharp && moved !== null && moved < STILL, progress: 0 });
    }

    const shot = judge(shape, focus);
    const box = shot.item ? around(shot.item) : WAITING;
    if (memory.label && difference(luma, memory.label) > MOVED_ON) memory.label = null;
    const now = performance.now();
    if (memory.done && sameItem(memory.done, shot)) memory.doneAt = now;
    if (aim === "back" && !memory.turned) {
      // The front is still lying there, and the back of a plain shirt looks just like it. So wait until it was picked up.
      memory.stirred ||= moved !== null && moved > MOVED_ON;
      memory.turned = memory.stirred && now - memory.doneAt >= SAME_MS;
      memory.shutter.reset();
      return say(auto ? t("Turn it over") : t("Turn it over, then tap"), { box, cut: [], good: false, progress: 0 });
    }
    const again = aim === "item" && (memory.label !== null || (memory.done !== null && now - memory.doneAt < SAME_MS));
    if (again) {
      memory.shutter.reset();
      memory.goodAt = now;
      return say(t("Got it. Ready for the next one"), { box, cut: [], good: false, progress: 0 });
    }
    const held = tilt.current;
    const { good, moving, progress, take: ready } = memory.shutter.look(
      { shot, moved, lean: held?.degrees ?? 0, wary: aim === "item" && memory.done !== null && sameColor(memory.done, shot) }, now,
    );
    if (good) {
      say(auto ? t("Good. Hold it there") : t("Looks good. Tap to take it"), { box, cut: [], good: true, progress: auto ? progress : 0 });
      if (auto && ready) void take();
      return;
    }
    const tip = advise(shot)?.tip
      ?? (held && isSteep(held.degrees) ? (held.down ? t("Hold your phone flat, directly above it") : t("Hold your phone upright")) : null)
      ?? (moving ? t("Hold it about there") : t("Good. Hold it there"));
    say(tip, { box, cut: shot.cut, good: false, progress: 0 });
  });

  useEffect(() => {
    if (phase !== "on" || doubt) return;
    let timer = 0;
    const next = () => {
      const begun = performance.now();
      look();
      timer = window.setTimeout(next, Math.max(90, performance.now() - begun)); // a slow phone gets time to breathe
    };
    next();
    return () => clearTimeout(timer);
  }, [phase, doubt]);

  async function take() {
    const element = video.current, memory = run.current;
    if (!element?.videoWidth || memory.busy) return;
    memory.busy = true;
    try {
      const whole = middle(element.videoWidth, element.videoHeight);
      const frame = aim !== "label" ? whole
        : { x: whole.x + LABEL.x * whole.width, y: whole.y + LABEL.y * whole.height, width: LABEL.width * whole.width, height: LABEL.height * whole.height };
      const { shape, focus } = sample(element, frame);
      const saving = photoOf(element, frame, aim === "item" ? `photo-${taken.length + 1}.jpg` : `${aim}.jpg`);
      setFlash((count) => count + 1);
      navigator.vibrate?.(25);
      const photo = await saving;
      const shot = aim !== "label" ? judge(shape, focus) : null;
      if (isBlurred(shot?.blur ?? blurOf(lumaOf(focus), focus.width, focus.height))) setDoubt({ photo, url: link(photo), shot });
      else keep(photo, shot);
    } catch (error) {
      fail(error);
    } finally {
      memory.busy = false;
      memory.shutter.reset();
      memory.before = null;
    }
  }

  function link(photo: File): string {
    const url = URL.createObjectURL(photo);
    urls.current.add(url);
    return url;
  }

  function keep(photo: File, shot: Shot | null) {
    setDoubt(null);
    if (aim === "label") {
      const element = video.current;
      if (last) series?.onLabel?.(last.id, photo);
      if (element) run.current.label = lumaOf(sample(element, middle(element.videoWidth, element.videoHeight)).shape);
      setTaken((all) => all.map((one) => (one === last ? { ...one, hasLabel: true } : one)));
      return setAim("item");
    }
    if (aim === "back") {
      if (last) series?.onBack(last.id, photo);
      Object.assign(run.current, { done: shot, doneAt: performance.now() });
      setTaken((all) => all.map((one) => (one === last ? { ...one, hasBack: true, latest: "back" } : one)));
      return setAim("item");
    }
    const id = onPhoto(photo);
    if (!series) return onClose();
    Object.assign(run.current, { done: shot, doneAt: performance.now() });
    if (id) setTaken((all) => [...all, { id, url: link(photo), hasLabel: false, hasBack: false, latest: "item" }]);
  }

  function turnOver() {
    Object.assign(run.current, { turned: false, stirred: false, doneAt: performance.now(), goodAt: performance.now() });
    setAim("back");
  }

  function takeBack() {
    if (!last) return;
    if (last.latest === "back") {
      Object.assign(run.current, { turned: true, goodAt: 0 }); // it was turned over already
      return setAim("back");
    }
    series?.onTakeBack(last.id);
    setTaken((all) => all.slice(0, -1));
    Object.assign(run.current, { done: null, goodAt: 0 });
  }

  async function switchLight() {
    try {
      await track.current?.applyConstraints({ advanced: [{ torch: !light } as MediaTrackConstraintSet] });
      setLight(!light);
    } catch {
      setLight(null);
    }
  }

  const trouble = phase === "starting" || phase === "on" ? null : TROUBLE[phase];
  return (
    <Screen label={t("Camera")} onClose={onClose}>
      <div className="flex h-14 shrink-0 items-center gap-2 landscape:h-auto landscape:w-14 landscape:flex-col landscape:py-3">
        <Round label={t("Close")} onClick={onClose}><X className="size-5" aria-hidden /></Round>
        <span className="flex-1" />
        {phase === "on" && !doubt && (
          <>
            {askLevel && <Round label={t("Turn on the level")} onClick={() => void askForLevel().then((granted) => setAskLevel(!granted))}><Crosshair className="size-5" aria-hidden /></Round>}
            {light !== null && <Round label={light ? t("Turn the light off") : t("Turn the light on")} on={light} onClick={() => void switchLight()}>{light ? <Flashlight className="size-5" aria-hidden /> : <FlashlightOff className="size-5" aria-hidden />}</Round>}
            {aim !== "label" && (
              <button
                type="button"
                aria-pressed={auto}
                title={t("Take the photo automatically")}
                onClick={() => {
                  setAuto(!auto);
                  remembered.set("auto", auto ? "off" : "on");
                }}
                className={`flex min-h-11 items-center gap-1.5 rounded-full px-4 text-sm font-semibold transition landscape:px-3 ${auto ? "bg-bar-on text-[#4d1525]" : "bg-white/12 text-white"}`}
              >
                {auto && <Check className="size-4 landscape:hidden" aria-hidden />}{t("Auto")}
              </button>
            )}
          </>
        )}
      </div>

      {doubt ? (
        <Verdict
          url={doubt.url}
          problem={aim === "label" ? t("The label is blurry, so it may be hard to read.") : t("This photo is blurry.")}
          onAgain={() => setDoubt(null)}
          onKeep={() => keep(doubt.photo, doubt.shot)}
        />
      ) : trouble ? (
        <div className="m-auto max-w-sm px-4 text-center">
          <h2 className="text-3xl font-medium">{trouble[0]}</h2>
          <p className="mt-3 text-[#dfc3ca]">{trouble[1]}</p>
          <div className="mt-7 flex flex-col gap-3">
            <Choice main onClick={() => onPick(phase !== "missing")}>{phase === "missing" ? t("Choose a photo") : t("Use my phone's camera")}</Choice>
            {phase !== "missing" && <Choice onClick={() => { setPhase("starting"); setAttempt((count) => count + 1); }}>{t("Try again")}</Choice>}
          </div>
        </div>
      ) : null}

      <div className={doubt || trouble ? "hidden" : "contents"}>
        <Fitted ratio={wide ? 4 / 3 : 3 / 4}>
          <video
            ref={video}
            muted
            playsInline
            autoPlay
            onResize={(event) => setWide(event.currentTarget.videoWidth > event.currentTarget.videoHeight)}
            onPlaying={() => setPhase("on")}
            className="size-full object-cover"
          />
          <Brackets view={view} />
          {view.tilt && view.tilt.degrees > 7 && aim !== "label" && phase === "on" && <Level tilt={view.tilt} />}
          {flash > 0 && <span key={flash} className="flash pointer-events-none absolute inset-0 bg-white" aria-hidden />}
          <div role="status" className="absolute inset-x-3 top-3 flex flex-col items-center gap-1.5 text-center">
            <p className={`rounded-full px-4 py-2 text-[0.9375rem] font-semibold transition-colors ${view.good ? "bg-bar-on text-[#4d1525]" : "bg-[#15080c]/75 text-white"}`}>
              {phase === "starting" ? t("Starting the camera") : view.tip || t("Looking for your item")}
            </p>
            {view.stuck && aim !== "label" && <p className="rounded-full bg-[#15080c]/75 px-3 py-1 text-sm">{t("You can take it anyway")}</p>}
          </div>
        </Fitted>

        <div className="flex shrink-0 flex-col justify-end landscape:w-44">
          {series && (
            <div className="flex h-14 items-center justify-center gap-2 landscape:h-auto landscape:flex-col landscape:gap-1.5 landscape:pb-2">
              {aim !== "item" ? <Chip onClick={() => setAim("item")}>{aim === "label" ? t("Skip the label") : last?.hasBack ? t("Keep the photo I have") : t("Skip the back")}</Chip> : last && (
                <>
                  <Chip onClick={takeBack}><RotateCcw className="size-4" aria-hidden />{t("Retake")}</Chip>
                  {last.hasBack ? <Added said={t("Back added")}>{t("Back|of an item")}</Added> : <Chip onClick={turnOver}><Repeat2 className="size-4" aria-hidden />{t("Add back")}</Chip>}
                  {series.onLabel && (last.hasLabel ? <Added said={t("Label added")}>{t("Label")}</Added> : <Chip onClick={() => setAim("label")}><Tag className="size-4" aria-hidden />{t("Add label")}</Chip>)}
                </>
              )}
            </div>
          )}
          <div className="grid h-24 grid-cols-3 items-center justify-items-center landscape:h-auto landscape:grid-cols-1 landscape:gap-2 landscape:pb-1">
            <div className="flex min-h-14 items-center">
              {last ? (
                <div key={last.id} className="appear relative size-14">
                  <Picture src={last.url} alt={t("Your last photo")} className="size-full rounded-2xl object-cover" />
                  <span className="absolute -top-1.5 -right-1.5 flex h-6 min-w-6 items-center justify-center rounded-full bg-bar-on px-1.5 text-xs font-bold text-[#4d1525]" aria-label={t("{n} taken", { n: taken.length })}>{taken.length}</span>
                </div>
              ) : !series && (
                <Round label={t("Choose a photo you already have")} onClick={() => onPick(false)}><Images className="size-5" aria-hidden /></Round>
              )}
            </div>
            <Shutter disabled={phase !== "on"} good={view.good} progress={view.progress} onClick={() => void take()} />
            {taken.length > 0 ? <Choice main onClick={onClose}>{t("Done")}</Choice> : <span />}
          </div>
        </div>
      </div>
    </Screen>
  );
}

/** A little room between the item and the frame around it. */
function around({ x, y, width, height }: Box): Box {
  const [left, top] = [Math.max(0.015, x - 0.03), Math.max(0.012, y - 0.022)];
  return { x: left, y: top, width: Math.min(0.985, x + width + 0.03) - left, height: Math.min(0.988, y + height + 0.022) - top };
}

/** Covers everything, and stays dark in the light theme too, so the picture is easy to see. */
function Screen({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  const ref = useModal();
  return (
    <dialog
      ref={ref}
      aria-label={label}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation(); // it can be open on top of a sheet
        onClose();
      }}
      className="m-0 h-dvh max-h-none w-screen max-w-none overflow-hidden bg-[#15080c] p-0 text-white [--accent:#cfe2f6]"
    >
      <div className="flex h-full flex-col px-[max(0.75rem,env(safe-area-inset-left))] pt-[env(safe-area-inset-top)] pb-[max(0.5rem,env(safe-area-inset-bottom))] landscape:flex-row landscape:gap-3 landscape:pt-2">{children}</div>
    </dialog>
  );
}

/** As large as fits, in the shape the photo gets. */
function Fitted({ ratio, children }: { ratio: number; children: ReactNode }) {
  return (
    <div className="@container-size grid min-h-0 min-w-0 flex-1 place-items-center">
      <div className="relative overflow-hidden rounded-[1.75rem] bg-black" style={{ aspectRatio: ratio, width: `min(100cqw, ${ratio * 100}cqh)` }}>{children}</div>
    </div>
  );
}

const CORNERS = [
  "top-0 left-0 rounded-tl-2xl border-t-3 border-l-3", "top-0 right-0 rounded-tr-2xl border-t-3 border-r-3",
  "bottom-0 left-0 rounded-bl-2xl border-b-3 border-l-3", "right-0 bottom-0 rounded-br-2xl border-r-3 border-b-3",
];
const EDGES: Record<Side, string> = { top: "inset-x-0 top-0 h-1.5", bottom: "inset-x-0 bottom-0 h-1.5", left: "inset-y-0 left-0 w-1.5", right: "inset-y-0 right-0 w-1.5" };

/** Corners that settle around the item, and a line where it runs out of the picture. */
function Brackets({ view: { box, cut, good } }: { view: View }) {
  const share = (value: number) => `${value * 100}%`;
  return (
    <div aria-hidden>
      <div className="absolute transition-all duration-200 ease-out" style={{ left: share(box.x), top: share(box.y), width: share(box.width), height: share(box.height) }}>
        {CORNERS.map((corner) => <span key={corner} className={`absolute size-9 drop-shadow-[0_0_2px_rgb(21_8_12/0.6)] transition-colors ${corner} ${good ? "border-bar-on" : "border-white"}`} />)}
      </div>
      {cut.map((side) => <span key={side} className={`absolute bg-[#efc06a] ${EDGES[side]}`} />)}
    </div>
  );
}

/** A ball that rolls to the low side, and rests in the ring when the phone is held right. */
function Level({ tilt }: { tilt: Tilt }) {
  const reach = 2.6; // rem at 30 degrees
  const length = Math.hypot(tilt.x, tilt.y) || 1;
  const far = (Math.min(tilt.degrees, 30) / 30) * reach;
  return (
    <div aria-hidden className="absolute top-1/2 left-1/2 size-9 -translate-1/2 rounded-full border-2 border-white/80">
      <span
        className={`absolute top-1/2 left-1/2 size-5 rounded-full transition-transform duration-150 ${isSteep(tilt.degrees) ? "bg-[#efc06a]" : "bg-white/80"}`}
        style={{ transform: `translate(-50%, -50%) translate(${(tilt.x / length) * far}rem, ${(tilt.y / length) * far}rem)` }}
      />
    </div>
  );
}

function Shutter({ disabled, good, progress, onClick }: { disabled: boolean; good: boolean; progress: number; onClick: () => void }) {
  return (
    <button type="button" aria-label={t("Take the photo")} disabled={disabled} onClick={onClick} className="relative size-20 rounded-full transition active:scale-95 disabled:opacity-40">
      <svg viewBox="0 0 80 80" className="absolute inset-0 -rotate-90" aria-hidden>
        <circle cx="40" cy="40" r="37" fill="none" stroke="rgb(255 255 255 / 0.35)" strokeWidth="4" />
        <circle cx="40" cy="40" r="37" fill="none" stroke="#cfe2f6" strokeWidth="4" strokeLinecap="round" pathLength={1} strokeDasharray={1} strokeDashoffset={1 - progress} opacity={progress > 0 ? 1 : 0} className="transition-[stroke-dashoffset] duration-150 ease-linear" />
      </svg>
      <span className={`absolute inset-2 rounded-full transition-colors ${good ? "bg-bar-on" : "bg-white"}`} />
    </button>
  );
}

function Round({ label, on = false, onClick, children }: { label: string; on?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} className={`flex size-11 shrink-0 items-center justify-center rounded-full transition active:scale-90 ${on ? "bg-bar-on text-[#4d1525]" : "bg-white/12 text-white"}`}>
      {children}
    </button>
  );
}

function Added({ said, children }: { said: string; children: ReactNode }) {
  return <span className="flex items-center gap-1.5 px-2 text-sm font-semibold text-bar-on"><Check className="size-4" aria-hidden /><span aria-hidden>{children}</span><span className="sr-only">{said}</span></span>;
}

function Chip({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return <button type="button" onClick={onClick} className="flex min-h-11 items-center gap-1.5 rounded-full bg-white/12 px-3 text-sm font-semibold whitespace-nowrap max-[22.4rem]:[&_svg]:hidden transition active:scale-95">{children}</button>;
}

function Choice({ main = false, onClick, children }: { main?: boolean; onClick: () => void; children: ReactNode }) {
  return <button type="button" onClick={onClick} className={`min-h-12 rounded-full px-5 text-[0.9375rem] font-semibold whitespace-nowrap transition active:scale-[0.97] ${main ? "bg-bar-on text-[#4d1525]" : "bg-white/12 text-white"}`}>{children}</button>;
}

/** Shows a photo that could be better, and leaves it to you. */
function Verdict({ url, problem, onAgain, onKeep }: { url: string; problem: string; onAgain: () => void; onKeep: () => void }) {
  return (
    <>
      <div className="flex min-h-0 min-w-0 flex-1 items-center justify-center">
        <Picture src={url} alt={t("The photo you just took")} className="max-h-full max-w-full rounded-[1.75rem] object-contain" />
      </div>
      <div className="mx-auto w-full max-w-md shrink-0 pt-4 pb-2 landscape:my-auto landscape:w-72">
        <p role="alert" className="text-center text-lg font-medium text-balance">{problem}</p>
        <div className="mt-4 grid grid-cols-2 gap-3 landscape:grid-cols-1">
          <Choice onClick={onKeep}>{t("Use it anyway")}</Choice>
          <Choice main onClick={onAgain}>{t("Take it again")}</Choice>
        </div>
      </div>
    </>
  );
}
