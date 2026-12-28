import { languageCode, t } from "./i18n";
import type {
  Again, Avatar, Buying, BuyOpinion, ClothingTags, CloudProvider, ComfySetup, ComfyTest, DiaryDay, Draft, Extra, Felt, FitProfile, FitSays, FlattenStatus, Flaw, GenerateResult, Item, Leaving, LookReview, NewTrip,
  Outfit, OutfitPatch, Person, PersonPatch, PhoneAddress, Pick, Place, PlanDay, PlannedLook, Provider, ProviderTest, SecureAnswer, Session, Settings, SettingsPatch,
  Status, StyleRound, Trip, TryOnJob, Turn, Update, Wanted, Weather, Who,
} from "./types";

/** Sent when the server wants the password, or a choice of person, again. */
export const SIGNED_OUT = "wardrobe:signed-out";

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, { cache: "no-store", ...init, headers: { ...init?.headers, "X-Hemline-Language": languageCode() } });
  } catch {
    throw new ApiError(t("Can't connect to Hemline. Check that it's open on your computer."), 0);
  }
  if (response.status === 204) return undefined as T;
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401) window.dispatchEvent(new Event(SIGNED_OUT));
    const detail = (body as { detail?: unknown } | null)?.detail;
    throw new ApiError(
      typeof detail === "string" ? detail : t("Hemline isn't answering. Check that it's open on your computer."),
      response.status,
    );
  }
  return body as T;
}

