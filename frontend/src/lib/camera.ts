import { t } from "./i18n";
import { advise, FOCUS_SIZE, judge, SHAPE_SIZE, type Advice, type Box, type Pixels } from "./shot";

/** Browsers only give a page the live camera at an https address, or on the PC itself. */
export const hasLiveCamera = () => window.isSecureContext && typeof navigator.mediaDevices?.getUserMedia === "function";

/** On a PC with a mouse, the photos are already files. */
export const isTouch = () => window.matchMedia("(pointer: coarse)").matches;

/** The middle of a picture at 3 by 4, or 4 by 3 when it's wide: what the screen shows of the camera. In pixels. */
export function middle(width: number, height: number): Box {
  const ratio = width > height ? 4 / 3 : 3 / 4;
  const w = Math.min(width, height * ratio), h = Math.min(height, width / ratio);
  return { x: (width - w) / 2, y: (height - h) / 2, width: w, height: h };
}

const pads = new Map<string, CanvasRenderingContext2D>();

function pad(width: number, height: number): CanvasRenderingContext2D {
  const key = `${width}x${height}`;
  const known = pads.get(key);
  if (known) return known;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const made = canvas.getContext("2d", { willReadFrequently: true });
  if (!made) throw new Error(t("This browser can't read pictures."));
  made.imageSmoothingQuality = "medium";
  pads.set(key, made);
  return made;
}

/** Two small copies of a picture to do sums on. One is made from the other, because reading a video is slow on phones. */
export function sample(source: CanvasImageSource, frame: Box): { shape: Pixels; focus: Pixels } {
  const turn = ({ width, height }: { width: number; height: number }) => (frame.width > frame.height ? pad(height, width) : pad(width, height));
  const large = turn(FOCUS_SIZE), small = turn(SHAPE_SIZE);
  large.drawImage(source, frame.x, frame.y, frame.width, frame.height, 0, 0, large.canvas.width, large.canvas.height);
  small.drawImage(large.canvas, 0, 0, small.canvas.width, small.canvas.height);
  const read = (from: CanvasRenderingContext2D) => from.getImageData(0, 0, from.canvas.width, from.canvas.height);
  return { shape: read(small), focus: read(large) };
}

/** What could be better about a photo that was just taken, or null when it's fine or can't be read here. */
export async function checkPhoto(file: File): Promise<Advice | null> {
  let picture: ImageBitmap;
  try {
    picture = await createImageBitmap(file);
  } catch {
    return null; // Some phones save photos in a format only the PC can open.
  }
  try {
    const { shape, focus } = sample(picture, { x: 0, y: 0, width: picture.width, height: picture.height });
    return advise(judge(shape, focus));
  } finally {
    picture.close();
  }
}

/** Saves part of the picture on screen as a photo. */
export function photoOf(video: HTMLVideoElement, frame: Box, name: string): Promise<File> {
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(frame.width);
  canvas.height = Math.round(frame.height);
  canvas.getContext("2d")?.drawImage(video, frame.x, frame.y, frame.width, frame.height, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      canvas.width = canvas.height = 0; // iPhones only allow so much in pictures at once
      if (blob) resolve(new File([blob], name, { type: "image/jpeg" }));
      else reject(new Error(t("The photo couldn't be saved. Try again.")));
    }, "image/jpeg", 0.94);
  });
}

/** Small choices that belong to this phone. Private windows may not keep them. */
export const remembered = {
  get(name: string): string | null {
    try {
      return localStorage.getItem(`camera.${name}`);
    } catch {
      return null;
    }
  },
  set(name: string, value: string) {
    try {
      localStorage.setItem(`camera.${name}`, value);
    } catch {}
  },
};

/** How the phone is held: off by how many degrees, and toward which side of the screen. */
export interface Tilt {
  degrees: number;
  x: number;
  y: number;
  /** Looking down at a floor or bed, or straight ahead at a wall. */
  down: boolean;
}

export function tiltOf(beta: number, gamma: number): Tilt {
  const [b, g] = [(beta * Math.PI) / 180, (gamma * Math.PI) / 180];
  // Which way is down, as seen from the phone. z points out of its screen.
  const x = Math.cos(b) * Math.sin(g), y = -Math.sin(b), z = -Math.cos(b) * Math.cos(g);
  const lean = (Math.asin(Math.min(1, Math.hypot(x, y))) * 180) / Math.PI;
  if (lean < 45) return { degrees: lean, x, y: -y, down: true };
  return { degrees: (Math.asin(Math.min(1, Math.abs(z))) * 180) / Math.PI, x: 0, y: z, down: false };
}

type AsksFirst = { requestPermission?: () => Promise<"granted" | "denied"> };

/** iPhones only share how they're held after asking. */
export const mustAskForLevel = () => typeof DeviceOrientationEvent !== "undefined" && typeof (DeviceOrientationEvent as AsksFirst).requestPermission === "function";

/** Has to be called from a tap. */
export async function askForLevel(): Promise<boolean> {
  try {
    const granted = (await (DeviceOrientationEvent as AsksFirst).requestPermission?.()) === "granted";
    remembered.set("level", granted ? "on" : "off");
    return granted;
  } catch {
    return false;
  }
}
