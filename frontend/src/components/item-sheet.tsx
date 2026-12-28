"use client";

import { Archive, Camera, Check, Dices, Droplets, Repeat2, Lightbulb, LoaderCircle, Moon, Pencil, Ruler, Scissors, Sparkles, Tag, Trash2, WandSparkles, WashingMachine, Wind, type LucideIcon } from "lucide-react";
import { useEffect, useState, ViewTransition } from "react";
import { api } from "@/lib/api";
import { isToday, lastWorn, listed, sentenceCase, swatch } from "@/lib/format";
import { careFor } from "@/lib/care";
import { canFlatten as canBeFlat, money } from "@/lib/looks";
import { dropItem, putItem, refresh, reload, useStore } from "@/lib/store";
import { SEASONS, WARMTH, type ClothingTags, type FitSays, type Item, type Turn } from "@/lib/types";
import { range, valueOf } from "@/lib/value";
import { useCamera } from "./camera";
import { ItemCondition } from "./item-condition";
import { cloth, itemName } from "./garment";
import { useItems } from "./item-provider";
import { Picture } from "./picture";
import { RotateButtons } from "./rotate-buttons";
import { CARRY } from "./screen";
import { TagForm } from "./tag-form";
import { useToast } from "./toast";
import { Button, Segmented, Sheet } from "./ui";

type Action = "save" | "wear" | "delete" | "recut" | "label" | "rotate" | "picture" | "flatten" | "wash" | "fit" | "photo" | "back";

interface ItemSheetProps {
  initial: Item;
  from: string;
  onClose: () => void;
  onStyle: (item: Item) => void;
  onMix: (item: Item) => void;
}

