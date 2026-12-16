# Call pilots

TLDR: `pnpm pilot:call` runs live voice calls with the EA, end to end, on a computer browser or on
an Android emulator, and checks each scenario from evidence instead of a person listening. It
starts a private Seti and a private EA, drives a real Chrome with a real WebRTC stack, speaks into
it from audio files, and records what the page showed and what the EA heard and said. A run costs
nothing: speech to text and text to speech run on this host, and the model's replies are scripted.

```sh
pnpm build                                        # the UI build the private Seti serves
pnpm pilot:call                                   # every desktop scenario
pnpm pilot:call --scenario hidden-30s             # one scenario
pnpm pilot:call --target android                  # the Android scenarios, see below
pnpm pilot:call --app ../other-checkout           # run another checkout's Seti, EA and UI
```

Each run writes `~/.cache/seti-pilot/runs/<time>/`: `verdicts.txt` with one line per scenario, and
per scenario `timeline.jsonl`, `checks.json` and the caller's audio. The private Seti's and EA's
logs are in the run's `stack-*` folder. Agents on a shared host start it through the slot wrapper.

## What is real and what is not

| Part               | In a pilot                                                                  |
| ------------------ | --------------------------------------------------------------------------- |
| Seti server and UI | Real: this checkout's server and `ui/dist`, own port, folder and database   |
| EA                 | Real: `seti_ea` with its pipeline, VAD, turn taking, transport and sessions |
| WebRTC             | Real: Chrome and aiortc over UDP on loopback, no TURN                       |
| Caller's voice     | Piper TTS rendered to WAV, played by Chrome's fake microphone               |
| Speech to text     | Real, local: Whisper tiny.en behind a Deepgram-compatible socket            |
| EA's voice         | Real, local: Piper behind an ElevenLabs-compatible socket                   |
| Model              | Scripted: it answers "You said: <what it heard>"                            |
| Network drop       | The EA's UDP sockets drop every datagram, and Chrome goes offline           |
| Deploy             | The page starts on an older build; mid-call the real build and Seti restart |

The EA runs from `ea/pilot/pilot_ea.py`, which points the EA's Deepgram and ElevenLabs clients at
the local services in `ea/pilot/services.py`, keeps its ICE on loopback, and adds a switch to drop
its UDP. The models download once into `~/.cache/seti-pilot` (about 190 MB).

## Evidence

A scenario's timeline merges three sources by wall-clock time:

- The page, sampled every second over the DevTools protocol: the call status the bar shows, the
  page's visibility, peer connections and their states, packets sent and received, the energy of
  the microphone audio sent and of the EA audio received, microphone opens, mutes and ends, and
  toasts.
- The EA: each second of caller audio its speech to text received with its level (`ea-audio`),
  each transcript (`ea-heard`), each model turn, each line it spoke with its level (`ea-says`),
  and each offer and session it took.
- The rig: when it hid the page, dropped the network, ended the call and so on.

A check reads only these rows, for example "the EA received audio with no gap over 3 s while the
page was hidden" or "a transcript after the return contains garden".

## Desktop scenarios

Chrome runs headed under Xvfb and is driven over the DevTools protocol in its own default
context, so a tab behind another is hidden and throttled as for a user; Playwright's own launch
keeps every tab visible, which hides exactly the faults these scenarios look for.

| Scenario             | What it does                                                           |
| -------------------- | ---------------------------------------------------------------------- |
| `answer`             | Speak, be heard, get an answer back                                    |
| `hidden-30s`         | Another tab in front for 30 s while silent, back and quiet 60 s, speak |
| `hidden-3min`        | The same, hidden for 3 minutes                                         |
| `return-quiet-room`  | Hidden 30 s, then back and quiet for 60 s in a -70 dBFS room           |
| `return-quiet-zeros` | The same with exact zeros, as noise suppression gives a quiet room     |
| `speak-hidden`       | Speak while another tab is in front                                    |
| `minimised`          | Speak while the window is minimised, then again after restoring it     |
| `drop-5s`            | Drop the network for 5 s, then speak                                   |
| `drop-40s`           | Drop the network for 40 s, then speak                                  |
| `mic-switch`         | Pick another microphone in Settings, EA mid-call                       |
| `ea-ends-hidden`     | The EA ends the call while the page is hidden                          |
| `deploy`             | A new build reaches the service worker and Seti restarts mid-call      |
| `announce`           | Invented held Slack, mail and GitHub calls; what the EA says of each   |
| `wake`               | Wake word on, Seti joins asleep; "Hey Seti" and a command, ten times   |

`announce` hands the EA invented held calls through the rig (`POST /pilot/requests` on the
speech services), beside whatever Seti holds, so nothing is sent; its checks read what the EA said
and fail on a channel's mark or a send's format said aloud. `wake` turns the wake word on through
the user's API and lets Seti join as the page opens; it counts the phrases that got an answer and
records how speech to text wrote the name, and a last line without the phrase must go unanswered.

The quiet parts of the caller's audio carry a room's noise floor, or exact zeros in
`return-quiet-zeros`: a real microphone in a quiet room reads as exact zeros through Chrome's noise
suppression, and a call must not take that for a silenced microphone.

The rig starts Openbox on its display when it is installed (`apt install openbox`). Without a
window manager, minimising does not hide the page, and the `minimised` scenario fails its "page
was hidden" check rather than pass on a visible page.

## Android

The Android scenarios run the real debug build of the app and Chrome on an emulator. They need:

