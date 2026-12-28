"use client";

import { LoaderCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { api, errorText } from "@/lib/api";
import { t } from "@/lib/i18n";
import type { Place } from "@/lib/types";
import { Field, inputClass } from "./ui";

/** Finds a city as it is typed. */
export function PlaceSearch({ label, hint, onChoose }: { label: string; hint?: string; onChoose: (place: Place) => Promise<boolean> | boolean }) {
  const [query, setQuery] = useState("");
  const [places, setPlaces] = useState<Place[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [looking, setLooking] = useState(false);

  useEffect(() => {
    const text = query.trim();
    setMessage(null);
    if (text.length < 2) {
      setPlaces([]);
      setLooking(false);
      return;
    }
    let active = true;
    setLooking(true);
    const timer = setTimeout(() => {
      api
        .searchPlaces(text)
        .then((list) => {
          if (!active) return;
          setPlaces(list);
          if (!list.length) setMessage(t("No places found. Try the city name on its own."));
        })
        .catch((error: unknown) => active && setMessage(errorText(error)))
        .finally(() => active && setLooking(false));
    }, 350);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query]);

  return (
    <div>
      <Field label={label} hint={hint}>
        <span className="relative block">
          <input type="search" className={inputClass} value={query} placeholder={t("Start typing a city or ZIP")} autoComplete="off" onChange={(e) => setQuery(e.target.value)} />
          {looking && <LoaderCircle className="absolute top-1/2 right-4 size-4 -translate-y-1/2 animate-spin text-muted" aria-hidden />}
        </span>
      </Field>
      {message && <p className="mt-2 text-sm text-muted" role="status">{message}</p>}
      {places.length > 0 && (
        <ul className="mt-2 divide-y divide-line overflow-hidden rounded-2xl border border-line">
          {places.map((place) => (
            <li key={`${place.lat},${place.lon}`}>
              <button type="button" className="min-h-12 w-full px-4 py-2.5 text-left hover:bg-tile" onClick={() => void Promise.resolve(onChoose(place)).then((done) => done && setQuery(""))}>{place.name}</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
