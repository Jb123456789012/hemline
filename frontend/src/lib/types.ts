import { later, t } from "./i18n";

export const CATEGORIES = ["top", "bottom", "outerwear", "shoes", "accessory", "pajamas"] as const;
export const SEASONS = ["spring", "summer", "fall", "winter"] as const;
export const FORMALITIES = ["casual", "smart-casual", "formal", "athletic"] as const;

export const WARMTH = [later("Very light"), later("Light"), later("Medium"), later("Warm"), later("Heavy")] as const;

export type Category = (typeof CATEGORIES)[number];
export type Season = (typeof SEASONS)[number];
export type Formality = (typeof FORMALITIES)[number];
export type Provider = "gemini" | "openrouter" | "lmstudio";
export type CloudProvider = Exclude<Provider, "lmstudio">;
export type VtonMode = "mock" | "catvton" | "leffa" | "custom_workflow" | "cloudflare";

export interface ClothingTags {
  category: Category;
  subCategory: string;
  primaryColor: string;
  secondaryColors: string[];
  brand: string;
  size: string;
  /** The words on it, as written. */
  printText: string;
  /** What its graphic or logo shows. */
  printAbout: string;
  season: Season[];
  warmthScore: number;
  formality: Formality;
  notes: string;
  /** What they paid, or 0 when they haven't said. */
  price: number;
  /** What it is made of, such as "cashmere". */
  material: string;
  isGift: boolean;
  giftFrom: string;
  /** What they say it is worth now, or 0 for an estimate. */
  worth: number;
}

/** What they say about how something fits, or "" to go by its size. */
export type FitSays = "" | "yes" | "no";

export type FlawKind = "stain" | "yellowing" | "hole" | "tear" | "seam" | "fastener" | "pilling" | "fading" | "stretched" | "scuff" | "sole" | "other";
export type Condition = "" | "excellent" | "good" | "fair";
/** What they are going to do with an item, or "" to keep it. */
export type Leaving = "" | "sell" | "donate" | "recycle";

/** One thing that is wrong with an item. */
export interface Flaw {
  kind: FlawKind;
  where: string;
  size: "small" | "large";
  by: "ai" | "you";
  /** "wrong" means it was never there, so the next check doesn't bring it up again. */
  state: "open" | "fixed" | "wrong";
}

export interface Item extends ClothingTags {
  id: number;
  imageUrl: string;
  cutoutUrl: string;
  thumbUrl: string;
  /** About as large as every other item. */
  evenUrl: string;
  /** The way it hangs on a rail, or stands on a shelf. */
  hungUrl: string;
  /** A photo of the back, or "" when there is none. */
  backUrl: string;
  /** False while the background of that photo is still being removed. */
  backReady: boolean;
  hasFlat: boolean;
  /** Flattened by an earlier version, which showed the AI's drawing instead of the real photo. */
  flatIsDrawing: boolean;
  flattenFailed: boolean;
  showFlat: boolean;
  inWash: boolean;
  /** Whether it fits now, going by its size or by what they said. "unknown" never leaves anything out. */
  fit: "yes" | "maybe" | "no" | "unknown";
  /** Why, in a sentence. Empty when that isn't known. */
  fitWhy: string;
  fitSays: FitSays;
  /** Kept out of searches and new looks for now, because of how it fits. */
  leftOut: boolean;
  /** Added without a photo, with a drawing that comes with the app. */
  isBasic: boolean;
  /** Whether AI has looked for words and graphics on it. */
  printRead: boolean;
  /** What the AI helper thinks it would sell for, or 0 when it wasn't asked. */
  estimateLow: number;
  estimateHigh: number;
  estimateCurrency: string;
  flaws: Flaw[];
  condition: Condition;
  /** The day the AI helper looked at its condition, or "". */
  checkedOn: string;
  leaving: Leaving;
  /** The price in its listing, or 0. */
  asking: number;
  /** The day it was sold, donated or recycled, or "". */
  goneOn: string;
  soldFor: number;
  /** The day from which they say they haven't worn it, or "". Hemline only knows about wears since it was installed. */
  idleSince: string;
  /** The day they said to keep it although it's hardly worn, or "". */
  keptOn: string;
  wearCount: number;
  lastWornAt: string | null;
  createdAt: string;
}

export type Turn = 90 | 270;

export interface FlattenStatus {
  running: boolean;
  itemIds: number[]; // still to do
  currentId: number | null;
  done: number;
  total: number;
  message: string; // set while ComfyUI is starting or something else goes first
  error: string | null;
}

export interface Draft {
  id: string;
  imageUrl: string;
  cutoutUrl: string;
  /** The photo of the back as it was taken, if there is one. */
  backUrl: string | null;
  cutoutOk: boolean;
  warning: string | null;
  tags: ClothingTags | null;
  /** From the outline and colors alone, for when there is no AI. */
  guess: ClothingTags | null;
  provider: Provider | null;
  model: string | null;
}

