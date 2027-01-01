# MedScript

[Open the public demo](https://medscript-visit.amitpaul-ac.chatgpt.site) · Choose **Try a bilingual sample visit** to see a scripted conversation, edit the SOAP draft and print it without installing Rust.

A self-hosted telemedicine prototype for one clinician and one patient. Share a single-visit link, check in by voice or video, and leave with a printable plan. English and Bengali captions run in the speaker's browser with TinyASR.

![MedEcho clinician device check](docs/room.png)

**Use fictional visits only.** Anyone can create a clinician room. Roles and names are self-declared. This build has no verified identities, patient record system or emergency service. It has not been validated for clinical use.

## Optional Bangla captions for non-commercial tests

On the [public demo](https://medscript-visit.amitpaul-ac.chatgpt.site) open **Test Bangla speech recognition** and click **Transcribe sample**. It runs Evan's decoder on an eight-second public clip with no mic or account. The bilingual sample visit is a separate scripted walkthrough.

For a call, both participants opt into captions and enable their microphones. Each person can check **বাংলা · Use TinyASR and retry missed speech with Evan v2.1** before joining. On one computer, also select the two-tab option on both sides and switch with **Speak in this tab**. Wait for **Listening** before speaking. Pause for about a second between sentences. To switch engines, stop captions, change the selector and start captions again.

| Mode | Behavior |
| --- | --- |
| Mixed · বাংলা / English | Existing language detection with TinyASR, unchanged |
| বাংলা · TinyASR | Original Bangla model |
| বাংলা · TinyASR + Evan retry | Keeps original captions. Retries a voiced segment locally only if TinyASR returns no final text. About 110 MB on first use |
| বাংলা · Evan v2.1 | Dedicated Bangla model, about 71 MB including runtime. Text appears after pauses or a cut at about 13 seconds |

For self-hosting, first install the regular models as described below. From the repository root, install the optional pack with either `cargo run --manifest-path rust/Cargo.toml --locked --release -- bangla` or `node models.js bangla`. Both verify the seven assets against SHA-256 hashes. Rebuild the Rust binary after updating the client. The optional pack is excluded from default downloads. Keep the model files under the server's model directory.

The optional worker buffers short microphone segments in memory. It discards each after inference. A busy CPU can delay text. Retry cannot detect an incorrect transcript, repair a partially recognized sentence or guarantee accurate English words and medical terms. Correct any errors before sharing. Use fictional data only.

### Bangla comparison

On five [public sample clips](https://evan-cse.github.io/bangla-speech-to-text/) from Google FLEURS (CC BY 4.0), fixed Bangla TinyASR made 19 word edits (16.1%) and Evan v2.1 made 28 (23.7%) across 118 reference words. Each clip was fed as 16 kHz mono PCM in 2048-sample blocks with a final flush. Scores use NFC, punctuation replaced with spaces, format characters removed, whitespace tokenization and summed word edit distance. This small general-speech check does not measure medical accuracy or show a gain from retry mode. The separate retry tests simulate a missed turn and verify ordering and duplicate prevention.

### Credits and use restrictions

The optional [Bangla worker](public/bangla.js) adapts preprocessing and CTC decoding from [Md Hasibur Rahman (Evan)](https://github.com/Evan-CSE/bangla-speech-to-text/blob/main/docs/stt-worker.js). The [v2.1 model](https://huggingface.co/Noobbbbb/whisper-small-bn-ctc-lite), filters and adapted worker are **non-commercial only**, [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/). Changes include local loading, speech segmentation, serialized decoding and integration with MedScript captions. [ONNX Runtime Web](https://github.com/microsoft/onnxruntime/blob/main/LICENSE) is MIT licensed. Retain attribution and applicable notices. Obtain separate permissions before commercial use of the restricted components.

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

Open [the clinician room](http://127.0.0.1:3000). No API key or account is needed. The model installer downloads about 73 MiB and checks each file against its pinned SHA-256 digest. If downloads fail, skip that command and use the call and summary features. An unexpected digest requires review of the upstream version before changing the pins.

### Try a visit in two tabs

1. Use a recent desktop Chrome browser. Enter a fictional clinician name, turn on the mic and opt into automatic transcription. For a shared Mac, also check **Two tabs on one computer**. Create the room and open the invite in another tab.
2. In the patient tab, turn on the mic, select the same options and request admission. No intake text is required. Verify the guest independently, then admit the patient.
3. Wait for **Listening**. In shared test mode, the clinician speaks first. Click **Speak in this tab** in the patient tab to give the mic to the patient. Click the same button in the clinician tab to switch back. Remote playback is muted for this test. On separate devices leave test mode off and use headphones.
4. Try “How long have you had a cough?” as clinician, “আমার তিন দিন ধরে কাশি হচ্ছে।” as patient, then “Please bring the report. Follow up on Tuesday.” as clinician. Pause after each sentence. Check the live transcript and the draft after each turn.
5. Both people see the conversation. The clinician can correct any section, restore it from the speech log, or add details. Only the clinician sees the draft. Select **Attach the full captured conversation** if desired. Pause speech, review the text, approve and send. The patient can print or save the PDF. Save before clearing the room.
6. Withdrawal stops transcription, clears the in-memory conversation and resets draft sections including edits. It cannot revoke previously delivered summaries or PDFs. Leaving ends the visit for both participants.

## What the product does with speech

Mixed mode uses TinyLID to recheck Bengali or English about every two seconds during speech. The selected TinyASR decoder receives that window. A language change can split a word. It does not translate or guarantee recognition of every language switch within a sentence. If it guesses incorrectly, stop captions, choose a fixed language and restart. Each device must have its mic on. Check the level meter. If the model is unavailable, run the installer again and restart the server. Rust embeds the browser files, so rebuild after updates.

A local nearest-neighbor classifier fitted to a small set of bilingual phrases works with speaker and keyword rules. It selects source sentences for Subjective, Objective, Assessment and Plan (SOAP). It does not generate new diagnoses or translate speech. It preserves source wording, including uncertainty and negation, subject to recognition errors. Some questions, filler words and repeated phrases are excluded from the note. A short reply may include the preceding question. The optional transcript is the captured text, not an audio recording. Sections may be incomplete or misclassified. Verify every detail before sharing. Do not use this build for actual patient care.

Use **Add to conversation** for missed phrases or corrections. The original speech remains in the log. Correct the editable note before sharing. In synthetic audio checks, Bangla speech was missed and “fever” was misrecognized as “femur.” These tests establish no clinical accuracy. Review names, measurements, medications, dosage, attribution and negation against what was actually said.

## Hosted demo

The public demo uses a separate HTTP worker with short-lived signaling mailboxes. Browser-encrypted setup messages and room access tokens expire after 90 minutes. Closing a room attempts immediate deletion. Expired rooms are purged on the next room creation. It uses Google STUN without TURN. Network restrictions can prevent connections. The repository servers below use WebSockets and keep signaling state in memory. Test with fictional data only.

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
