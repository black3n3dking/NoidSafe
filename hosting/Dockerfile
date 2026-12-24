# The NoidSafe web app and its prover. Build from the NoidSafe folder: docker build -f hosting/Dockerfile -t noidsafe .
FROM rust:1.96-slim-bookworm AS core
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY core .
RUN cargo build --release --locked --bin noidsafe-prover

FROM node:22-bookworm-slim
WORKDIR /app
COPY app/package.json app/*.js ./
COPY app/public public
COPY --from=core /src/target/release/noidsafe-prover .
# The sealed lists live here, outside the image. Mount a volume, or they are lost with the container.
RUN mkdir /data && chown node:node /data
ENV HOST=0.0.0.0 PORT=4747 NOIDSAFE_DATA=/data
USER node
EXPOSE 4747
HEALTHCHECK --interval=30s --timeout=10s CMD node -e "fetch('http://127.0.0.1:4747/health',{headers:{host:'localhost'}}).then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "server.js"]