export interface Avatar {
  id: number;
  label: string;
  imageUrl: string;
  isDefault: boolean;
  createdAt: string;
}

export type WeatherIcon = "sun" | "cloud-sun" | "cloud" | "fog" | "rain" | "snow" | "storm";

export interface Weather {
  location: string;
  tempUnit: "F" | "C";
  temperature: number;
  feelsLike: number;
  high: number;
  low: number;
  condition: string;
  icon: WeatherIcon;
  isDay: boolean;
  precipitation: number;
  precipitationUnit: string;
  precipitationChance: number;
  windSpeed: number;
  windUnit: string;
}

/** A day in the forecast. `usual` means it's what the same date was like last year. */
export interface DayWeather {
  day: string;
  tempUnit: "F" | "C";
  high: number;
  low: number;
  condition: string;
  icon: WeatherIcon;
  precipitationChance: number | null;
  usual: boolean;
}

export type LookKind = "picks" | "own" | "plan" | "trip";

export interface Outfit {
  id: number;
  name: string;
  occasion: string;
  mood: string;
  weatherSnapshot: Weather | DayWeather | null;
  stylistReasoning: string;
  itemIds: number[];
  items: Item[];
  tryOnRenderUrl: string | null;
  isFavorite: boolean;
  kind: LookKind;
  aiProvider: Provider | "builtin" | "";
  aiModel: string;
  createdAt: string;
}

export interface OutfitPatch {
  isFavorite?: boolean;
  isRejected?: boolean;
  name?: string;
  itemIds?: number[];
}

export interface GenerateResult {
  outfits: Outfit[];
  provider: Provider | "builtin";
  model: string;
  latencyMs: number;
  notice: string | null;
}

export interface LookReview {
  verdict: "great" | "good" | "mixed" | "unfinished";
  lines: string[];
  name: string;
}

export interface PlannedLook {
  id: number;
  outfit: Outfit;
}

export interface PlanDay {
  day: string;
  weather: DayWeather | null;
  /** Where they are that day, when it isn't home. */
  trip: string | null;
  looks: PlannedLook[];
}

/** How a day's outfit was. */
export interface Felt {
  warmth: "" | "cold" | "good" | "warm";
  loved: boolean;
  /** The question was closed without an answer. */
  skipped: boolean;
}

export interface DiaryDay {
  day: string;
  looks: Outfit[];
  items: Item[];
  /** Null until they were asked. */
  felt: Felt | null;
}

/** An outfit with something they forgot about, or one they loved. */
export interface Again {
  /** The next one without a plan. */
  day: string;
  name: string;
  reasoning: string;
  items: Item[];
  itemId: number | null;
  lovedDay: string | null;
}

/** Several items that do the same job, such as "black t-shirts". */
export interface Plenty {
  name: string;
  itemIds: number[];
}

export interface Buying {
  /** Tops and bottoms that go well together, and dresses. */
  outfits: number;
  add: { category: Category; name: string; color: string; outfits: number }[];
  plenty: Plenty[];
}

/** Something they are thinking of buying. */
export interface Wanted {
  category: Category;
  subCategory: string;
  primaryColor: string;
  warmthScore: number;
  formality: Formality;
  printText: string;
  secondaryColors: string[];
}

/** Whether something is worth buying. */
export interface BuyOpinion {
  verdict: "buy" | "maybe" | "skip";
  title: string;
  text: string;
  alike: Item[];
  goesWith: Item[];
}

export interface Extra {
  name: string;
  packed: boolean;
}

export interface Trip {
  id: number;
  /** What they call it, or "" to go by its place. */
  name: string;
  place: string;
  lat: number;
  lon: number;
  startDay: string;
  endDay: string;
  note: string;
  days: { day: string; weather: DayWeather | null; look: Outfit | null }[];
  items: Item[];
  packedIds: number[];
  /** What they sleep in. These are in `items` too. */
  pajamaIds: number[];
  extras: Extra[];
  notice: string | null;
}

export interface NewTrip {
  name: string;
  place: string;
  lat: number;
  lon: number;
  startDay: string;
  endDay: string;
  note: string;
}

export interface SecureAnswer {
  ok: boolean;
  message: string;
  /** A page that puts it right. */
  link: string | null;
}

export interface PhoneAddress {
  kind: "secure" | "wifi" | "tailscale";
  url: string;
  /** Rows of the QR code, "1" for a dark square. */
  code: string[];
}

export interface KeyInfo {
  id: string;
  masked: string;
}

export interface Settings {
  geminiApiKeys: KeyInfo[];
  geminiModel: string;
  openrouterApiKeys: KeyInfo[];
  openrouterFreeModels: string[];
  lmStudioUrl: string;
  lmStudioModel: string;
  providerPriority: Provider[];
  providerEnabled: Record<Provider, boolean>;
  comfyUiUrl: string;
  autoFlatten: boolean;
  vtonMode: VtonMode;
  cloudflareAccount: string;
  cloudflareTokens: KeyInfo[];
  customWorkflowName: string;
  weatherLat: number | null;
  weatherLon: number | null;
  weatherLocationName: string;
  tempUnit: "F" | "C";
}