1. KVM for the user: `sudo usermod -aG kvm "$USER"`, then a new login or `sg kvm -c ...`.
2. The emulator and an x86_64 image with Google Play, so that Chrome is there:

   ```sh
   sdkmanager "emulator" "system-images;android-35;google_apis_playstore;x86_64"
   avdmanager create avd -n seti-pilot -k "system-images;android-35;google_apis_playstore;x86_64" -d pixel_7
   sg kvm -c "emulator -avd seti-pilot -no-window -no-snapshot -no-boot-anim -grpc 8554 -gpu swiftshader_indirect"
   ```

3. The app: `cd android && ./gradlew assembleDebug` in the checkout under test, and that
   checkout's UI built. `SETI_PILOT_APK` names another APK.

The rig serves the private Seti over HTTPS at the emulator's own `https://localhost:8443`: a TLS
front on this host with a certificate from the rig's test CA (`~/.cache/seti-pilot/tls`), forwarded
with `adb reverse`. The app is a debug build made with `-Pseti.debugCa=<ca.pem>`, which adds that
CA to the debug build's trust only; `NetworkConfigTest` holds the release configuration to system
certificates. Chrome runs as the debug app so it reads `/data/local/tmp/chrome-command-line`:
`--disable-fre`, `--ignore-certificate-errors-spki-list=<test key>` (Chrome does not use the app's
trust) and `--disable-digital-asset-link-verification-for-url=https://localhost:8443` (Chrome
checks asset links through Google's verifier, which cannot reach the emulator's localhost). Seti
then opens as a Trusted Web Activity with no URL bar. The EA's answer names `10.0.2.2`, the
emulator's alias for this host, so WebRTC runs over the emulator's UDP to the EA. The rig pairs the
app with a pairing link, accepts Chrome's prompts, signs Chrome in with the local token over its
DevTools socket, and reads system state from `dumpsys` and `appops`.

With `--public-host <name> --public-port <port>`, the rig serves the private Seti at the operator's
own public HTTPS name instead: a tunnel of theirs (Cloudflare Tunnel or similar) must map that name
to `http://localhost:<port>`. The name is the operator's value, passed on the command line only.
The rig forwards the loopback port to the private Seti for the run only, and starts that Seti with
the name as its public host and no Cloudflare Access, so the tunnel admits nothing but Seti's own
sign-in, the app's pairing and the asset links. The private Seti holds no real data, keys or agents.

```sh
pnpm pilot:call --target android --app ../checkout --public-host pilot.example.com --public-port 3207
```

On this route nothing is skipped: Chrome verifies the asset links through Google's verifier, the
trusted web activity opens without a URL bar, and the site's notification permission is the app's.
The rig names the debug build's signing key in the asset links before it installs the app, since
installing starts Android's own link check and Google keeps the answer it fetched for up to an
hour. The app pairs as a phone does, from a pairing link to the app's Pair button. Chrome signs in
as a fresh install's owner does: the rig makes a setup code with the server's `pnpm setup-code`
script on the run's own database, enters it on the sign-in page and adds a passkey. Chrome on
Android has no DevTools WebAuthn domain, so a small software authenticator that the rig adds to the
page answers the passkey request; Seti's setup, passkey check and session are the real ones, and
Android's own passkey sheet is the one part not exercised. The code is never printed and ends with
the run's database.

With `--unverified`, the rig leaves the debug build's key out of the asset links, as on a Seti that
Google's verifier cannot reach (a server on a VPN or private network): Chrome shows its toolbar and
keeps the site's notification permission to itself, and `call-start` drops its URL bar and
delegation checks and judges the app's hold and the call card. Clear Chrome's data on the emulator
first (`adb shell pm clear com.android.chrome`), since Chrome keeps a permission it was handed in an
earlier verified run.

`--app` runs that checkout's Seti, EA and UI with its debug build. A phone gets the UI of the server
it opens, so to judge an app build against the live UI, run `--app` on a checkout of what the server
runs and point `SETI_PILOT_APK` at the build under test.

Not yet faithful on an emulator:

- On the test-CA route, with asset links skipped by the flag, Chrome does not delegate the site's
  notification permission to the app, so the app never holds the call. The public-host route
  verifies and delegates as a phone does.
- The emulator's microphone carries exact zeros: the Linux emulator here has no working host audio
  backend (its PulseAudio driver never connects, `-audio wav` is not honoured, and gRPC
  `injectAudio` delivers zeros). Checks of what the EA heard fail for that reason; `dumpsys audio`
  (whether Chrome's recording is `silenced`) and the EA's per-second audio counters still show
  whether capture and transport go on. Injecting audio inside Chrome would bypass Android's audio
  policy, which is what the background scenarios test, so the rig does not do it.

| Scenario               | What it checks                                                          |
| ---------------------- | ----------------------------------------------------------------------- |
| `call-start`           | No URL bar, delegated notifications, no background line, mic service    |
| `home-60s`             | Home for 60 s: service, notice, capture not silenced, audio; live after |
| `screen-off-60s`       | The same with the screen off                                            |
| `screen-off-5min`      | The same for 5 minutes                                                  |
| `hangup-notification`  | Hang up on the notification ends the call, the service and the notice   |
| `notifications-denied` | With notifications denied, the page says so and shows no notice         |
| `swiped-away`          | Swiping from recents ends the call; reopening from the icon is noted    |

Each verdict line ends with what Settings, EA says about the call: its Background mic and Mic chain
lines. Since the emulator's microphone carries zeros, "heard" is not judged on Android; the checks
read whether capture stays unsilenced and the EA's audio counters keep rising.

What the emulator does not show: vendor battery managers and app standby rules of real phones
(Samsung, Xiaomi and others kill or freeze background apps beyond stock Android), the phone's
radio and Wi-Fi to mobile handovers, Bluetooth headsets, and the Play build's signing and Digital
Asset Links over HTTPS. Chrome on the Google Play image is the version the image shipped with,
which is older than a phone's.
