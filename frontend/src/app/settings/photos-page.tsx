"use client";

import { ImagePlus, Star, Trash2 } from "lucide-react";
import { useRef, useState, type ChangeEvent } from "react";
import { Picture } from "@/components/picture";
import { useToast } from "@/components/toast";
import { Badge, Button, IconButton } from "@/components/ui";
import { api } from "@/lib/api";
import { refresh, useStore } from "@/lib/store";
import { Section } from "./section";

export function PhotosPage() {
  const { notify, fail } = useToast();
  const photos = useStore("avatars").data ?? [];
  const settings = useStore("settings").data;
  const [busy, setBusy] = useState(false);
  const [confirmingId, setConfirmingId] = useState<number | null>(null);
  const input = useRef<HTMLInputElement>(null);

  async function run(action: () => Promise<unknown>, message: string) {
    setBusy(true);
    try {
      await action();
      notify(message);
    } catch (error) {
      fail(error);
    } finally {
      await refresh("avatars");
      setBusy(false);
      setConfirmingId(null);
    }
  }

  function add(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (!files.length) return;
    void run(async () => {
      for (const file of files) await api.addAvatar(file);
    }, files.length === 1 ? "Photo added" : `${files.length} photos added`);
  }

  return (
    <Section title="My photos" intro={!settings ? "Hemline uses these to show outfits on you." : settings.vtonMode === "cloudflare" ? "Hemline uses these to show outfits on you. When you try on an outfit, your photo is sent to Cloudflare." : "Hemline uses these to show outfits on you. They never leave this computer."}>
      <input ref={input} type="file" accept="image/*" multiple hidden onChange={add} />
      {photos.length > 0 && (
        <ul className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {photos.map((photo) => (
            <li key={photo.id} className="overflow-hidden rounded-2xl bg-tile">
              <Picture src={photo.imageUrl} alt={photo.label} className="aspect-[3/4] w-full object-cover" />
              {confirmingId === photo.id ? (
                <div className="flex gap-1 p-2">
                  <Button variant="danger" className="flex-1 px-2" busy={busy} onClick={() => void run(() => api.deleteAvatar(photo.id), "Photo deleted")}>Delete</Button>
                  <Button className="flex-1 px-2" onClick={() => setConfirmingId(null)}>Keep</Button>
                </div>
              ) : (
                <div className="flex items-center justify-between p-1 pl-3">
                  {photo.isDefault ? (
                    <Badge tone="good">Default</Badge>
                  ) : (
                    <button type="button" disabled={busy} onClick={() => void run(() => api.updateAvatar(photo.id, { isDefault: true }), "Default photo changed")} className="inline-flex min-h-11 items-center gap-1.5 text-xs font-semibold text-accent">
                      <Star className="size-3.5" aria-hidden /> Set default
                    </button>
                  )}
                  <IconButton label={`Delete ${photo.label}`} onClick={() => setConfirmingId(photo.id)}>
                    <Trash2 className="size-4" aria-hidden />
                  </IconButton>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <Button variant={photos.length ? "secondary" : "primary"} busy={busy} icon={<ImagePlus className="size-4" aria-hidden />} onClick={() => input.current?.click()}>Add a photo</Button>
      <div className="mt-9">
        <h2 className="text-2xl font-medium">What works best</h2>
        <ul className="mt-3 list-disc space-y-1.5 pl-5 text-muted">
          <li>Head to toe, facing the camera</li>
          <li>Fitted clothes, with your arms a little away from your sides</li>
          <li>Even light and a plain background</li>
          <li>Just you, because anyone else in the photo gets dressed too</li>
        </ul>
      </div>
    </Section>
  );
}