export function ItemSheet({ initial, from, onClose, onStyle, onMix }: ItemSheetProps) {
  const { notify, fail } = useToast();
  const { flatten } = useItems();
  const item = useStore("items").data?.find((i) => i.id === initial.id) ?? initial;
  const [busy, setBusy] = useState<Action | null>(null);
  const [editing, setEditing] = useState(false);
  const [edited, setEdited] = useState(false);
  const [asking, setAsking] = useState<"leave" | "delete" | "back" | null>(null);
  const [side, setSide] = useState<"front" | "back">("front");
  const back = side === "back" && item.backUrl !== "";
  const wornToday = isToday(item.lastWornAt);
  const flattening = !flatten.running || !flatten.status?.itemIds.includes(item.id) ? null : flatten.status.currentId === item.id ? "now" : "waiting";
  const canFlatten = canBeFlat(item);
  const forNight = item.category === "pajamas"; // so not for outfits

  async function run(kind: Action, action: () => Promise<void>) {
    setBusy(kind);
    try {
      await action();
    } catch (error) {
      fail(error);
    } finally {
      setBusy(null);
    }
  }

  const save = (tags: ClothingTags) =>
    run("save", async () => {
      putItem(await api.updateItem(item.id, tags));
      notify("Changes saved");
      setEdited(false);
      setEditing(false);
      if (asking === "leave") onClose();
    });
  const wear = () =>
    run("wear", async () => {
      putItem(await (wornToday ? api.unwearItem(item.id) : api.wearItem(item.id)));
      void reload("lately");
    });
  const wash = () => run("wash", async () => putItem(await api.washItem(item.id, !item.inWash)));
  const sayFit = (says: FitSays) => run("fit", async () => putItem(await api.sayFit(item.id, says)));
  const camera = useCamera({
    onPhoto: (photo) =>
      void run("photo", async () => {
        putItem(await api.replacePhoto(item.id, photo));
        notify("Photo replaced");
      }),
  });
  const backCamera = useCamera({
    onPhoto: (photo) =>
      void run("back", async () => {
        putItem(await api.setBack(item.id, photo));
        setSide("back");
      }),
  });
  const removeBack = () =>
    run("back", async () => {
      putItem(await api.removeBack(item.id));
      setAsking(null);
      setSide("front");
      notify("Photo of the back removed");
    });
  // Its background is removed after it was added. Until then the photo itself is shown.
  const cutting = item.backUrl !== "" && !item.backReady;
  useEffect(() => {
    if (!cutting) return;
    const timer = setInterval(() => void refresh("items"), 3000);
    return () => clearInterval(timer);
  }, [cutting]);
  const recut = () =>
    run("recut", async () => {
      putItem(await api.recutItem(item.id));
      notify("Background removed again");
    });
  const rotate = (degrees: Turn) => run("rotate", async () => putItem(await api.rotateItem(item.id, degrees, back ? "back" : "front")));
  const choose = (showFlat: boolean) => run("picture", async () => putItem(await api.choosePicture(item.id, showFlat)));
  const readLabel = () =>
    run("label", async () => {
      const next = await api.readLabel(item.id);
      putItem(next);
      const found = [next.brand, next.size && `size ${next.size}`, next.printText && `“${next.printText}”`, next.printAbout].filter(Boolean);
      notify(found.length > 0 ? `Found: ${found.join(", ")}` : "No text found in this photo");
    });
  const remove = () =>
    run("delete", async () => {
      await api.deleteItem(item.id);
      notify("Item deleted");
      onClose();
      dropItem(item.id);
      void refresh("status");
    });

  return (
    <Sheet title={itemName(item)} onClose={() => (edited ? setAsking("leave") : onClose())} wide>
      {/* On a phone everything is in one column, with what you do most right under the picture. */}
      <div className="grid gap-5 *:min-w-0 sm:grid-cols-[1.1fr_1fr] sm:gap-8">
        <div className="max-sm:contents">
          <div className={`stage relative min-w-0 rounded-3xl max-sm:order-1 sm:aspect-[4/5] ${editing ? "max-sm:h-36" : "max-sm:h-[clamp(11rem,38svh,22rem)]"}`} style={cloth(item.primaryColor)}>
            <ViewTransition name={from} share={CARRY} default="none">
              {/* The small picture is already loaded, so it stands in until the sharp one is. */}
              <div className="absolute inset-6 bg-contain bg-center bg-no-repeat" style={back ? undefined : { backgroundImage: `url("${item.thumbUrl}")` }}>
                <Picture key={side} src={back ? item.backUrl : item.cutoutUrl} alt={`${item.primaryColor} ${item.subCategory || item.category}${back ? ", from the back" : ""}`.trim()} className="size-full object-contain" />
              </div>
            </ViewTransition>
            {!item.isBasic && <RotateButtons disabled={busy !== null || (back && cutting)} onRotate={(degrees) => void rotate(degrees)} />}
            {(busy === "photo" || (back && cutting)) && <p role="status" className="absolute inset-x-4 bottom-4 z-10 rounded-2xl bg-white/90 px-4 py-3 text-center text-sm font-semibold text-[#260d13]">Removing the background</p>}
          </div>
          {item.backUrl && (
            <Segmented
              label="Side"
              className="max-sm:order-2 max-sm:-mt-2 sm:mt-3"
              value={side}
              onChange={(value) => {
                setSide(value);
                if (asking === "back") setAsking(null);
              }}
              options={[{ value: "front", label: "Front" }, { value: "back", label: "Back" }]}
            />
          )}
          {item.hasFlat && !back && (
            <Segmented
              label="Picture"
              className="max-sm:order-2 max-sm:-mt-2 sm:mt-3"
              value={item.showFlat ? "flat" : "photo"}
              onChange={(value) => void choose(value === "flat")}
              options={[{ value: "flat", label: "Smoothed" }, { value: "photo", label: "My photo" }]}
            />
          )}
          {item.flattenFailed && !flattening && canFlatten && (
            <p className="text-sm text-muted max-sm:order-5 sm:mt-3">This one couldn&apos;t be smoothed out without changing how it looks. Try again, or take a new photo with it laid flat and the sleeves or legs spread out.</p>
          )}
          {/* These can change the details, so not while you are editing them. */}
          {!editing && back && (asking === "back" ? (
            <div className="rounded-2xl bg-bad-soft p-4 max-sm:order-6 sm:mt-3" role="alert">
              <p className="font-medium text-bad">Remove the photo of the back? This can&apos;t be undone.</p>
              <div className="mt-3 flex gap-2">
                <Button variant="danger" busy={busy === "back"} onClick={() => void removeBack()}>Remove photo</Button>
                <Button onClick={() => setAsking(null)}>Keep it</Button>
              </div>
            </div>
          ) : (
            <div className="min-w-0 flex gap-1 max-sm:order-6 max-sm:rounded-3xl max-sm:bg-panel max-sm:p-1.5 sm:mt-2">
              <Tool label="New photo of the back" icon={Camera} busy={busy === "back"} disabled={busy !== null} onClick={backCamera.open} />
              <Tool label="Remove the back" icon={Trash2} busy={false} disabled={busy !== null} onClick={() => setAsking("back")} />
            </div>
          ))}
          {!editing && !back && <div className="min-w-0 flex gap-1 max-sm:order-6 max-sm:rounded-3xl max-sm:bg-panel max-sm:p-1.5 sm:mt-2">
            {canFlatten && (
              <Tool label={flattening === "now" ? "Smoothing" : flattening ? "Waiting" : item.hasFlat ? "Smooth again" : "Smooth out"} icon={Sparkles} busy={flattening === "now" || busy === "flatten"} disabled={busy !== null || flattening !== null} onClick={() => void run("flatten", () => flatten.start([item.id]))} />
            )}
            {!item.isBasic && <Tool label="Redo background" icon={Scissors} busy={busy === "recut"} disabled={busy !== null} onClick={() => void recut()} />}
            {!item.isBasic && <Tool label="Read text" icon={Tag} busy={busy === "label"} disabled={busy !== null} onClick={() => void readLabel()} />}
            <Tool label={item.isBasic ? "Use a real photo" : "New photo"} icon={Camera} busy={busy === "photo"} disabled={busy !== null || flattening === "now"} onClick={camera.open} />
            {!item.isBasic && !item.backUrl && <Tool label="Add the back" icon={Repeat2} busy={busy === "back"} disabled={busy !== null} onClick={backCamera.open} />}
          </div>}
          {camera.screens}
          {backCamera.screens}
        </div>

        {editing ? (
          <div className="max-sm:order-3">
          <TagForm full initial={item} pinned="sheet" onEdit={() => setEdited(true)} onSubmit={(tags) => void save(tags)}>
            {asking === "leave" ? (
              <div className="w-full rounded-2xl bg-warn-soft p-4" role="alert">
                <p className="font-medium text-warn">Save your changes?</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button type="submit" variant="primary" busy={busy === "save"}>Save</Button>
                  <Button onClick={onClose}>Discard</Button>
                  <Button variant="quiet" onClick={() => setAsking(null)}>Keep editing</Button>
                </div>
              </div>
            ) : asking === "delete" ? (
              <div className="w-full rounded-2xl bg-bad-soft p-4" role="alert">
                <p className="font-medium text-bad">Delete this item and its photos? This can&apos;t be undone.</p>
                <div className="mt-3 flex gap-2">
                  <Button variant="danger" busy={busy === "delete"} onClick={() => void remove()}>Delete item</Button>
                  <Button onClick={() => setAsking(null)}>Keep it</Button>
                </div>
              </div>
            ) : (
              <>
                <Button type="submit" variant="primary" className="flex-1" busy={busy === "save"} disabled={!edited}>Save changes</Button>
                <Button variant="quiet" className="px-4" icon={<Trash2 className="size-4" aria-hidden />} onClick={() => setAsking("delete")}>Delete</Button>
              </>
            )}
          </TagForm>
          </div>
        ) : (
          <div className="flex flex-col max-sm:contents">
            <div className="min-w-0 max-sm:order-4"><Details item={item} onFit={(says) => void sayFit(says)} /></div>
            <div className="min-w-0 mt-auto flex flex-wrap gap-2 max-sm:order-3 sm:pt-6">
              {!forNight && <Button variant="primary" className="w-full" icon={<WandSparkles className="size-4" aria-hidden />} onClick={() => onStyle(item)}>Get outfits with this</Button>}
              <Button className="flex-1 px-3 whitespace-nowrap" busy={busy === "wear"} aria-pressed={wornToday} title={wornToday ? "Tap to undo" : undefined} icon={wornToday ? <Check className="size-4" aria-hidden /> : undefined} onClick={() => void wear()}>
                {wornToday ? "Worn today" : "Wear today"}
              </Button>
              <Button className="flex-1 px-3 whitespace-nowrap" busy={busy === "wash"} aria-pressed={item.inWash} icon={item.inWash ? <Check className="size-4" aria-hidden /> : <WashingMachine className="size-4" aria-hidden />} onClick={() => void wash()}>
                {item.inWash ? "It's clean" : "In the wash"}
              </Button>
              <span className="flex w-full gap-2">
                {!forNight && <Button variant="quiet" className="flex-1 px-3 whitespace-nowrap" icon={<Dices className="size-4" aria-hidden />} onClick={() => onMix(item)}>Mix and match</Button>}
                <Button variant="quiet" className="flex-1 px-3 whitespace-nowrap" icon={<Pencil className="size-4" aria-hidden />} onClick={() => setEditing(true)}>Edit details</Button>
              </span>
            </div>
          </div>
        )}
      </div>
    </Sheet>
  );
}

