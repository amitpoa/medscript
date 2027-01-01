# MedScript Rust server

Run the MedEcho consultation client with Rust, Axum and Tokio. The server embeds the web interface in its binary, handles room admission and WebRTC signaling, and serves the local TinyASR assets. The browser still handles WebRTC media and on-device recognition. Use fictional visits only.

## Quick start

From the repository root, with Rust 1.90 or later and curl installed, run

```sh
cd rust
cargo run --locked --release -- models
cargo run --locked --release
```

Open [the room](http://127.0.0.1:3000) and copy the patient link to a second tab. Choose **Two tabs on one computer** and consent to transcription in both tabs for a shared microphone test. See the [walkthrough](../README.md#try-a-visit-in-two-tabs). No Node.js or API key is required. Skip the models command for a call without captions. The installer verifies five pinned files and only downloads missing or mismatched assets. On a digest mismatch it refuses the download.

## Deployment

The release binary is in rust/target/release. Set MODEL_DIR to an absolute directory if you move the binary. Otherwise start it from the repository root or rust directory so it can locate public/models. Rebuild when the browser files change.

For Docker, run from the repository root

```sh
docker build -f rust/Dockerfile -t medscript-rust .
docker run --rm -p 127.0.0.1:3000:3000 medscript-rust
```

Both servers use port 3000 by default. Run one at a time or change PORT. For remote testing see the [network settings and limitations](../README.md#run-on-two-devices). HOST, PORT, ORIGIN and ICE_SERVERS have the same meaning in both servers. Use a single process per deployment because rooms live in memory.

## Checks

Run `cargo test --locked` inside rust. Tests cover admission, pre-admission isolation, rejection, stale participants, cleanup and the static asset allowlist. Use the [two-tab walkthrough](../README.md#try-a-visit-in-two-tabs) to check device behavior. Do not use real medical information.
