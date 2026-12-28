import { HANGER, NAME } from "./brand";
import { backdrop } from "./format";
import { t } from "./i18n";
import { pieces } from "./looks";
import type { Item, Outfit } from "./types";

const WIDTH = 1080;
const HEIGHT = 1350;

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

function load(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(t("One of the pictures couldn't be loaded. Try again.")));
    image.src = src;
  });
}

/** The color of the wall behind clothes, worked out by the same style sheet that paints it on screen. */
function wall(color: string): string {
  const probe = document.createElement("div");
  probe.className = "stage";
  probe.style.setProperty("--cloth", backdrop(color));
  document.body.append(probe);
  const { backgroundColor } = getComputedStyle(probe);
  probe.remove();
  return backgroundColor;
}

/** Where each piece goes: what's worn on top on the left, the rest on the right. */
function arrange(outfit: Outfit, area: Box): [Item, Box][] {
  const upper = pieces(outfit, "outerwear", "top");
  const lower = pieces(outfit, "bottom");
  const small = pieces(outfit, "shoes", "accessory");
  const beside = upper.length < 2 && lower.length > 0 ? small.filter((item) => item.category === "accessory") : [];
  const below = small.filter((item) => !beside.includes(item));
  const columns = [[upper, beside, 1.15], [lower, below, 1]].filter(([large, extras]) => (large as Item[]).length + (extras as Item[]).length > 0) as [Item[], Item[], number][];
  const total = columns.reduce((sum, [, , weight]) => sum + weight, 0);
  const placed: [Item, Box][] = [];
  let { x } = area;
  for (const [large, extras, weight] of columns) {
    const width = (area.width * weight) / total;
    const tall = extras.length === 0 ? area.height : large.length === 0 ? 0 : area.height * 0.7;
    large.forEach((item, n) => placed.push([item, { x, y: area.y + (tall / large.length) * n, width, height: tall / large.length }]));
    extras.forEach((item, n) => placed.push([item, { x: x + (width / extras.length) * n, y: area.y + tall, width: width / extras.length, height: area.height - tall }]));
    x += width;
  }
  return placed;
}

/** Draws a look as one picture, ready to send to someone. */
export async function lookPicture(outfit: Outfit, color: string): Promise<File> {
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const context = canvas.getContext("2d");
  if (!context) throw new Error(t("This browser can't make the picture."));
  const placed = arrange(outfit, { x: 60, y: 70, width: WIDTH - 120, height: HEIGHT - 310 });
  const [images] = await Promise.all([
    Promise.all(placed.map(([item]) => load(item.cutoutUrl))),
    document.fonts.load('600 72px "Literata"').catch(() => undefined),
    document.fonts.load('600 32px "Bodoni Moda"').catch(() => undefined),
  ]);

  context.fillStyle = "#e6dfde";
  context.fillStyle = wall(color);
  context.fillRect(0, 0, WIDTH, HEIGHT);
  const light = context.createRadialGradient(WIDTH * 0.28, HEIGHT * 0.08, 0, WIDTH * 0.28, HEIGHT * 0.08, HEIGHT * 0.8);
  light.addColorStop(0, "rgb(255 255 255 / 0.42)");
  light.addColorStop(1, "rgb(255 255 255 / 0)");
  context.fillStyle = light;
  context.fillRect(0, 0, WIDTH, HEIGHT);

  context.save();
  context.shadowColor = "rgb(38 13 19 / 0.24)";
  context.shadowBlur = 24;
  context.shadowOffsetY = 18;
  placed.forEach(([, box], n) => {
    const image = images[n];
    if (!image) return;
    const scale = Math.min((box.width - 28) / image.naturalWidth, (box.height - 28) / image.naturalHeight);
    const [width, height] = [image.naturalWidth * scale, image.naturalHeight * scale];
    context.drawImage(image, box.x + (box.width - width) / 2, box.y + (box.height - height) / 2, width, height);
  });
  context.restore();

  context.fillStyle = "#260d13";
  context.textAlign = "center";
  let size = 76;
  do {
    size -= 4;
    context.font = `600 ${size}px "Literata", Georgia, serif`;
  } while (size > 36 && context.measureText(outfit.name).width > WIDTH - 140);
  context.fillText(outfit.name, WIDTH / 2, HEIGHT - 135, WIDTH - 100);

  // Signed at the foot, small enough to leave the clothes the stage.
  context.font = '600 32px "Bodoni Moda", Didot, Georgia, serif';
  context.textAlign = "left";
  context.fillStyle = "#5c1226";
  const [mark, gap] = [46, 16];
  const start = (WIDTH - mark - gap - context.measureText(NAME).width) / 2;
  context.fillText(NAME, start + mark + gap, HEIGHT - 52);
  context.translate(start, HEIGHT - 88);
  context.scale(mark / 100, mark / 100);
  context.fill(new Path2D(HANGER.medium));

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
  if (!blob) throw new Error(t("This browser can't make the picture."));
  return new File([blob], `${outfit.name.replace(/[^\p{L}\p{N} -]/gu, "").trim() || t("My outfit")}.jpg`, { type: "image/jpeg" });
}

/** Opens the phone's own share menu where there is one, and saves the file everywhere else. */
export const shareFile = (file: File, title: string) => shareFiles([file], title);

export async function shareFiles(files: File[], title: string): Promise<"shared" | "saved" | "cancelled"> {
  if (navigator.canShare?.({ files })) {
    try {
      await navigator.share({ files, title });
      return "shared";
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return "cancelled";
      // Some browsers refuse after a wait. Saving still works.
    }
  }
  files.forEach(saveFile);
  return "saved";
}

/** Puts a file in the downloads. */
export function saveFile(file: File): "saved" {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return "saved";
}
