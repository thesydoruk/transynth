# syntax=docker/dockerfile:1.7
FROM python:3.12-slim

# cu128 wheels: the build that runs on RTX 50xx (Blackwell) cards.
ARG TORCH_VERSION=2.11.0
ARG TORCH_INDEX=https://download.pytorch.org/whl/cu128

ENV PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    HF_HOME=/models \
    NUMBA_CACHE_DIR=/tmp/numba

# sox: qwen-tts imports the `sox` package, which looks for the binary at import.
RUN apt-get update \
 && apt-get install -y --no-install-recommends curl libsndfile1 sox \
 && rm -rf /var/lib/apt/lists/*

RUN --mount=type=cache,target=/root/.cache/pip \
    pip install "torch==${TORCH_VERSION}" "torchaudio==${TORCH_VERSION}" --index-url "$TORCH_INDEX"

WORKDIR /app
# Dependencies first, against an empty package, so a code change rebuilds in seconds.
COPY pyproject.toml README.md ./
RUN --mount=type=cache,target=/root/.cache/pip \
    mkdir -p src/voice_design_server && touch src/voice_design_server/__init__.py \
 && pip install ".[engine]"
COPY src ./src
# `build/` still holds the empty package from the step above, and setuptools keeps the
# newer file: without removing it the real `__init__.py` never reaches the wheel.
RUN rm -rf build \
 && pip install --no-deps --force-reinstall . \
 && python -c "import voice_design_server.app, voice_design_server; print(voice_design_server.__version__)"

EXPOSE 8097
CMD ["voice-design-server"]
