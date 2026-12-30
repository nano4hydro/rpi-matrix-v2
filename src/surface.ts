import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { type BdfFont, parseBdf } from "./apps/outline-banner";

/**
 * The drawing calls the now-playing screen uses. The real LED panel and the
 * virtual one on the web both implement it, so they always show the same pixels.
 */
export interface Surface {
  width(): number;
  height(): number;
  clear(): void;
  sync(): void;
  brightness(percent: number): void;
  fgColor(color: number): void;
  font(font: AppFont): void;
  drawText(text: string, x: number, y: number): void;
  setPixel(x: number, y: number): void;
}

type NativeFontFactory = (name: string, path: string) => unknown;
let nativeFactory: NativeFontFactory | null = null;

/** Called once when the real panel is present. */
export function setNativeFontFactory(factory: NativeFontFactory) {
  nativeFactory = factory;
}

/** Finds a font file: as given, then in the project's fonts folder. */
function resolveFontPath(path: string): string {
  const candidates = [
    path,
    join(process.cwd(), "src/module/fonts", basename(path)),
    join(import.meta.dir, "module/fonts", basename(path)),
  ];
  return candidates.find((c) => existsSync(c)) ?? path;
}

/** A BDF font that works on the virtual panel and, when present, the real one. */
export class AppFont {
  readonly bdf: BdfFont;
  private nativeFont: unknown = null;

  constructor(
    readonly name: string,
    readonly path: string,
  ) {
    this.bdf = parseBdf(readFileSync(resolveFontPath(path), "utf8"));
  }

  /** The panel library's own font object (created on first use). */
  native(): unknown {
    if (!this.nativeFont && nativeFactory) {
      this.nativeFont = nativeFactory(this.name, this.path);
    }
    return this.nativeFont;
  }

  stringWidth(text: string): number {
    let w = 0;
    for (const ch of text) {
      w += this.bdf.glyphs.get(ch.codePointAt(0) ?? 32)?.advance ?? 0;
    }
    return w;
  }
}

/** A 64x32 RGB frame in memory, drawn exactly as the panel library draws it. */
export class VirtualMatrix implements Surface {
  readonly cols: number;
  readonly rows: number;
  readonly pixels: Uint8Array;
  private color: [number, number, number] = [255, 255, 255];
  private current: AppFont | null = null;
  private listeners = new Set<(frame: Uint8Array) => void>();

  constructor(cols = 64, rows = 32) {
    this.cols = cols;
    this.rows = rows;
    this.pixels = new Uint8Array(cols * rows * 3);
  }

  width() {
    return this.cols;
  }
  height() {
    return this.rows;
  }
  brightness(_percent: number) {}

  clear() {
    this.pixels.fill(0);
  }

  fgColor(color: number) {
    this.color = [(color >> 16) & 255, (color >> 8) & 255, color & 255];
  }

  font(font: AppFont) {
    this.current = font;
  }

  setPixel(x: number, y: number) {
    if (x < 0 || y < 0 || x >= this.cols || y >= this.rows) return;
    const i = (y * this.cols + x) * 3;
    this.pixels[i] = this.color[0];
    this.pixels[i + 1] = this.color[1];
    this.pixels[i + 2] = this.color[2];
  }

  /** y is the top of the font cell, as in the panel library's binding. */
  drawText(text: string, x: number, y: number) {
    const font = this.current?.bdf;
    if (!font) return;
    let pen = x;
    for (const ch of text) {
      const g = font.glyphs.get(ch.codePointAt(0) ?? 32);
      if (!g) continue;
      for (let r = 0; r < g.height; r++) {
        for (let c = 0; c < g.width; c++) {
          if (g.rows[r][c]) {
            this.setPixel(
              pen + g.xOff + c,
              y + font.ascent - (g.yOff + g.height) + r,
            );
          }
        }
      }
      pen += g.advance;
    }
  }

  /** A finished frame: tell the web viewers. */
  sync() {
    for (const listener of this.listeners) listener(this.pixels);
  }

  onFrame(listener: (frame: Uint8Array) => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

/** Draws on the real panel (when there is one) and the virtual one together. */
export class DualMatrix implements Surface {
  constructor(
    private real: any | null,
    readonly virtual: VirtualMatrix,
  ) {}

  width() {
    return this.virtual.width();
  }
  height() {
    return this.virtual.height();
  }
  clear() {
    this.real?.clear();
    this.virtual.clear();
  }
  sync() {
    this.real?.sync();
    this.virtual.sync();
  }
  brightness(percent: number) {
    this.real?.brightness(percent);
    this.virtual.brightness(percent);
  }
  fgColor(color: number) {
    this.real?.fgColor(color);
    this.virtual.fgColor(color);
  }
  font(font: AppFont) {
    if (this.real) this.real.font(font.native());
    this.virtual.font(font);
  }
  drawText(text: string, x: number, y: number) {
    this.real?.drawText(text, x, y);
    this.virtual.drawText(text, x, y);
  }
  setPixel(x: number, y: number) {
    this.real?.setPixel(x, y);
    this.virtual.setPixel(x, y);
  }
}
