# HoloFan Control

- **Web app:** https://lazharmeguedmi.github.io/holofan-control/
- **Android app:** [HoloFanControl.apk](https://github.com/lazharmeguedmi/holofan-control/releases/latest/download/HoloFanControl.apk). Open this link on the phone and allow "install unknown apps".

An iPhone / Android / web app that controls LED hologram fans over their Wi-Fi.
It supports the four protocol families described in `../WIFI-PROTOCOL.md`.

| Fan family | Detect | List | Play | Pause/Next/Prev | Loop | Power | Brightness | Upload | Delete |
|---|---|---|---|---|---|---|---|---|---|
| S-series (official, 10.10.10.1:50200) | ✅ | ❌ not in protocol | by number | ✅ | one | ✅ | ✅ | ❌ | ❌ |
| 5D HOLO F1 (HTTP :80) | ✅ | ✅ | ✅ | pause, prev | ✅ | ✅ | ❌ | ✅ | ✅ |
| Legacy TCP (:5233 / :5499) | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ | ✅ | ✅ |
| 3D Circle (:20320) | ✅ | ✅ | ❌ | ✅ toggle | ✅ | toggle | ✅ | ❌ | ❌ |

**Nothing here has been tried on a real fan yet.** The tests check the byte formats against the
published reverse-engineering notes, and a built-in fan simulator.

## Studio (anamorphic content)

Open **Studio** from the start screen or from a connected fan.

- **Anamorphic 3D from a logo:** the logo becomes a solid, extruded 3D object drawn in real
  perspective. Effects: Float, 3D spin, Swing, Pop-out. Tune it for where the audience stands
  (below / level / above the fan), the depth, and whether a black or white background drops out.
- **Video (MP4):** any clip, including ready-made anamorphic videos, is fitted into the round display at 20 fps.
- **Still photo.**
- **Preview:** shows the result at the fan's real LED resolution, with dark parts see-through.
- **Output:** on the phone, *Send to the fan*. On the web, *Download .bin* and copy it to the fan's micro-SD card.

## Web app and Android APK

```bash
npx expo export -p web --output-dir dist-web     # static web app: host dist-web/ anywhere
cd android && gradlew assembleRelease              # APK: android/app/build/outputs/apk/release/app-release.apk
```

The APK is signed with the debug key, so it installs directly ("install unknown apps"). It is not ready for the Play Store.
Set `sdk.dir` in `android/local.properties` to your Android SDK folder (`C:/Android/SDK` on this PC).

## Run it

```bash
npm install
npm test            # protocol + encoder tests (22)
npm run web         # web version: demo fan only (browsers can't reach real fans)
```

Real fans need a **development build** on a phone, because the app uses raw TCP sockets
(`react-native-tcp-socket`), which Expo Go doesn't include:

```bash
npx expo run:android          # needs Android Studio, phone on USB
npx eas-cli@latest build --profile development --platform ios   # iPhone, built in the cloud (no Mac needed)
```

On the phone: join the fan's Wi-Fi (5D_…, 3D-…, 3D_42CM_…), open the app, tap **Find my fan**.

## Test without a fan

```bash
npm run mock-fan -- legacy     # or f1http, sseries, circle
```

That runs a fake fan on this PC. In the app, open **advanced options**, enter the PC's IP address,
and turn on **Test fan on a PC**. The F1 mock uses port 8080 instead of 80.

## Layout

- `src/protocols/`: one driver per fan family, plus auto-detection. Everything goes over plain TCP
  (even F1's HTTP), so Android can be pinned to the fan's Wi-Fi.
- `src/encoder/bin.ts`: picture → fan `.bin`. Ported from HoloFan (MIT). Byte-identical to the
  reference on profiles 1, 5, 7 and 10 (`npm run parity`).
- `src/sim/`: software fan used by the tests, `mock-fan` and the web demo.
- `src/ui/`: the screens.

## Credits

The protocol knowledge comes from these projects:
- [192-164-1-1/HoloFan](https://github.com/192-164-1-1/HoloFan) (MIT): legacy protocol + encoder.
- [nmz787/missyou_3d_hologram_pov](https://github.com/nmz787/missyou_3d_hologram_pov): F1 HTTP endpoints.
- [Natrinicle/remote_codes](https://github.com/Natrinicle/remote_codes): F1 notes.
- [Michdo93/hologram-fan-projector](https://github.com/Michdo93/hologram-fan-projector): 3D Circle.
- MISSYOU's own manual appendix: the S-series commands.
