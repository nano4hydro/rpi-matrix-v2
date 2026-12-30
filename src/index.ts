import { BRAND } from "./brand";
import { DualMatrix, setNativeFontFactory, VirtualMatrix } from "./surface";
import { startWeb } from "./web/server";

// VIRTUAL_ONLY=1 runs everything except the physical panel (for development
// on a computer, or if you only want the web view).
const virtualOnly = process.env.VIRTUAL_ONLY === "1";

let real: any = null;
if (!virtualOnly) {
  const { GpioMapping, LedMatrix, Font } = await import("./module");
  setNativeFontFactory((name, path) => new Font(name, path));

  real = new LedMatrix(
    {
      ...LedMatrix.defaultMatrixOptions(),
      rows: 32,
      cols: 64,
      chainLength: 1,
      // Pi 4 wired straight to the Waveshare panel (no Adafruit bonnet)
      hardwareMapping: GpioMapping.Regular,
      parallel: 1,
      disableHardwarePulsing: true,
      // If colors look wrong, try "RGB" or "GRB"
      ledRgbSequence: "RBG",
    },
    { ...LedMatrix.defaultRuntimeOptions(), gpioSlowdown: 4 },
  );

  // Graceful exit on Ctrl+C
  process.on("SIGINT", () => {
    console.log("Received SIGINT");
    real.clear();
    real.sync();
    process.exit(0);
  });
}

const virtual = new VirtualMatrix(64, 32);
const surface = new DualMatrix(real, virtual);

// APP=clock | now-playing (defaults to now-playing when HA_TOKEN or AUTOSTREAM_URL is set)
const app =
  process.env.APP ??
  (process.env.HA_TOKEN || process.env.AUTOSTREAM_URL ? "now-playing" : "clock");

console.log(`${BRAND}: starting ${app}${virtualOnly ? " (virtual panel only)" : ""}`);

if (app === "now-playing") {
  startWeb(virtual);
  const { run } = await import("./apps/now-playing");
  run(surface);
} else {
  if (!real) throw new Error("The clock needs the real panel (unset VIRTUAL_ONLY).");
  const { run } = await import("./apps/letter-clock");
  run(real);
}
