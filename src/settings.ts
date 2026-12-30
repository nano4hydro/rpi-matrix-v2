import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";

/** What the panel shows: the record, the AirPlay speakers, or whichever is playing. */
export type Source = "auto" | "turntable" | "airplay";
export const SOURCES: Source[] = ["auto", "turntable", "airplay"];

export type Settings = {
  source: Source;
  /** Home Assistant media_player entities to watch. Empty = use HA_ENTITIES. */
  entities: string[];
};

const PATH = process.env.CONFIG_PATH ?? "./elliestream.json";

const envEntities = () =>
  (process.env.HA_ENTITIES ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

let current: Settings = load();

function load(): Settings {
  const base: Settings = { source: "auto", entities: [] };
  try {
    if (existsSync(PATH)) {
      const raw = JSON.parse(readFileSync(PATH, "utf8"));
      if (SOURCES.includes(raw.source)) base.source = raw.source;
      if (Array.isArray(raw.entities)) {
        base.entities = raw.entities
          .filter((e: unknown) => typeof e === "string")
          .map((e: string) => e.trim())
          .filter((e: string) => /^media_player\.[a-z0-9_]+$/.test(e));
      }
    }
  } catch (error) {
    console.error("settings: could not read", PATH, error);
  }
  return base;
}

export const getSettings = (): Settings => ({ ...current });

/** Entities to watch: the ones saved in the portal, else HA_ENTITIES. */
export const activeEntities = (): string[] =>
  current.entities.length > 0 ? current.entities : envEntities();

export function updateSettings(patch: Partial<Settings>): Settings {
  const next = { ...current };
  if (patch.source && SOURCES.includes(patch.source)) next.source = patch.source;
  if (Array.isArray(patch.entities)) {
    next.entities = patch.entities.filter((e) =>
      /^media_player\.[a-z0-9_]+$/.test(e),
    );
  }
  current = next;
  try {
    writeFileSync(`${PATH}.tmp`, JSON.stringify(next, null, 2));
    renameSync(`${PATH}.tmp`, PATH);
  } catch (error) {
    console.error("settings: could not save", PATH, error);
  }
  return getSettings();
}
