import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { ComponentType } from "react";
import { NAME } from "@/lib/brand";
import { Screen } from "@/components/screen";
import { later } from "@/lib/i18n";
import { BackupPage } from "../backup-page";
import { ClearOutPage } from "../clear-out-page";
import { FitPage } from "../fit-page";
import { LanguagePage } from "../language-page";
import { PeoplePage } from "../people-page";
import { PhonePage } from "../phone-page";
import { PhotosPage } from "../photos-page";
import { RemovePage } from "../remove-page";
import { SharePage } from "../share-page";
import { AiPage } from "../ai-page";
import { StylePage } from "../style-page";
import { TourPage } from "../tour-page";
import { TryOnPage } from "../try-on-page";
import { WeatherPage } from "../weather-page";

const SECTIONS: Record<string, { title: string; Page: ComponentType }> = {
  style: { title: later("My style"), Page: StylePage },
  fit: { title: later("My measurements"), Page: FitPage },
  clearout: { title: later("Clear out"), Page: ClearOutPage },
  photos: { title: later("My photos"), Page: PhotosPage },
  ai: { title: later("AI helper"), Page: AiPage },
  weather: { title: later("Weather"), Page: WeatherPage },
  tryon: { title: later("Try-on and smoothing"), Page: TryOnPage },
  people: { title: later("People and password"), Page: PeoplePage },
  phone: { title: later("Open on your phone"), Page: PhonePage },
  language: { title: later("Language"), Page: LanguagePage },
  backup: { title: later("Backup"), Page: BackupPage },
  tour: { title: later("How {NAME} works"), Page: TourPage },
  share: { title: later("Give it to a friend"), Page: SharePage },
  remove: { title: later("Remove {NAME}"), Page: RemovePage },
};

export const dynamicParams = false;
export const generateStaticParams = () => Object.keys(SECTIONS).map((section) => ({ section }));

type Props = { params: Promise<{ section: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: SECTIONS[(await params).section]?.title.replace("{NAME}", NAME) };
}

export default async function SettingsSectionPage({ params }: Props) {
  const section = SECTIONS[(await params).section];
  if (!section) notFound();
  return (
    <Screen>
      <section.Page />
    </Screen>
  );
}