function Details({ item, onFit }: { item: Item; onFit: (says: FitSays) => void }) {
  const colors = [item.primaryColor, ...item.secondaryColors].filter(Boolean);
  const seasons = item.season.length === SEASONS.length ? "All year" : sentenceCase(listed(item.season));
  const value = valueOf(item);
  const facts: [string, string][] = [
    ["Says", item.printText],
    ["Shows", item.printAbout],
    ["Brand", item.brand],
    ["Size", item.size],
    ["Worn", item.wearCount === 0 ? "Not yet" : `${item.wearCount} ${item.wearCount === 1 ? "time" : "times"}, ${lastWorn(item.lastWornAt).replace(/^(Last )?[Ww]orn /, "last ")}`],
    ["Wear it for", sentenceCase(item.formality)],
    ["Season", seasons],
    ["Warmth", WARMTH[item.warmthScore - 1] ?? ""],
    ["Material", sentenceCase(item.material)],
    ["Gift", item.isGift ? (item.giftFrom ? `From ${item.giftFrom}` : "Yes") : ""],
    ["Paid", item.price > 0 ? money(item.price) : ""],
    ["Cost per wear", item.price > 0 && item.wearCount > 0 ? money(item.price / item.wearCount) : ""],
    [value?.by === "you" ? "Worth today" : "Estimated value", value ? range(value) : ""],
  ];
  return (
    <>
      {item.inWash && <p className="mb-4 flex items-center gap-2.5 rounded-2xl bg-accent-soft px-4 py-3 text-sm font-medium"><WashingMachine className="size-4 shrink-0 text-accent" aria-hidden />This is in the wash, so it won&apos;t be suggested for now.</p>}
      {item.leftOut && !item.inWash && <p className="mb-4 flex items-start gap-2.5 rounded-2xl bg-accent-soft px-4 py-3 text-sm font-medium"><Ruler className="mt-0.5 size-4 shrink-0 text-accent" aria-hidden />{item.fit === "no" ? "This doesn't fit right now" : "This might not fit well"}, so it&apos;s left out for now.</p>}
      {item.category === "pajamas" && !item.inWash && !item.leftOut && <p className="mb-4 flex items-start gap-2.5 rounded-2xl bg-accent-soft px-4 py-3 text-sm font-medium"><Moon className="mt-0.5 size-4 shrink-0 text-accent" aria-hidden />Pajamas go on your packing list for trips. They aren&apos;t used in outfits.</p>}
      {colors.length > 0 && (
        <p className="flex items-center gap-3 text-lg">
          <span className="flex -space-x-2">
            {colors.map((color) => swatch(color) && <span key={color} aria-hidden className="size-7 rounded-full border-2 border-canvas ring-1 ring-line" style={{ backgroundColor: swatch(color) ?? undefined }} />)}
          </span>
          {sentenceCase(listed(colors))}
        </p>
      )}
      {item.notes && <p className="mt-4 leading-relaxed text-muted">{item.notes}</p>}
      <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-4">
        {facts.map(([name, value]) => value && (
          <div key={name}>
            <dt className="text-sm text-muted">{name}</dt>
            <dd className="mt-0.5 font-medium">{value}</dd>
          </div>
        ))}
      </dl>
      {value && value.by !== "you" && (
        <p className="mt-4 text-sm text-muted">{value.by === "ai" ? "The AI helper's guess at" : "A rough guess at"} what it would sell for used. Have a better number? Add it under Edit details.</p>
      )}
      {item.category !== "accessory" && <HowItFits item={item} onFit={onFit} />}
      <ItemCondition item={item} />
      <CareTips item={item} />
    </>
  );
}

