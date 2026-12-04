# syntax=docker/dockerfile:1.7
FROM python:3.12-slim

# Seed-VC is not a package: it is cloned at a pinned commit and put on the import path.
ARG SEED_VC_REPO=https://github.com/Plachtaa/seed-vc.git
ARG SEED_VC_COMMIT=51383efd921027683c89e5348211d93ff12ac2a8
# cu128 wheels: the build that runs on RTX 50xx (Blackwell) cards.
ARG TORCH_VERSION=2.11.0
ARG TORCH_INDEX=https://download.pytorch.org/whl/cu128

ENV PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    HF_HOME=/models \
    SEED_VC_HOME=/opt/seed-vc

RUN apt-get update \
 && apt-get install -y --no-install-recommends git curl libsndfile1 \
 && rm -rf /var/lib/apt/lists/*

RUN git clone --quiet "$SEED_VC_REPO" /opt/seed-vc \
 && git -C /opt/seed-vc checkout --quiet --detach "$SEED_VC_COMMIT" \
 && rm -rf /opt/seed-vc/.git /opt/seed-vc/examples /opt/seed-vc/assets

RUN --mount=type=cache,target=/root/.cache/pip \
    pip install "torch==${TORCH_VERSION}" "torchaudio==${TORCH_VERSION}" --index-url "$TORCH_INDEX"

WORKDIR /app
COPY pyproject.toml README.md LICENSE ./
COPY src ./src
RUN --mount=type=cache,target=/root/.cache/pip pip install ".[engine]"

EXPOSE 8096
CMD ["seed-vc-server"]
