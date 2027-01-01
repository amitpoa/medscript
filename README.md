# MedEcho

A self-hosted telemedicine prototype for one clinician and one patient. Share a single-visit link, check in by voice or video, and leave with a printable plan. English and Bengali captions run in the speaker's browser with TinyASR.

![MedEcho clinician device check](docs/room.png)

**Use fictional visits only.** Anyone can create a clinician room. Roles and names are self-declared. This build has no verified identities, patient record system or emergency service. It has not been validated for clinical use.

## Run locally with Rust

The [Rust server](rust/README.md) uses Axum and Tokio. It serves the same browser app without requiring Node.js. Install Rust 1.90 or later and curl, then run from the repository root

```sh
cd rust
cargo run --locked --release -- models
cargo run --locked --release
```

Open [the clinician room](http://127.0.0.1:3000). Skip the models command if you do not need captions. See the [two-tab walkthrough](#try-a-visit-in-two-tabs) below. Choose one server at a time on port 3000.

## Run locally with Node.js

Use Node.js 22 or newer with npm, and a recent Chromium browser. From this directory run

```sh
npm ci
npm run models
npm start
```

Open [the clinician room](http://127.0.0.1:3000). No API key or account is needed. The model installer downloads about 69 MiB and checks each file against its pinned SHA-256 digest. If downloads fail, skip that command and use the call and summary features. An unexpected digest requires review of the upstream version before changing the pins.

### Try a visit in two tabs

1. Enter a fictional clinician name. Test the mic and camera. Both are off by default. Opt into transcription if desired.
2. Select **Create room**, copy the invitation and open it in a second tab on the same machine. Use headphones and turn on only one mic at a time for this test.
3. As the patient, enter a display name and a short concern. Opt in for captions and request admission. The waiting room sends the name first. Once admitted, enabled devices and the intake are shared.
4. In the first tab, check the person independently before admitting them. Each participant can turn the camera off to reduce bandwidth or turn the mic off to mute.
5. If both opted in, each speaker selects English or বাংলা and presses **Start captions** with their own mic on. Check which language is selected before speaking. Stop and restart to change it. Each side sees both speakers' shared text. Either participant can withdraw consent to stop captions and clear the displayed transcript on both connected clients.
6. Edit the patient-reported concern, enter next steps and any follow-up, then review the exact text before approving. Wait for delivery confirmation. The patient can choose **Print / Save PDF**. Save before reloading or clearing the page.
7. Leave to end the visit for both people. A dropped signaling connection also ends the room. Start a fresh room to reconnect.

### What the product does with speech

It displays temporary and committed captions. The clinician writes the plan. The app does not infer diagnoses, extract prescriptions or turn captions into orders. Check all important words, numbers and negatives verbally. Mixed-language speech, noise and interruptions may cause errors. Stopping a microphone may drop unfinished words. Test Bengali with native speakers before relying on it.

## Run on two devices

Localhost links only work on the same computer. For remote tests run one server instance behind an HTTPS reverse proxy with WebSocket upgrades on /signal and timeouts above 90 minutes. Set ORIGIN to the exact external origin without a trailing slash. Serve the model .gz files as raw bytes without Content-Encoding. Static hosting alone cannot run signaling.

```sh
export ORIGIN=https://visits.example.org
export ICE_SERVERS='[{"urls":"turn:relay.example.org:3478?transport=udp","username":"TEMP_USER","credential":"TEMP_PASSWORD"}]'
npm start
```

Replace the example values with your own test infrastructure. ICE_SERVERS defaults to an empty list for local use. Configure TURN for clients behind restrictive networks. The server sends these settings to browsers, so use temporary, limited credentials and never include long-lived secrets. Keep remote tests behind access controls. Set HOST and PORT as needed. Defaults are 127.0.0.1 and 3000.

Optional Docker build for local testing

```sh
docker build -t medecho .
docker run --rm -p 127.0.0.1:3000:3000 medecho
```

## Data flow and limitations

- The Rust or Node.js server serves the client, manages one guest per room and relays WebRTC setup. Room membership lives in memory for up to 90 minutes from room creation. The server sees connection metadata, guest name, invitation ID and negotiation messages. Treat the invitation like a secret.
- Audio, video, intake, captions and approved summaries travel over WebRTC media or data channels. A TURN relay can carry traffic. Local TinyASR workers load their files from this app. It has no recording upload, database, analytics or model API. A recipient can independently save material. Browser history, downloads, print headers and external server logs need separate handling.
- Before real care, address authentication, role verification, access controls, consent records, audit and retention policies, abuse protection, privacy and security review, accessibility, clinical validation and recovery from interruptions. Do not submit real patient data in issues.
- If a room stays at Connecting, check WebSocket proxy settings and ICE relay connectivity. If a device is unavailable, check permissions and HTTPS. If the other person is silent, check the remote mic badge and the play button.

## Development

Run `cargo test --locked --manifest-path rust/Cargo.toml` for Rust checks. Run `npm test` for the WebSocket room lifecycle test. Run the two-tab walkthrough for media and caption checks. Repeat with one participant opting out and confirm that neither can start captions. Verify that an unapproved draft never reaches the patient.

| File | Responsibility |
| --- | --- |
| server.js | Static assets, room admission and signaling |
| public/app.js | WebRTC, call controls, consent and summary approval |
| public/pcm.js | 16 kHz microphone audio frames |
| public/speech.js | TinyASR streaming worker |
| models.js | Verified speech asset installer |

[Upstream TinyASR](https://github.com/dkaraush/tinyasr) and its models are licensed separately under Apache-2.0. [Silero VAD](https://github.com/snakers4/silero-vad) is MIT licensed. Assets are downloaded separately from the [upstream demo](https://dkaraush.github.io/tinyasr/web/) and excluded from Git. Preserve upstream licenses and notices when redistributing these assets or a built image.
