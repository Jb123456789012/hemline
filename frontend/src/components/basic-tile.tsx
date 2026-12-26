import { basicUrl, BASICS } from "@/lib/basics";
import { cloth } from "./garment";
import { Picture } from "./picture";

/** A drawn piece of clothing on its colored wall, for screens that have no photos to show yet. */
export function BasicTile({ name, color, className = "" }: { name: string; color: string; className?: string }) {
  const basic = BASICS.find((entry) => entry.name === name);
  return (
    <span aria-hidden className={`stage block overflow-hidden rounded-[1.75rem] ${className}`} style={cloth(color)}>
      {basic && <Picture src={basicUrl(basic, color)} alt="" draggable={false} className="garment size-full object-contain" />}
    </span>
  );
}
