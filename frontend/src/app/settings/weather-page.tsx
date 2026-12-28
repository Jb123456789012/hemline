"use client";

import { MapPin } from "lucide-react";
import { PlaceSearch } from "@/components/place-search";
import { Segmented } from "@/components/ui";
import { t } from "@/lib/i18n";
import { refresh } from "@/lib/store";
import { Section, WithSettings } from "./section";

export function WeatherPage() {
  return (
    <Section title={t("Weather")} intro={t("Your outfits are matched to the forecast from Open-Meteo. It's free, and you don't need an account.")}>
      <WithSettings>
        {({ settings, save }) => (
          <div className="max-w-lg space-y-7">
            {settings.weatherLocationName && <p className="flex items-center gap-2.5 text-lg font-semibold"><MapPin className="size-5 text-accent" aria-hidden />{settings.weatherLocationName}</p>}
            <PlaceSearch
              label={settings.weatherLocationName ? t("Change city") : t("City or ZIP code")}
              onChoose={async (place) => {
                const saved = await save({ weatherLat: place.lat, weatherLon: place.lon, weatherLocationName: place.name });
                if (saved) for (const key of ["weather", "plan"] as const) void refresh(key);
                return saved;
              }}
            />
            <div>
              <p className="mb-2.5 font-medium">{t("Temperature")}</p>
              <Segmented
                label={t("Temperature")}
                value={settings.tempUnit}
                onChange={(tempUnit) => void save({ tempUnit }).then(() => { for (const key of ["weather", "plan"] as const) void refresh(key); })}
                options={[{ value: "F", label: t("Fahrenheit") }, { value: "C", label: t("Celsius") }]}
              />
            </div>
          </div>
        )}
      </WithSettings>
    </Section>
  );
}
