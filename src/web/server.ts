import { timingSafeEqual } from "node:crypto";
import { currentTrack } from "../apps/now-playing";
import { BRAND, SITE } from "../brand";
import { getSettings, updateSettings } from "../settings";
import {
  autostreamConfigured,
  autostreamOverview,
  haConfigured,
  listHaPlayers,
} from "../sources";
import type { VirtualMatrix } from "../surface";
import displayClient from "./display-client.txt" with { type: "text" };
import favicon from "./favicon.svg.txt" with { type: "text" };
import portalClient from "./portal-client.txt" with { type: "text" };
import portalHtml from "./portal.html" with { type: "text" };
import publicHtml from "./public.html" with { type: "text" };
import style from "./style.css" with { type: "text" };

const COLS = 64;
const ROWS = 32;
const MAX_VIEWERS = 100;

const PUBLIC_PORT = Number(process.env.PUBLIC_PORT ?? 8081);
const PUBLIC_HOST = process.env.PUBLIC_HOST ?? "0.0.0.0";
const PORTAL_PORT = Number(process.env.PORTAL_PORT ?? 8080);
const PORTAL_HOST = process.env.PORTAL_HOST ?? "0.0.0.0";
const PORTAL_PIN = process.env.PORTAL_PIN ?? "";

const securityHeaders = (nonce: string, connect: string) => ({
  "Content-Security-Policy": [
    "default-src 'none'",
    `script-src 'nonce-${nonce}'`,
    `style-src 'nonce-${nonce}'`,
    "img-src 'self' data:",
    `connect-src ${connect}`,
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; "),
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-store",
});

function page(
  template: string,
  extra: Record<string, string>,
  connect: string,
): Response {
  const nonce = crypto.randomUUID().replace(/-/g, "");
  let html = template
    .replaceAll("__NONCE__", nonce)
    .replace("__STYLE__", () => style)
    .replace("__DISPLAY__", () => displayClient);
  for (const [k, v] of Object.entries(extra)) html = html.replace(k, () => v);
  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      ...securityHeaders(nonce, connect),
    },
  });
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });

const faviconResponse = () =>
  new Response(favicon, {
    headers: { "Content-Type": "image/svg+xml", "Cache-Control": "public, max-age=86400" },
  });

/** What viewers see in words: the song on screen, or nothing. */
function nowInfo() {
  const t = currentTrack();
  return {
    type: "now",
    brand: BRAND,
    site: SITE,
    track: t
      ? { title: t.title, artist: t.artist, state: t.state, source: t.source }
      : null,
  };
}

// ------------------------------------------------------------------ frames

/** Sends the virtual panel to every viewer: a full frame, then only changes. */
class FrameHub {
  private last = new Uint8Array(COLS * ROWS * 3);
  private seq = 0;
  private have = false;
  publish: (data: Uint8Array) => void = () => {};

  full(): Uint8Array {
    const out = new Uint8Array(3 + this.last.length);
    out[0] = 0;
    out[1] = this.seq & 255;
    out[2] = (this.seq >> 8) & 255;
    out.set(this.last, 3);
    return out;
  }

  push(frame: Uint8Array) {
    const changed: number[] = [];
    for (let p = 0; p < COLS * ROWS; p++) {
      const i = p * 3;
      if (
        !this.have ||
        frame[i] !== this.last[i] ||
        frame[i + 1] !== this.last[i + 1] ||
        frame[i + 2] !== this.last[i + 2]
      ) {
        changed.push(p);
      }
    }
    if (this.have && changed.length === 0) return;
    this.seq = (this.seq + 1) & 0xffff;
    this.last.set(frame);
    this.have = true;

    if (changed.length > 400) {
      this.publish(this.full());
      return;
    }
    const out = new Uint8Array(5 + changed.length * 5);
    out[0] = 1;
    out[1] = this.seq & 255;
    out[2] = (this.seq >> 8) & 255;
    out[3] = changed.length & 255;
    out[4] = (changed.length >> 8) & 255;
    let o = 5;
    for (const p of changed) {
      out[o++] = p & 255;
      out[o++] = (p >> 8) & 255;
      out[o++] = frame[p * 3];
      out[o++] = frame[p * 3 + 1];
      out[o++] = frame[p * 3 + 2];
    }
    this.publish(out);
  }
}

// ------------------------------------------------------------------ public view

