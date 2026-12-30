# EllieStream (EllieStream.com)

One Raspberry Pi 4 runs the turntable, the LED panel, a web portal and a public web view.

```
turntable -> Behringer UFO202 (USB) -> Pi 4 -> autostream -> AirPlay speakers / HomePods
                                          |        |
                                          |        +-- Shazam song match
                                          +-- EllieStream (this app)
                                                 |-- 64x32 LED panel
                                                 |-- Portal        :8080  (your network)
                                                 +-- Web view      :8081  (can be published)
```

autostream is not modified. It captures the USB audio, sends it to your speakers and
identifies the record. EllieStream reads autostream's state page on the same Pi.

## What the display shows

- Record playing, song matched: red **ON AIR** and `Song Name by Artist` scrolling
- Record playing, not matched yet: **ON AIR** and `Listening...`
- AirPlay speakers (from Home Assistant) playing: the same layout, or **PAUSED** when paused
- Nothing playing: dim 12-hour clock and date

The web view shows exactly the same pixels as the panel.

## The portal (port 8080)

Open `http://<pi-name>.local:8080/`.

- **Live display** preview.
- **What the display shows:** Automatic (turntable while a record plays, otherwise
  AirPlay speakers), Turntable only, or AirPlay speakers only.
- **Turntable to AirPlay speakers:** shows autostream's status and speakers, with a button
  that opens autostream's own page. Choosing which HomePods play the record and their
  volume is still done there (`http://<pi-name>.local/`).
- **AirPlay speakers on Home Assistant:** pick which media players can appear on the display.
- Set `PORTAL_PIN` to ask for a password. **Do not publish the portal to the internet.**

## Install

1. Flash **Raspberry Pi OS Lite, 64-bit (Trixie)** to the Pi 4. Plug in the UFO202 (USB) and
   wire the panel.
2. Install autostream:
   `curl -fsSL https://raw.githubusercontent.com/lo-tech-systems/autostream/main/bootstrap.sh | sudo bash`
3. Open `http://<pi-name>.local/`, finish setup, choose the UFO202 as the input and your
   HomePods as outputs, then turn on **Setup > Track Identification**.
4. On your computer, set `hostname` in `sync.config.json`, then `bun run build && bun run sync`.
5. Copy `deploy/elliestream.service` to the Pi, edit it, and:
   `sudo cp elliestream.service /etc/systemd/system/ && sudo systemctl daemon-reload && sudo systemctl enable --now elliestream`

Tip: `sudo hostnamectl set-hostname elliestream` makes the pages `elliestream.local`.

Test first by hand: `AUTOSTREAM_URL=http://127.0.0.1 /root/elliestream`.
To try everything without the panel (for example on a computer), run
`VIRTUAL_ONLY=1 AUTOSTREAM_URL=... bun src/index.ts`.

## Publish the web view with Cloudflare

The web view (port 8081) has no sign-in and no controls: it only shows what is on the
display. It does tell viewers which song is playing at your home, so publish it only if
that is what you want.

1. Set `PUBLIC_HOST=127.0.0.1` in the service file so only the local tunnel can reach it,
   then restart the service.
2. Install `cloudflared` on the Pi and create a tunnel (Cloudflare Zero Trust > Networks >
   Tunnels). Add a public hostname on your domain, for example `now.elliestream.com`,
   pointing at `http://localhost:8081`. WebSockets work through tunnels by default.
3. Optional: put a Cloudflare Access policy in front if you want it private.

Never point a tunnel at port 8080 (the portal) or port 80 (autostream).

## Keeping the panel steady

autostream does real-time audio work on the same CPU, and the panel is driven in software.
If you see flicker, reserve a core for the matrix: add `isolcpus=3` to the single line in
`/boot/firmware/cmdline.txt` and reboot (keep a copy of the file first).

## Troubleshooting

- **Never shows ON AIR:** on the Pi, `curl 'http://127.0.0.1/api/v1/state?parts=session,track'`.
  `session.active` should turn `true` while a record plays. If not, fix the input in autostream.
- **Stuck on `Listening...`:** Track Identification is off, there is no internet, or Shazam
  did not recognise the record.
- **Portal says Home Assistant is not set up:** set `HA_URL` and `HA_TOKEN` in the service file.
- **Colors wrong:** change `ledRgbSequence` in `src/index.ts`.

autostream has its own non-commercial licence; EllieStream only talks to it over HTTP.