function HowItFits({ item, onFit }: { item: Item; onFit: (says: FitSays) => void }) {
  const why = item.fitSays ? "Your answer counts more than the size on the label." : item.fitWhy || (item.size ? "Add your measurements under You to check the size, or answer here." : "There's no size on this one, so it's treated as if it fits.");
  return (
    <section aria-label="Fit" className="mt-6 rounded-3xl bg-panel p-5">
      <h3 className="mb-3 text-xl font-medium">Does it fit right now?</h3>
      <Segmented<FitSays | "size"> label="Does it fit right now?" value={item.fitSays || "size"} onChange={(says) => onFit(says === "size" ? "" : says)} options={[{ value: "size", label: "By size" }, { value: "yes", label: "Yes" }, { value: "no", label: "No" }]} />
      <p className="mt-3 text-sm text-muted">{why}</p>
    </section>
  );
}

function CareTips({ item }: { item: Item }) {
  const care = careFor(item);
  if (!care) return null;
  const tips: [LucideIcon, string, string | undefined][] = [[Droplets, "Wash", care.wash], [Wind, "Dry", care.dry], [Archive, "Store", care.keep], [Lightbulb, "Good to know", care.tip]];
  return (
    <section aria-label="Care" className="mt-6 rounded-3xl bg-panel p-5">
      <h3 className="text-xl font-medium">Care tips for {care.title.toLowerCase()}</h3>
      <dl className="mt-3 space-y-3">
        {tips.map(([Icon, name, text]) => text && (
          <div key={name} className="flex gap-3">
            <Icon className="mt-0.5 size-5 shrink-0 text-accent" aria-hidden />
            <div><dt className="text-sm font-semibold">{name}</dt><dd className="text-sm leading-snug text-muted">{text}</dd></div>
          </div>
        ))}
      </dl>
      <p className="mt-3.5 text-sm text-muted">If the care label says something else, follow the label.</p>
    </section>
  );
}

interface ToolProps {
  label: string;
  icon: LucideIcon;
  busy: boolean;
  disabled: boolean;
  onClick: () => void;
}

function Tool({ label, icon: Icon, busy, disabled, onClick }: ToolProps) {
  return (
    <button
      type="button"
      disabled={disabled}
      aria-busy={busy || undefined}
      onClick={onClick}
      className="flex min-h-16 flex-1 flex-col items-center justify-center gap-1.5 rounded-2xl px-1 text-center text-[0.8125rem] font-medium text-muted transition hover:bg-tile hover:text-ink active:scale-95 disabled:opacity-55"
    >
      {busy ? <LoaderCircle className="size-5 animate-spin" aria-hidden /> : <Icon className="size-5" aria-hidden />}
      {label}
    </button>
  );
}