function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  return request<T>(path, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const MAX_FILE = 40 * 1024 * 1024; // what the backend accepts
const PART = 8 * 1024 * 1024;

async function upload<T>(path: string, file: File, fields: Record<string, string> = {}): Promise<T> {
  if (file.size > MAX_FILE) throw new ApiError(t("That file is larger than 40 MB. Choose a smaller one."), 413);
  const form = new FormData();
  form.append("file", file);
  for (const [name, value] of Object.entries(fields)) form.append(name, value);
  return request<T>(path, { method: "POST", body: form });
}

export const api = {
  session: () => request<Session>("/session"),
  signIn: (password: string) => send<Session>("POST", "/session", { password }),
  signOut: () => send<void>("DELETE", "/session"),
  changePassword: (current: string, next: string | null) => send<Session>("PUT", "/password", { current, new: next }),
  addPerson: (name: string) => send<Person>("POST", "/people", { name }),
  choosePerson: (id: number) => send<Person>("POST", `/people/${id}/choose`),
  updatePerson: (id: number, patch: PersonPatch) => send<Person>("PATCH", `/people/${id}`, patch),
  styleRound: (round: { who: Who; picks: Pick[]; rounds: number; seed: number }) => send<StyleRound>("POST", "/style/round", round),
  removePerson: (id: number) => send<void>("DELETE", `/people/${id}`),

  fit: () => request<FitProfile>("/fit"),
  saveFit: (fit: FitProfile) => send<FitProfile>("PUT", "/fit", fit),

  status: () => request<Status>("/status"),

  settings: () => request<Settings>("/settings"),
  updateSettings: (patch: SettingsPatch) => send<Settings>("PATCH", "/settings", patch),
  addKeys: (provider: CloudProvider, keys: string) => send<Settings>("POST", `/settings/keys/${provider}`, { keys }),
  removeKey: (provider: CloudProvider, id: string) => send<Settings>("DELETE", `/settings/keys/${provider}/${id}`),
  testProvider: (provider: Provider) => send<ProviderTest>("POST", `/providers/${provider}/test`),
  providerModels: (provider: Provider) => request<string[]>(`/providers/${provider}/models`),
  connectCloudflare: (account: string, token: string) => send<Settings>("POST", "/cloudflare", { account, token, agreed: true }),
  disconnectCloudflare: () => send<Settings>("DELETE", "/cloudflare"),
  pingComfy: () => send<ComfyTest>("POST", "/comfyui/ping"),
  comfySetup: () => request<ComfySetup>("/comfyui/setup"),
  startComfySetup: () => send<ComfySetup>("POST", "/comfyui/setup"),
  pauseComfySetup: () => send<void>("DELETE", "/comfyui/setup"),
  uploadWorkflow: (file: File) => upload<Settings>("/comfyui/workflow", file),
  useWorkflowPreset: (preset: string) => send<Settings>("POST", `/comfyui/workflow/preset/${preset}`),
  searchPlaces: (query: string) => request<Place[]>(`/geocode?q=${encodeURIComponent(query)}`),

  avatars: () => request<Avatar[]>("/avatars"),
  addAvatar: (file: File) => upload<Avatar>("/avatars", file),
  updateAvatar: (id: number, patch: { label?: string; isDefault?: boolean }) =>
    send<Avatar>("PATCH", `/avatars/${id}`, patch),
  deleteAvatar: (id: number) => send<void>("DELETE", `/avatars/${id}`),

  scan: (file: File) => upload<Draft>("/scan", file),
  drafts: () => request<Draft[]>("/scan"),
  tagDraft: (id: string) => send<Draft>("POST", `/scan/${id}/tag`),
  /** A close-up of the label, for its brand and size. */
  addLabel: (id: string, photo: File) => upload<Draft>(`/scan/${id}/label`, photo),
  /** The back of a scan. It's only stored, so this is quick. */
  addDraftBack: (id: string, photo: File) => upload<Draft>(`/scan/${id}/back`, photo),
  removeDraftBack: (id: string) => send<void>("DELETE", `/scan/${id}/back`),
  rotateDraft: (id: string, degrees: Turn) => send<Draft>("POST", `/scan/${id}/rotate`, { degrees }),
  /** `back` is another scan that shows the back of this one. */
  saveDraft: (id: string, tags: ClothingTags, back?: string) => send<Item>("POST", `/scan/${id}/save${back ? `?back=${back}` : ""}`, tags),
  discardDraft: (id: string) => send<void>("DELETE", `/scan/${id}`),

  items: () => request<Item[]>("/items"),
  updateItem: (id: number, tags: ClothingTags) => send<Item>("PUT", `/items/${id}`, tags),
  wearItem: (id: number, day?: string) => send<Item>("POST", `/items/${id}/wear${day ? `?day=${day}` : ""}`),
  unwearItem: (id: number, day?: string) => send<Item>("DELETE", `/items/${id}/wear${day ? `?day=${day}` : ""}`),
  washItem: (id: number, inWash: boolean) => send<Item>("POST", `/items/${id}/wash`, { inWash }),
  sayFit: (id: number, says: FitSays) => send<Item>("POST", `/items/${id}/fit`, { says }),
  /** Goes by the sizes again for everything they said themselves. */
  forgetFits: () => send<Item[]>("POST", "/items/fit/forget"),
  allClean: () => send<Item[]>("POST", "/items/clean"),
  addBasic: (picture: File, tags: ClothingTags) => upload<Item>("/items/basic", picture, { tags: JSON.stringify(tags) }),
  replacePhoto: (id: number, file: File) => upload<Item>(`/items/${id}/photo`, file),
  recutItem: (id: number) => send<Item>("POST", `/items/${id}/recut`),
  /** Asks the AI helper what these would sell for, 40 at most. */
  estimateItems: (itemIds: number[], currency: string) => send<Item[]>("POST", "/items/estimate", { itemIds, currency }),
  /** Has the AI helper look for stains and damage, in the item's photo or in a close-up of one spot. */
  checkCondition: (id: number, spot?: File) => (spot ? upload<Item>(`/items/${id}/condition`, spot) : send<Item>("POST", `/items/${id}/condition`)),
  writeFlaws: (id: number, flaws: Flaw[]) => send<Item>("PUT", `/items/${id}/flaws`, { flaws }),
  planToLeave: (id: number, leaving: Leaving, asking?: number) => send<Item>("POST", `/items/${id}/leaving`, { leaving, asking }),
  gone: () => request<Item[]>("/gone"),
  markGone: (itemIds: number[], soldFor = 0) => send<Item[]>("POST", "/gone", { itemIds, soldFor }),
  bringBack: (id: number) => send<Item>("DELETE", `/gone/${id}`),
  /** They want it although they hardly wear it, so it isn't pointed out for a year. */
  keepItem: (id: number) => send<Item>("POST", `/items/${id}/keep`),
  /** Everything they haven't worn in a year, out of what was never marked as worn. */
  sayUnworn: (itemIds: number[]) => send<Item[]>("POST", "/items/unworn", { itemIds }),
  readPrint: (id: number) => send<Item>("POST", `/items/${id}/print`),
  readLabel: (id: number) => send<Item>("POST", `/items/${id}/label`),
  rotateItem: (id: number, degrees: Turn, side: "front" | "back" = "front") => send<Item>("POST", `/items/${id}/rotate`, { degrees, side }),
  setBack: (id: number, photo: File) => upload<Item>(`/items/${id}/back`, photo),
  removeBack: (id: number) => send<Item>("DELETE", `/items/${id}/back`),
  choosePicture: (id: number, showFlat: boolean) => send<Item>("POST", `/items/${id}/picture`, { showFlat }),
  flatten: (itemIds: number[]) => send<FlattenStatus>("POST", "/flatten", { itemIds }),
  flattenStatus: () => request<FlattenStatus>("/flatten"),
  stopFlatten: () => send<void>("DELETE", "/flatten"),
  deleteItem: (id: number) => send<void>("DELETE", `/items/${id}`),

  weather: () => request<Weather | null>("/weather"),
  generate: (mood: string, note: string, aroundItemId: number | null) =>
    send<GenerateResult>("POST", "/outfits/generate", { mood, note, aroundItemId }),
  outfits: () => request<Outfit[]>("/outfits"),
  favoriteOutfits: () => request<Outfit[]>("/outfits?favorites=true&limit=100"),
  outfit: (id: number) => request<Outfit>(`/outfits/${id}`),
  createOutfit: (itemIds: number[], name: string) => send<Outfit>("POST", "/outfits", { itemIds, name }),
  updateOutfit: (id: number, patch: OutfitPatch) => send<Outfit>("PATCH", `/outfits/${id}`, patch),
  suggestOutfit: (lockedIds: number[], currentIds: number[]) => send<number[]>("POST", "/outfits/suggest", { lockedIds, currentIds }),
  reviewOutfit: (itemIds: number[]) => send<LookReview>("POST", "/outfits/review", { itemIds }),
  wearOutfit: (id: number, day?: string) => send<Outfit>("POST", `/outfits/${id}/wear${day ? `?day=${day}` : ""}`),
  unwearOutfit: (id: number, day?: string) => send<Outfit>("DELETE", `/outfits/${id}/wear${day ? `?day=${day}` : ""}`),

  plan: (start: string, days: number) => request<PlanDay[]>(`/plan?start=${start}&days=${days}`),
  planLook: (day: string, outfitId: number) => send<PlannedLook>("POST", "/plan", { day, outfitId }),
  unplanLook: (id: number) => send<void>("DELETE", `/plan/${id}`),
  planAnother: (id: number) => send<{ planned: number; notice: string | null }>("POST", `/plan/${id}/another`),
  fillPlan: (days: string[], mood: string) => send<{ planned: number; notice: string | null }>("POST", "/plan/fill", { days, mood }),
  diary: (start: string, end: string) => request<DiaryDay[]>(`/diary?start=${start}&end=${end}`),
  sayHowItWas: (day: string, felt: Felt) => send<Felt>("PUT", `/diary/${day}/felt`, felt),
  again: () => request<Again | null>("/again"),
  /** Plans it for its day, or leaves it for now. */
  answerAgain: ({ itemId, lovedDay, day, items }: Again, plan: boolean) =>
    send<PlannedLook | null>("POST", "/again", { itemId, lovedDay, ...(plan && { day, itemIds: items.map((item) => item.id) }) }),
  buying: () => request<Buying>("/buying"),
  checkBuying: (item: Wanted) => send<BuyOpinion>("POST", "/buying/check", item),
  trips: () => request<Trip[]>("/trips"),
  addTrip: (trip: NewTrip) => send<Trip>("POST", "/trips", trip),
  /** Changes the details. Outfits stay, unless `newOutfits` asks for others. */
  editTrip: (id: number, trip: NewTrip & { newOutfits: boolean }) => send<Trip>("PUT", `/trips/${id}`, trip),
  updateTrip: (id: number, patch: { packedIds?: number[]; pajamaIds?: number[]; extras?: Extra[] }) => send<Trip>("PATCH", `/trips/${id}`, patch),
  repackDay: (id: number, day: string) => send<Trip>("POST", `/trips/${id}/days/${day}/another`),
  deleteTrip: (id: number) => send<void>("DELETE", `/trips/${id}`),

  /** Has Tailscale give this app an HTTPS address. */
  secureAddress: (port: string) => send<SecureAnswer>("POST", `/phone/secure?port=${port}`),
  update: (now = false) => request<Update>(`/update${now ? "?now=1" : ""}`),
  startUpdate: () => send<Update>("POST", "/update"),
  askToRemove: () => request<void>("/remove", { method: "POST" }),
  letPhonesIn: () => request<void>("/phone/allow", { method: "POST" }),
  phoneAddresses: (port: string) => request<PhoneAddress[]>(`/phone?port=${port}`),
  /** Sends a backup in parts, since it can be gigabytes, then puts it back. */
  restoreBackup: async (file: File, onSent: (share: number) => void) => {
    let name = "";
    for (let start = 0; start < file.size; start += PART) {
      const query = new URLSearchParams({ start: String(start), ...(name && { upload: name }) });
      const part = await request<{ upload: string }>(`/restore/parts?${query}`, { method: "POST", body: file.slice(start, start + PART) });
      name = part.upload;
      onSent(Math.min(1, (start + PART) / file.size));
    }
    await send<void>("POST", "/restore", { upload: name });
  },
  runningTryOns: () => request<TryOnJob[]>("/tryon"),
  startTryOn: (outfitId: number, avatarId: number | null) =>
    send<TryOnJob>("POST", `/outfits/${outfitId}/tryon`, { avatarId }),
  tryOnJob: (id: string) => request<TryOnJob>(`/tryon/${id}`),
  cancelTryOn: (id: string) => send<void>("DELETE", `/tryon/${id}`),
};

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : t("Something went wrong. Try again.");
}
