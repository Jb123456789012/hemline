"use client";

import { Camera, Check, CheckCheck, ChevronDown, Repeat2, Images, RefreshCw, ScanLine, Shirt, ShoppingBag, Trash2 } from "lucide-react";
import Link from "next/link";
import { startTransition, useCallback, useEffect, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { useBuyCheck } from "@/components/buy-check";
import { useCamera } from "@/components/camera";
import { Picture } from "@/components/picture";
import { RotateButtons } from "@/components/rotate-buttons";
import { TagForm } from "@/components/tag-form";
import { ACTION_MS, useToast } from "@/components/toast";
import { cloth, itemName } from "@/components/garment";
import { Button, buttonClass, Notice, PageTitle, ProviderBadge, Row, Sheet } from "@/components/ui";
import { api, errorText } from "@/lib/api";
import { hasLiveCamera, isTouch } from "@/lib/camera";
import { EMPTY_TAGS } from "@/lib/clothes";
import { later, plural, rich, t } from "@/lib/i18n";
import { stillNeeded } from "@/lib/looks";
import { refresh, shared, useStore } from "@/lib/store";
import type { ClothingTags, Draft, Turn } from "@/lib/types";
import { word } from "@/lib/words";
import { BasicsSheet } from "./basics-sheet";

type Stage = "waiting" | "cutting" | "tagging" | "review" | "saving" | "failed";

interface Entry {
  key: string;
  name: string;
  stage: Stage;
  file: File | null;
  /** The photo itself, shown until its background is gone. */
  preview: string | null;
  draft: Draft | null;
  message: string | null;
  /** A picture of its back, if there is one. */
  back: string | null;
  /** The other scan that picture is from. It's hidden, and becomes a part of this one when this one is saved. */
  backOf: string | null;
}

const STAGE_TEXT: Partial<Record<Stage, string>> = {
  get waiting() { return t("Waiting"); },
  get cutting() { return t("Removing the background"); },
  get tagging() { return t("Figuring out what it is"); },
};

const formId = (entry: Entry) => `scan-${entry.key}`;

const TIPS = [
  later("Lay one item flat on a plain surface in a different color."),
  later("Get the whole item in the photo, including the sleeves."),
  later("Use good light and hold your phone directly above it."),
  later("Keep the label visible to have the brand and size filled in."),
];

// Scans go on while you look at another screen.
const scans = shared<Entry[]>([]);
const savedCount = shared(0);
const setEntries = scans.set;
let queue: Promise<void> = Promise.resolve();
const labels = new Map<string, File>(); // close-ups that still have to be read, by the scan they belong to
const takenBack = new Set<string>();
const backs = new Map<string, File>(); // photos of the back whose scan doesn't exist yet
const sending = new Map<string, Promise<unknown>>(); // photos of the back on their way

export function Scanner() {
  const { notify, fail } = useToast();
  const entries = scans.use();
  const saved = savedCount.use();
  const { data: items } = useStore("items");
  const [aiReady, setAiReady] = useState<boolean | null>(null);
  const [dragging, setDragging] = useState(false);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [basics, setBasics] = useState(false);
  const [plainCamera, setPlainCamera] = useState(false); // a phone that could have the live one at another address
  const galleryInput = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const batch = useRef(new Set<string>()); // being saved together
  const batchFailed = useRef(false);
  const leaving = useRef(new Map<string, () => void>()); // discarded, but can still be undone

  const patch = useCallback((key: string, change: Partial<Entry>) => {
    setEntries((list) => list.map((e) => (e.key === key ? { ...e, ...change } : e)));
  }, []);

  useEffect(() => {
    // From a button on another screen that promised them.
    if (window.location.hash === "#basics") setBasics(true);
    setPlainCamera(isTouch() && !hasLiveCamera());
    let active = true;
    api.status().then((s) => active && setAiReady(s.aiReady)).catch(() => undefined);
    // Pick up scans that were left unreviewed.
    api
      .drafts()
      .then((drafts) => {
        if (!active) return;
        setEntries((list) => {
          const known = new Set(list.map((e) => e.draft?.id));
          const restored = drafts
            .filter((d) => !known.has(d.id))
            .map<Entry>((d) => ({ key: d.id, name: t("Earlier scan"), stage: "review", file: null, preview: null, draft: d, message: null, back: d.backUrl, backOf: null }));
          return [...list, ...restored];
        });
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  // Leaving the page ends the time to undo.
  useEffect(() => {
    const waiting = leaving.current;
    return () => {
      for (const finish of [...waiting.values()]) finish();
    };
  }, []);

  const tag = useCallback(
    async (key: string, draft: Draft) => {
      patch(key, { stage: "tagging", draft, message: null });
      try {
        patch(key, { stage: "review", draft: await api.tagDraft(draft.id) });
      } catch (error) {
        patch(key, { stage: "review", message: t("{error} You can fill in the details yourself.", { error: errorText(error) }) });
      }
    },
    [patch],
  );

  /** Doesn't wait in the queue with the scans: the photo is only stored, and its background goes after saving. */
  const sendBack = useCallback(
    (key: string, draftId: string, photo: File) => {
      const sent = (sending.get(key) ?? Promise.resolve()).catch(() => undefined).then(() => api.addDraftBack(draftId, photo));
      sending.set(key, sent);
      sent.catch((error: unknown) => {
        if (sending.get(key) !== sent) return;
        patch(key, { back: null });
        fail(new Error(t("The photo of the back couldn't be added. {error}", { error: errorText(error) })));
      }).finally(() => {
        if (sending.get(key) === sent) sending.delete(key);
      });
    },
    [patch, fail],
  );

  function addBack(key: string, photo: File) {
    const entry = scans.get().find((e) => e.key === key);
    if (!entry) return;
    patch(key, { back: URL.createObjectURL(photo), backOf: null });
    if (entry.draft) sendBack(key, entry.draft.id, photo);
    else backs.set(key, photo);
  }

  function removeBack(entry: Entry) {
    patch(entry.key, { back: null, backOf: null });
    const { draft } = entry;
    if (backs.delete(entry.key) || entry.backOf || !draft) return;
    void (sending.get(entry.key) ?? Promise.resolve()).catch(() => undefined).then(() => api.removeDraftBack(draft.id)).catch(fail);
  }

  const process = useCallback(
    async (key: string, file: File) => {
      if (takenBack.has(key)) return;
      patch(key, { stage: "cutting", message: null });
      let draft: Draft;
      try {
        draft = await api.scan(file);
      } catch (error) {
        patch(key, { stage: "failed", message: errorText(error) });
        return;
      }
      if (takenBack.has(key)) return void api.discardDraft(draft.id).catch(() => undefined);
      patch(key, { draft });
      const back = backs.get(key);
      if (back && backs.delete(key)) sendBack(key, draft.id, back);
      // Check now rather than at page load, in case a key was added in another tab.
      const ready = await api.status().then((s) => s.aiReady).catch(() => false);
      setAiReady(ready);
      const label = labels.get(key);
      if (ready && label && labels.delete(key)) await api.addLabel(draft.id, label).catch(() => undefined);
      if (ready) await tag(key, draft);
      else patch(key, { stage: "review", draft });
    },
    [patch, tag, sendBack],
  );

  // One photo at a time: background removal uses every CPU core, and free tiers limit requests per minute.
  const enqueue = useCallback(
    (key: string, file: File) => {
      queue = queue.then(() => process(key, file));
    },
    [process],
  );

  /** The label is read along with the photo when that hasn't happened yet, and by itself when it has. */
  function addLabel(key: string, photo: File) {
    labels.set(key, photo);
    queue = queue.then(async () => {
      const draft = scans.get().find((e) => e.key === key)?.draft;
      if (!labels.delete(key) || !draft) return;
      patch(key, { stage: "tagging" });
      try {
        patch(key, { stage: "review", draft: await api.addLabel(draft.id, photo) });
      } catch (error) {
        patch(key, { stage: "review", message: t("The label couldn't be read. {error}", { error: errorText(error) }) });
      }
    });
  }

  function takeBack(key: string) {
    takenBack.add(key);
    labels.delete(key);
    backs.delete(key);
    const draft = scans.get().find((e) => e.key === key)?.draft;
    setEntries((list) => list.filter((e) => e.key !== key));
    if (draft) void api.discardDraft(draft.id).catch(() => undefined);
  }

  const buyCheck = useBuyCheck();
  const camera = useCamera({
    onPhoto: (photo) => addFiles([photo])[0],
    series: { onLabel: aiReady === false ? null : addLabel, onBack: addBack, onTakeBack: takeBack },
  });
  const backFor = useRef<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null); // which item they are choosing the back of
  const backCamera = useCamera({ onPhoto: (photo) => void (backFor.current && addBack(backFor.current, photo)) });

  function takeBackPhoto(key: string) {
    backFor.current = key;
    setAsking(null);
    backCamera.open();
  }

  /** When the front and back were uploaded together, the back is already here. */
  function askForBack(key: string) {
    if (othersFor(key).length > 0) startTransition(() => setAsking(key));
    else takeBackPhoto(key);
  }

  function chooseBack(key: string, other: Entry) {
    patch(key, { back: other.draft?.cutoutUrl ?? null, backOf: other.key });
    startTransition(() => setAsking(null));
  }

  function choose(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    addFiles(files);
  }

  function drop(event: DragEvent) {
    event.preventDefault();
    setDragging(false);
    const files = Array.from(event.dataTransfer.files).filter((f) => f.type.startsWith("image/") || /\.hei[cf]$/i.test(f.name));
    if (files.length) addFiles(files);
    else if (event.dataTransfer.files.length) fail(new Error(t("Only photos can be scanned.")));
  }

  function addFiles(files: File[]): string[] {
    const added = files.map<Entry>((file) => ({
      key: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      name: file.name,
      stage: "waiting",
      file,
      preview: URL.createObjectURL(file),
      draft: null,
      message: null,
      back: null,
      backOf: null,
    }));
    setEntries((list) => [...list, ...added]);
    for (const entry of added) if (entry.file) enqueue(entry.key, entry.file);
    return added.map((entry) => entry.key);
  }

  async function save(entry: Entry, tags: ClothingTags) {
    if (!entry.draft) return;
    patch(entry.key, { stage: "saving" });
    try {
      await sending.get(entry.key);
      const other = scans.get().find((e) => e.key === entry.backOf);
      await api.saveDraft(entry.draft.id, tags, other?.draft?.id);
      setEntries((list) => list.filter((e) => e.key !== entry.key && e.key !== other?.key));
      savedCount.set((count) => count + 1);
      void refresh("items");
      void refresh("status");
      setOpenKey(null);
      if (batch.current.delete(entry.key)) {
        if (batch.current.size === 0) notify(batchFailed.current ? t("The others were added to your closet") : t("All added to your closet"));
      } else {
        notify(t("Added to your closet"));
        showNext();
      }
    } catch (error) {
      if (batch.current.delete(entry.key)) batchFailed.current = true;
      patch(entry.key, { stage: "review" });
      fail(error);
    }
  }

  /** The Save button is at the end of a long form, and the next item starts at the top. */
  function showNext() {
    requestAnimationFrame(() => {
      if (list.current && list.current.getBoundingClientRect().top < 0) list.current.scrollIntoView({ block: "start" });
    });
  }

  /** Submits the forms themselves, so anything typed in them is kept. */
  function saveAll(ready: Entry[]) {
    const forms = ready.flatMap((entry) => {
      const form = document.getElementById(formId(entry));
      return form instanceof HTMLFormElement && form.checkValidity() ? [{ key: entry.key, form }] : [];
    });
    batch.current = new Set(forms.map(({ key }) => key));
    batchFailed.current = false;
    for (const { form } of forms) form.requestSubmit();
  }

  async function rotate(entry: Entry, degrees: Turn) {
    if (!entry.draft) return;
    try {
      patch(entry.key, { draft: await api.rotateDraft(entry.draft.id, degrees) });
    } catch (error) {
      fail(error);
    }
  }

  function discard(entry: Entry) {
    const position = entries.findIndex((e) => e.key === entry.key);
    setEntries((all) => all.filter((e) => e.key !== entry.key));
    const { draft } = entry;
    if (!draft) return;
    const finish = () => {
      clearTimeout(timer);
      if (leaving.current.delete(entry.key)) void api.discardDraft(draft.id).catch(fail);
    };
    const timer = setTimeout(finish, ACTION_MS);
    leaving.current.set(entry.key, finish);
    showNext();
    notify(t("Scan discarded"), {
      label: t("Undo"),
      run: () => {
        if (!leaving.current.delete(entry.key)) return;
        clearTimeout(timer);
        setEntries((all) => [...all.slice(0, position), entry, ...all.slice(position)]);
        setOpenKey(entry.key);
      },
    });
  }

  const usedAsBack = new Set(entries.map((e) => e.backOf));
  const visible = entries.filter((e) => !usedAsBack.has(e.key));
  const reviewable = visible.filter((e) => e.draft && (e.stage === "review" || e.stage === "saving"));
  const current = reviewable.find((e) => e.key === openKey) ?? reviewable[0];
  // Only what the AI filled in without trouble. The rest deserves a look.
  const ready = reviewable.filter((e) => e.stage === "review" && e.draft?.tags && !e.draft.warning && !e.message);
  const busiest = entries.find((e) => e.stage === "cutting" || e.stage === "tagging");
  const working = entries.filter((e) => e.stage === "waiting" || e.stage === "cutting" || e.stage === "tagging").length;
  const othersFor = (key: string) => reviewable.filter((e) => e.key !== key && e.stage === "review" && !e.back);
  const summary = [
    reviewable.length > 0 && t("{n} to check", { n: reviewable.length }),
    working > 0 && t("{working} in progress", { working }),
    saved > 0 && t("{saved} added", { saved }),
  ].filter(Boolean).join(", ");

  return (
    <div
      className="min-h-[70svh]"
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={drop}
    >
      <PageTitle title={t("Add clothes")} />
      <div className="grid grid-cols-2 gap-3">
        <button
          type="button"
          onClick={camera.open}
          className={`flex flex-col items-center justify-center gap-3 rounded-[1.75rem] bg-bar p-4 text-lg font-semibold text-white transition active:scale-[0.98] pointer-fine:hidden ${entries.length ? "min-h-24" : "min-h-40"}`}
        >
          <Camera className="size-8" strokeWidth={1.6} aria-hidden />
          {t("Take a photo")}
        </button>
        <button
          type="button"
          onClick={() => galleryInput.current?.click()}
          className={`flex flex-col items-center justify-center gap-3 rounded-[1.75rem] bg-bar-on p-4 text-lg font-semibold text-[#4d1525] transition active:scale-[0.98] pointer-fine:col-span-2 ${
            entries.length ? "min-h-24 pointer-fine:min-h-32" : "min-h-40 pointer-fine:min-h-72"
          } ${dragging ? "scale-[1.01] outline-3 outline-offset-4 outline-accent" : ""}`}
        >
          <Images className="size-8" strokeWidth={1.6} aria-hidden />
          <span><span className="pointer-fine:hidden">{t("Choose photos")}</span><span className="hidden pointer-fine:inline">{t("Choose photos or drop them here")}</span></span>
        </button>
      </div>
      {camera.screens}
      {asking && (
        <Sheet title={t("Which photo shows the back?")} onClose={() => setAsking(null)}>
          <p className="text-muted">{t("Tap it if you already added it, or use another photo.")}</p>
          <ul className="mt-4 grid grid-cols-3 gap-2.5 sm:grid-cols-4">
            {othersFor(asking).map((other) => (
              <li key={other.key}>
                <button type="button" aria-label={other.draft?.tags?.subCategory ? itemName(other.draft.tags) : other.name} onClick={() => chooseBack(asking, other)} className="stage block aspect-square w-full rounded-3xl p-2.5 transition active:scale-95" style={cloth((other.draft?.tags ?? other.draft?.guess)?.primaryColor ?? "")}>
                  <Picture src={other.draft?.cutoutUrl ?? ""} alt="" className="garment size-full object-contain" />
                </button>
              </li>
            ))}
          </ul>
          <Button className="mt-5 w-full" icon={<Camera className="size-4" aria-hidden />} onClick={() => takeBackPhoto(asking)}>{t("Use another photo")}</Button>
        </Sheet>
      )}
      {backCamera.screens}
      {buyCheck.sheet}
      <input ref={galleryInput} type="file" accept="image/*" multiple hidden onChange={choose} />
      {entries.length === 0 && (
        <div className="mt-3 rounded-[1.75rem] bg-panel p-2">
          {plainCamera && <Row icon={ScanLine} title={t("Get the guided camera")} detail={t("It gives you tips and takes the photo for you")} href="/settings/phone" />}
          <Row icon={Shirt} title={t("Add basics without a photo")} opens detail={t("Tap the tees, jeans and sneakers you own")} onClick={() => startTransition(() => setBasics(true))} />
          {items && items.length > 0 && <Row icon={ShoppingBag} title={t("Thinking of buying something?")} opens detail={t("See if it goes with your clothes")} onClick={buyCheck.open} />}
        </div>
      )}
      {basics && (
        <BasicsSheet
          onClose={() => startTransition(() => setBasics(false))}
          onAdded={(count) => {
            savedCount.set((total) => total + count);
            notify(count === 1 ? t("Added to your closet") : t("{count} items added to your closet", { count }));
          }}
        />
      )}
      {entries.length === 0 ? (
        <section className="mt-7">
          <h2 className="text-3xl font-medium">{saved > 0 ? t("All done") : t("For the best photos")}</h2>
          {saved > 0 ? (
            <>
              <p className="mt-2 text-muted">{plural(saved, "{n} item added.", "{n} items added.")} {items && stillNeeded(items).length > 0 ? t("Add a {category} to get your first outfit.", { category: word(stillNeeded(items)[0] ?? "") }) : t("Add more, or see some outfits.")}</p>
              <div className="mt-4 flex flex-wrap gap-2">
                {items && stillNeeded(items).length === 0 && <Link href="/" transitionTypes={["back"]} className={buttonClass("primary", "grow sm:grow-0")}>{t("See what to wear")}</Link>}
                <Link href="/closet" transitionTypes={["forward"]} className={buttonClass("secondary", "grow sm:grow-0")}>{t("See your closet")}</Link>
              </div>
            </>
          ) : (
            <ul className="mt-3 space-y-2.5 text-muted">
              {TIPS.map((tip) => (
                <li key={tip} className="flex gap-2.5"><Check className="mt-1 size-4 shrink-0 text-accent" aria-hidden />{t(tip)}</li>
              ))}
            </ul>
          )}
        </section>
      ) : (
        <div className="mt-3 flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <p className="text-muted" role="status">{summary}</p>
          {ready.length > 1 && (
            <Button icon={<CheckCheck className="size-4" aria-hidden />} onClick={() => saveAll(ready)}>
              {t("Save all {n} to closet", { n: ready.length })}
            </Button>
          )}
        </div>
      )}

      {aiReady === false && (
        <p className="mt-5 text-sm text-muted">
          {rich("Want names, brands and sizes filled in for you? <ai>Connect a free AI helper</ai>. It takes about a minute.", {
            ai: (text) => <Link href="/settings/ai" transitionTypes={["forward"]} className="font-semibold text-accent underline underline-offset-4">{text}</Link>,
          })}
        </p>
      )}

      <ul ref={list} className="mt-4 scroll-mt-4 space-y-5 md:scroll-mt-24">
        {visible.map((entry) => (
          <li key={entry.key} className="rise">
            {entry.draft && (entry.stage === "review" || entry.stage === "saving") ? (
              <>
              {entry !== current && (
                <button type="button" onClick={() => setOpenKey(entry.key)} className="flex w-full items-center gap-4 rounded-3xl text-left transition active:scale-[0.98]">
                  <span className="stage flex size-20 shrink-0 items-center justify-center rounded-3xl" style={cloth((entry.draft.tags ?? entry.draft.guess)?.primaryColor ?? "")}>
                    <Picture src={entry.draft.cutoutUrl} alt="" className="garment size-full object-contain p-2" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{entry.draft.tags?.subCategory ? itemName(entry.draft.tags) : entry.name}</span>
                    <span className="block text-sm text-muted">{t("Ready to check")}</span>
                  </span>
                  <ChevronDown className="size-5 text-muted" aria-hidden />
                </button>
              )}
              {/* Kept mounted, so switching between items never loses what was typed. */}
              <div hidden={entry !== current}>
              <Review
                entry={entry}
                draft={entry.draft}
                canTag={aiReady === true}
                onTag={(draft) => void tag(entry.key, draft)}
                onRotate={(degrees) => rotate(entry, degrees)}
                onAddBack={() => askForBack(entry.key)}
                onRemoveBack={() => removeBack(entry)}
                onSave={(tags) => void save(entry, tags)}
                onDiscard={() => discard(entry)}
              />
              </div>
              </>
            ) : (
              <div className={entry === busiest && !current ? "" : "flex items-center gap-4"}>
                <div className={`stage relative shrink-0 overflow-hidden ${entry === busiest && !current ? "mx-auto mb-4 h-[min(52svh,28rem)] max-w-lg rounded-[1.75rem]" : "size-20 rounded-3xl"} ${entry === busiest ? "sweep" : ""}`} style={cloth("light blue")}>
                  {entry.draft ? (
                    <Picture src={entry.draft.cutoutUrl} alt="" className="appear garment size-full object-contain p-[8%]" />
                  ) : entry.preview && (
                    // Some phones take photos in a format the browser can't show.
                    <Picture src={entry.preview} alt="" onError={(event) => (event.currentTarget.hidden = true)} className="size-full object-cover" />
                  )}
                </div>
                <div className="min-w-0 flex-1" role="status">
                  <p className={`font-semibold ${entry === busiest && !current ? "text-center font-display text-2xl font-medium" : ""} ${entry.stage === "failed" ? "text-bad" : ""}`}>
                    {entry.message ?? STAGE_TEXT[entry.stage]}
                  </p>
                  {!(entry === busiest && !current) && <p className="truncate text-sm text-muted">{entry.name}</p>}
                  {entry.stage !== "failed" && <div className={entry === busiest && !current ? "flex justify-center" : ""}><Back url={entry.back} onAdd={() => askForBack(entry.key)} onRemove={() => removeBack(entry)} /></div>}
                </div>
                {entry.stage === "failed" && (
                  <div className="flex flex-wrap justify-end gap-2">
                    {entry.file && (
                      <Button
                        onClick={() => {
                          patch(entry.key, { stage: "waiting", message: null });
                          if (entry.file) enqueue(entry.key, entry.file);
                        }}
                      >
                        {t("Retry")}
                      </Button>
                    )}
                    <Button variant="quiet" onClick={() => discard(entry)}>{t("Remove")}</Button>
                  </div>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** For whoever wants the back in their closet too. Everyone else can leave it alone. */
function Back({ url, disabled = false, onAdd, onRemove }: { url: string | null; disabled?: boolean; onAdd: () => void; onRemove: () => void }) {
  if (!url) {
    return (
      <button type="button" disabled={disabled} onClick={onAdd} className="inline-flex min-h-9 items-center gap-1.5 text-sm font-semibold text-accent">
        <Repeat2 className="size-3.5" aria-hidden /> {t("Add the back")}
      </button>
    );
  }
  return (
    <span className="appear inline-flex min-h-9 items-center gap-2 text-sm">
      <Picture src={url} alt="" onError={(event) => (event.currentTarget.hidden = true)} className="size-9 rounded-lg bg-tile object-cover" />
      <span className="font-medium">{t("Back added")}</span>
      <button type="button" disabled={disabled} aria-label={t("Remove the photo of the back")} onClick={onRemove} className="min-h-9 px-1 font-semibold text-accent">{t("Remove")}</button>
    </span>
  );
}

interface ReviewProps {
  entry: Entry;
  draft: Draft;
  canTag: boolean;
  onTag: (draft: Draft) => void;
  onRotate: (degrees: Turn) => Promise<void>;
  onAddBack: () => void;
  onRemoveBack: () => void;
  onSave: (tags: ClothingTags) => void;
  onDiscard: () => void;
}

function Review({ entry, draft, canTag, onTag, onRotate, onAddBack, onRemoveBack, onSave, onDiscard }: ReviewProps) {
  const [turning, setTurning] = useState(false);

  async function rotate(degrees: Turn) {
    setTurning(true);
    await onRotate(degrees);
    setTurning(false);
  }

  return (
    <div className="grid gap-6 *:min-w-0 sm:grid-cols-[1fr_1.15fr] sm:gap-9">
      <div>
        <div className="stage relative flex items-center justify-center rounded-[1.75rem] p-6 max-sm:h-[clamp(11rem,38svh,22rem)] sm:aspect-[4/5]" style={cloth((draft.tags ?? draft.guess)?.primaryColor ?? "")}>
          <Picture src={draft.cutoutUrl} alt={t("Scanned item with the background removed")} className="appear garment size-full object-contain" />
          <RotateButtons disabled={turning || entry.stage === "saving"} onRotate={(degrees) => void rotate(degrees)} />
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
          <ProviderBadge provider={draft.provider ?? ""} model={draft.model} />
          {canTag && (
            <button type="button" onClick={() => onTag(draft)} className="inline-flex min-h-9 items-center gap-1.5 text-sm font-semibold text-accent">
              <RefreshCw className="size-3.5" aria-hidden /> {draft.tags ? t("Fill in again") : t("Fill in details")}
            </button>
          )}
          <Back url={entry.back} disabled={entry.stage === "saving"} onAdd={onAddBack} onRemove={onRemoveBack} />
        </div>
      </div>
      <div className="space-y-4">
        {draft.warning && <Notice>{draft.warning}</Notice>}
        {entry.message && <Notice tone="bad">{entry.message}</Notice>}
        {!draft.tags && draft.guess && !entry.message && <p className="text-muted">{t("The type and color are a guess based on the photo. Check them before you save.")}</p>}
        <TagForm id={formId(entry)} pinned="page" initial={draft.tags ?? draft.guess ?? EMPTY_TAGS} onSubmit={onSave}>
          <Button type="submit" variant="primary" busy={entry.stage === "saving"} className="flex-1 sm:flex-none">{t("Save to closet")}</Button>
          <Button variant="quiet" disabled={entry.stage === "saving"} icon={<Trash2 className="size-4" aria-hidden />} onClick={onDiscard}>{t("Discard")}</Button>
        </TagForm>
      </div>
    </div>
  );
}