export type SettingsPatch = Partial<
  Omit<Settings, "geminiApiKeys" | "openrouterApiKeys" | "cloudflareAccount" | "cloudflareTokens" | "customWorkflowName" | "providerEnabled">
> & { providerEnabled?: Partial<Record<Provider, boolean>> };

/** Whose clothes to show when picking outfits. */
export type Who = "women" | "men" | "mix";

export type Part = "chest" | "waist" | "hips" | "inseam";
export type LeaveOut = "none" | "sure" | "doubtful";

/** Someone's measurements as they are now, always in inches. `unit` is what they are shown in. */
export interface FitProfile extends Record<Part, number | null> {
  unit: "in" | "cm";
  /** Whose size charts to go by. */
  sizes: Who | "";
  shoe: string;
  leaveOut: LeaveOut;
}

/** One comparison of two outfits, by the names of their pictures. */
export interface Pick {
  a: string;
  b: string;
  choice: "a" | "b" | "both" | "neither";
}

export interface Taste {
  who: Who | "";
  picks: Pick[];
  styles: string[];
  notes: string;
  runs: "cold" | "hot" | "";
}

export interface Look {
  id: string;
  picture: string;
  alt: string;
}

/** What someone's picks say about them. */
export interface PersonStyle {
  line: string;
  leans: { name: string; share: number }[];
  colors: string[];
  often: string[];
  rarely: string[];
  warmth: string;
  favorites: Look[];
  more: boolean;
}

export interface StyleRound {
  /** Two outfits to compare. Empty once there is nothing left to ask. */
  looks: Look[];
  /** Set when the question is about the weather. */
  celsius: number | null;
  /** Pictures the next round could show. */
  ahead: string[];
  style: PersonStyle | null;
}

export interface Person {
  id: number;
  name: string;
  setUp: boolean;
  /** True once they are done with the first steps on Today. */
  guided: boolean;
  /** Such as "es", or empty for the language of the device. */
  language: string;
  taste: Taste;
  /** Null until they have picked outfits. */
  style: PersonStyle | null;
}

export type PersonPatch = Partial<Omit<Person, "id" | "style">>;

export interface Session {
  signedIn: boolean;
  hasPassword: boolean;
  people: Person[];
  /** Whose wardrobe this device shows. Null until someone is chosen. */
  person: Person | null;
}

/** A new version of the app, and how far installing it is. */
export interface Update {
  /** False when the app runs from its source, which can't update itself. */
  installed: boolean;
  current: string;
  /** Only when it's newer. */
  newest: string | null;
  changes: string[];
  /** Where to download it, when this version can't be installed from here. */
  setupFile: string | null;
  phase: "none" | "downloading" | "installing" | "failed";
  progress: number;
  message: string;
}

export interface Status {
  /** Of the files on the PC. Newer than the running app until that is restarted. */
  version: string;
  /** Whether "Give it to a friend" hands over the setup program. Otherwise it's a zip of the source. */
  hasSetupFile: boolean;
  /** Only this computer can open the app. Switched in the Windows app, by the clock, or the Mac app, in the menu bar. */
  phonesOff: boolean;
  /** It runs on a Mac. The page itself may be open on a phone. */
  mac: boolean;
  /** How this copy is removed: from the page, by hand with an older program, or not at all because it runs from its source. */
  remover: "window" | "byHand" | null;
  aiReady: boolean;
  providers: Record<Provider, boolean>;
  itemCount: number;
  avatarCount: number;
  locationSet: boolean;
  vtonMode: VtonMode;
}

export interface ProviderTest {
  ok: boolean;
  latencyMs: number | null;
  model: string | null;
  message: string;
  keys: { masked: string; ok: boolean; message: string }[];
}

export interface ComfySetup {
  job: { running: boolean; paused: boolean; message: string; error: string | null; doneBytes: number; totalBytes: number };
  ready: boolean;
  comfyRunning: boolean;
  needsInstall: boolean;
  downloadBytes: number;
  diskBytes: number;
  location: string;
  device: string;
  problem: string | null;
}

export interface ComfyTest {
  ok: boolean;
  message: string;
  latencyMs?: number;
  version?: string;
  device?: string;
  vramTotalGb?: number;
  vramFreeGb?: number;
}

export interface Place {
  name: string;
  lat: number;
  lon: number;
}

export interface TryOnJob {
  id: string;
  outfitId: number;
  mode: VtonMode;
  status: "running" | "done" | "failed" | "cancelled";
  progress: number;
  message: string;
  renderUrl: string | null;
  note: string | null;
}

export const PROVIDER_LABELS: Record<Provider, string> = {
  gemini: "Google Gemini",
  openrouter: "OpenRouter",
  get lmstudio() { return t("Local AI"); },
};
