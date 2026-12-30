# Turntable + LED matrix on one Pi

One Raspberry Pi 4 does everything:

```
turntable -> Behringer UFO202 (USB) -> Pi 4 -> autostream -> AirPlay speakers
                                          |        |
                                          |        +-- Shazam song match
                                          +-- this app -> 64x32 LED panel
```

autostream captures the USB audio, streams it to your speakers and identifies the
record with Shazam. This app asks autostream's web page (on the same Pi) what it
heard and draws it on the panel:

- record playing, song matched: red **ON AIR** and `Song Name by Artist` scrolling
- record playing, not matched yet: red **ON AIR** and `Listening...`
- nothing playing: dim 12-hour clock and date

autostream is not modified; the matrix only reads `GET /api/v1/state` (no PIN needed).

## Install

1. Flash **Raspberry Pi OS Lite, 64-bit (Trixie)** to the Pi 4 and plug in the UFO202
   (USB) and the LED panel wiring.
2. Install autostream (see its README):
   `curl -fsSL https://raw.githubusercontent.com/lo-tech-systems/autostream/main/bootstrap.sh | sudo bash`
3. Open `http://<hostname>.local/`, finish setup, choose the UFO202 as the input and your
   speakers as outputs, then turn on **Setup > Track Identification**.
4. On your computer, set `hostname` in `sync.config.json`, then:
   `bun run build && bun run sync`
5. On the Pi, install the service:
   `sudo cp deploy/led-matrix.service /etc/systemd/system/` (copy the file over first if
   needed), then `sudo systemctl daemon-reload && sudo systemctl enable --now led-matrix`

Test without the service first: `AUTOSTREAM_URL=http://127.0.0.1 /root/clock`.

## Keeping the panel steady

autostream does real-time audio work on the same CPU. The panel is driven in software
(`disableHardwarePulsing`), so heavy load can make it flicker. If you see that, reserve one
core for the matrix by adding `isolcpus=3` to the single line in `/boot/firmware/cmdline.txt`
and rebooting. Keep a copy of the file first: a broken `cmdline.txt` stops the Pi booting.

## Troubleshooting

- **Clock never changes to ON AIR:** open `http://127.0.0.1/api/v1/state?parts=session,track`
  on the Pi (`curl`). `session.active` should become `true` while a record plays. If not,
  fix the input in autostream's Setup first.
- **Stuck on `Listening...`:** Track Identification is off, the Pi has no internet, or
  Shazam did not recognise the record. See autostream's track identification docs.
- **Colors wrong:** change `ledRgbSequence` in `src/index.ts`.

autostream has its own non-commercial licence; this app only talks to it over HTTP.
