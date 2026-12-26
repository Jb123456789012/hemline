import { Cloud, CloudFog, CloudLightning, CloudRain, CloudSnow, CloudSun, Sun, type LucideIcon } from "lucide-react";
import type { WeatherIcon as Name } from "@/lib/types";

const ICONS: Record<Name, LucideIcon> = {
  sun: Sun, "cloud-sun": CloudSun, cloud: Cloud, fog: CloudFog, rain: CloudRain, snow: CloudSnow, storm: CloudLightning,
};

export function WeatherIcon({ name, className = "size-4" }: { name: Name; className?: string }) {
  const Icon = ICONS[name];
  return <Icon className={`shrink-0 ${className}`} aria-hidden />;
}
