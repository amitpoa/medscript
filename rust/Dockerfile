FROM rust:1.90-bookworm AS build
WORKDIR /app
COPY public ./public
COPY rust ./rust
RUN cargo build --release --locked --manifest-path rust/Cargo.toml && rust/target/release/medscript models

FROM debian:bookworm-slim
WORKDIR /app
COPY --from=build /app/rust/target/release/medscript /usr/local/bin/
COPY --from=build /app/public/models /app/models
ENV HOST=0.0.0.0 MODEL_DIR=/app/models
USER 65534:65534
EXPOSE 3000
CMD ["medscript"]
