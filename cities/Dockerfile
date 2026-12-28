FROM debian:trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends osmium-tool python3-pyosmium python3-pytest && rm -rf /var/lib/apt/lists/*
WORKDIR /app
