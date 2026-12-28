import { RotateCcw, RotateCw } from "lucide-react";
import { t } from "@/lib/i18n";
import type { Turn } from "@/lib/types";

const STYLE =
  "inline-flex size-11 items-center justify-center rounded-full bg-white/85 text-[#5c1226] transition hover:bg-white active:scale-90 disabled:opacity-50";

/** Sits in the lower corners of a picture. The parent must be positioned. */
export function RotateButtons({ disabled, onRotate }: { disabled: boolean; onRotate: (degrees: Turn) => void }) {
  return (
    <>
      <button type="button" aria-label={t("Rotate left")} title={t("Rotate left")} disabled={disabled} onClick={() => onRotate(270)} className={`absolute bottom-3 left-3 ${STYLE}`}>
        <RotateCcw className="size-5" aria-hidden />
      </button>
      <button type="button" aria-label={t("Rotate right")} title={t("Rotate right")} disabled={disabled} onClick={() => onRotate(90)} className={`absolute right-3 bottom-3 ${STYLE}`}>
        <RotateCw className="size-5" aria-hidden />
      </button>
    </>
  );
}
