import { activeEntities, getSettings } from "./settings";

/**
 * Where "what is playing" comes from:
 *   turntable - autostream on this Pi (the record, matched by Shazam)
 *   airplay   - AirPlay speakers exposed to Home Assistant
 */

export type Track = {
  state: "playing" | "paused";
  title: string;
  artist: string;
  source: "turntable" | "airplay";
};

const HA_URL = (process.env.HA_URL ?? "http://homeassistant.local:8123").replace(
  /\/+$/,
  "",
);
const HA_TOKEN = process.env.HA_TOKEN ?? "";
export const AUTOSTREAM_URL = (process.env.AUTOSTREAM_URL ?? "").replace(
  /\/+$/,
  "",
);

export const haConfigured = () => Boolean(HA_TOKEN);
export const autostreamConfigured = () => Boolean(AUTOSTREAM_URL);

/** BDF fonts only cover basic Latin: strip accents, replace the rest. */
export const toDisplay = (s: unknown): string =>
  String(s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/[^\x20-\x7e]/g, "?")
    .trim();

// ---------------------------------------------------------------- Home Assistant

type HAState = {
  entity_id?: string;
  state: string;
  attributes: Record<string, unknown>;
};

async function haGet<T>(path: string): Promise<T | null> {
  try {
    const res = await fetch(`${HA_URL}${path}`, {
      headers: { Authorization: `Bearer ${HA_TOKEN}` },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function fetchHaTrack(): Promise<Track | null> {
  if (!HA_TOKEN) return null;
  const states = await Promise.all(
    activeEntities().map((e) => haGet<HAState>(`/api/states/${e}`)),
  );
  const pick =
    states.find((s) => s?.state === "playing") ??
    states.find((s) => s?.state === "paused");
  if (!pick) return null;

  const a = pick.attributes;
  const title = toDisplay(a.media_title);
  if (!title) return null;

  return {
    state: pick.state as Track["state"],
    title,
    artist: toDisplay(a.media_artist),
    source: "airplay",
  };
}

export type HaPlayer = {
  entity: string;
  name: string;
  state: string;
  title: string;
  artist: string;
};

/** Every media_player in Home Assistant, for the portal's speaker picker. */
export async function listHaPlayers(): Promise<HaPlayer[] | null> {
  if (!HA_TOKEN) return null;
  const all = await haGet<HAState[]>("/api/states");
  if (!all) return null;
  return all
    .filter((s) => s.entity_id?.startsWith("media_player."))
    .map((s) => ({
      entity: String(s.entity_id),
      name: String(s.attributes.friendly_name ?? s.entity_id),
      state: s.state,
      title: toDisplay(s.attributes.media_title),
      artist: toDisplay(s.attributes.media_artist),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------- autostream

type TrackSnapshot = {
  state?: string;
  title?: string;
  artist?: string;
  input_index?: number | null;
};

type AutostreamState = {
  parts?: {
    session?: { active?: boolean; source?: string | null };
    track?: { enabled?: boolean; service_enabled?: boolean; entries?: Record<string, TrackSnapshot> };
    outputs?: { connected?: boolean; units?: Record<string, unknown>[] };
    appliance?: { hostname?: string; configured?: boolean; version?: string };
  };
};

async function autostreamState(parts: string): Promise<AutostreamState | null> {
  if (!AUTOSTREAM_URL) return null;
  try {
    const res = await fetch(`${AUTOSTREAM_URL}/api/v1/state?parts=${parts}`, {
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    return (await res.json()) as AutostreamState;
  } catch {
    return null;
  }
}

/**
 * autostream: while a session is live (the record is playing) this reports
 * ON AIR. Once Shazam has matched, it carries the title and artist; before
 * that it shows "Listening...".
 */
async function fetchAutostreamTrack(): Promise<Track | null> {
  const body = await autostreamState("session,track");
  const session = body?.parts?.session;
  if (!session?.active) return null;

  const entries = Object.values(body?.parts?.track?.entries ?? {});
  // Prefer the input that is the live source ("input1" -> 1).
  const live = Number((session.source ?? "").replace(/\D/g, "")) || null;
  const pick =
    entries.find((e) => e.input_index === live && e.title) ??
    entries.find((e) => e.state === "identified" && e.title);

  if (pick?.title) {
    return {
      state: "playing",
      title: toDisplay(pick.title),
      artist: toDisplay(pick.artist),
      source: "turntable",
    };
  }
  return { state: "playing", title: "Listening...", artist: "", source: "turntable" };
}

export type SpeakerRow = {
  name: string;
  on: boolean;
  volume: number;
  muted: boolean;
  availability: string;
};

export type AutostreamOverview = {
  reachable: boolean;
  hostname: string;
  configured: boolean;
  sessionActive: boolean;
  identification: string;
  speakers: SpeakerRow[];
};

/** Read-only summary of autostream for the portal. */
export async function autostreamOverview(): Promise<AutostreamOverview | null> {
  if (!AUTOSTREAM_URL) return null;
  const body = await autostreamState("appliance,session,track,outputs");
  if (!body?.parts) {
    return {
      reachable: false,
      hostname: "",
      configured: false,
      sessionActive: false,
      identification: "",
      speakers: [],
    };
  }
  const p = body.parts;
  const entries = Object.values(p.track?.entries ?? {});
  const ident =
    entries.find((e) => e.state === "identified")?.state ??
    entries[0]?.state ??
    "";
  return {
    reachable: true,
    hostname: String(p.appliance?.hostname ?? ""),
    configured: Boolean(p.appliance?.configured),
    sessionActive: Boolean(p.session?.active),
    identification: ident,
    speakers: (p.outputs?.units ?? [])
      .filter((u) => !u.hidden)
      .map((u) => ({
        name: String(u.name ?? ""),
        on: Boolean(u.selected) && u.availability !== "password",
        volume: Number(u.volume ?? 0),
        muted: Boolean(u.muted),
        availability: String(u.availability ?? ""),
      })),
  };
}

// ---------------------------------------------------------------- the choice

/** What the display should show, following the portal's "source" setting. */
export async function fetchTrack(): Promise<Track | null> {
  const { source } = getSettings();
  if (source !== "airplay") {
    const vinyl = await fetchAutostreamTrack();
    if (vinyl) return vinyl;
    if (source === "turntable") return null;
  }
  return fetchHaTrack();
}