function startPublic(virtual: VirtualMatrix) {
  const hub = new FrameHub();
  let viewers = 0;
  let lastInfo = "";

  const server = Bun.serve<{ id: number }>({
    port: PUBLIC_PORT,
    hostname: PUBLIC_HOST,
    fetch(req, srv) {
      const url = new URL(req.url);
      if (req.method !== "GET" && req.method !== "HEAD") {
        return new Response("Method not allowed", { status: 405 });
      }
      switch (url.pathname) {
        case "/":
          return page(publicHtml, {}, "'self' ws: wss:");
        case "/ws":
          if (viewers >= MAX_VIEWERS) {
            return new Response("Too many viewers", { status: 503 });
          }
          return srv.upgrade(req, { data: { id: 0 } })
            ? undefined
            : new Response("Expected a WebSocket", { status: 426 });
        case "/api/now":
          return json(nowInfo());
        case "/favicon.svg":
          return faviconResponse();
        case "/healthz":
          return json({ ok: true });
        default:
          return new Response("Not found", { status: 404 });
      }
    },
    websocket: {
      maxPayloadLength: 1024,
      idleTimeout: 120,
      backpressureLimit: 512 * 1024,
      closeOnBackpressureLimit: true,
      open(ws) {
        viewers++;
        ws.subscribe("frames");
        ws.sendBinary(hub.full());
        ws.sendText(JSON.stringify(nowInfo()));
      },
      message() {
        // viewers cannot send anything
      },
      close() {
        viewers = Math.max(0, viewers - 1);
      },
    },
  });

  hub.publish = (data) => {
    server.publish("frames", data);
  };
  virtual.onFrame((f) => hub.push(f));

  // Words for the page: send when the song changes, and now and then so idle
  // connections stay alive through proxies.
  let tick = 0;
  setInterval(() => {
    const info = JSON.stringify(nowInfo());
    tick++;
    if (info !== lastInfo || tick % 10 === 0) {
      lastInfo = info;
      server.publish("frames", info);
    }
  }, 1500);

  console.log(`${BRAND}: web view on http://${PUBLIC_HOST}:${PUBLIC_PORT}/`);
  return server;
}

// ------------------------------------------------------------------ portal

function authorised(req: Request): boolean {
  if (!PORTAL_PIN) return true;
  const header = req.headers.get("authorization") ?? "";
  if (!header.startsWith("Basic ")) return false;
  let given = "";
  try {
    const decoded = atob(header.slice(6));
    given = decoded.slice(decoded.indexOf(":") + 1);
  } catch {
    return false;
  }
  const a = Buffer.from(given);
  const b = Buffer.from(PORTAL_PIN);
  return a.length === b.length && timingSafeEqual(a, b);
}

function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === req.headers.get("host");
  } catch {
    return false;
  }
}

function startPortal() {
  const server = Bun.serve({
    port: PORTAL_PORT,
    hostname: PORTAL_HOST,
    async fetch(req) {
      if (!authorised(req)) {
        return new Response("Sign in with the portal PIN as the password.", {
          status: 401,
          headers: { "WWW-Authenticate": `Basic realm="${BRAND} portal"` },
        });
      }
      const url = new URL(req.url);

      if (req.method === "GET") {
        switch (url.pathname) {
          case "/":
            return page(
              portalHtml,
              { __PUBLIC_PORT__: String(PUBLIC_PORT), __PORTAL__: portalClient },
              `'self' ws: wss:`,
            );
          case "/favicon.svg":
            return faviconResponse();
          case "/api/status":
            return json({
              brand: BRAND,
              site: SITE,
              settings: getSettings(),
              now: nowInfo().track,
              homeAssistant: { configured: haConfigured() },
              autostream: autostreamConfigured() ? await autostreamOverview() : null,
            });
          case "/api/ha/players":
            return json({ players: await listHaPlayers() });
        }
        return new Response("Not found", { status: 404 });
      }

      if (req.method === "POST" && url.pathname === "/api/settings") {
        // Only this portal's own page can send this: custom header + same origin.
        if (req.headers.get("x-requested-with") !== "elliestream" || !sameOrigin(req)) {
          return json({ error: "forbidden" }, 403);
        }
        let body: unknown;
        try {
          body = await req.json();
        } catch {
          return json({ error: "invalid_json" }, 400);
        }
        const b = (body ?? {}) as { source?: unknown; entities?: unknown };
        const patch: Parameters<typeof updateSettings>[0] = {};
        if (typeof b.source === "string") patch.source = b.source as never;
        if (Array.isArray(b.entities)) {
          patch.entities = b.entities.filter((e): e is string => typeof e === "string");
        }
        return json({ ok: true, settings: updateSettings(patch) });
      }
      return new Response("Not found", { status: 404 });
    },
  });
  console.log(
    `${BRAND}: portal on http://${PORTAL_HOST}:${PORTAL_PORT}/${PORTAL_PIN ? " (PIN required)" : ""}`,
  );
  return server;
}

export function startWeb(virtual: VirtualMatrix) {
  startPublic(virtual);
  startPortal();
}
