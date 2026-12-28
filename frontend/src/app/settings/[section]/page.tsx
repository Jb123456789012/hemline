import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { ComponentType } from "react";
import { NAME } from "@/lib/brand";
import { Screen } from "@/components/screen";
import { BackupPage } from "../backup-page";
import { ClearOutPage } from "../clear-out-page";
import { FitPage } from "../fit-page";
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
  style: { title: "My style", Page: StylePage },
  fit: { title: "My measurements", Page: FitPage },
  clearout: { title: "Clear out", Page: ClearOutPage },
  photos: { title: "My photos", Page: PhotosPage },
  ai: { title: "AI helper", Page: AiPage },
  weather: { title: "Weather", Page: WeatherPage },
  tryon: { title: "Try-on and smoothing", Page: TryOnPage },
  people: { title: "People and password", Page: PeoplePage },
  phone: { title: "Open on your phone", Page: PhonePage },
  backup: { title: "Backup", Page: BackupPage },
  tour: { title: `How ${NAME} works`, Page: TourPage },
  share: { title: "Give it to a friend", Page: SharePage },
  remove: { title: `Remove ${NAME}`, Page: RemovePage },
};

export const dynamicParams = false;
export const generateStaticParams = () => Object.keys(SECTIONS).map((section) => ({ section }));

type Props = { params: Promise<{ section: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: SECTIONS[(await params).section]?.title };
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
