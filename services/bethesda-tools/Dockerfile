FROM node:24-slim

# wine32 runs FaceFX and xWMAEncode; wine64 runs RAD's radvideo64.exe (64-bit only)
# and, in a WoW64 prefix, the Starfield Creation Kit's LipGenerator (32-bit) and
# ffxc (64-bit) when the user has installed them into the tools mount.
# xvfb gives that windowed tool a display: without one Wine cannot create its
# window and the tool exits 0 having done nothing.
RUN dpkg --add-architecture i386 \
  && apt-get update \
  && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    wine \
    wine32 \
    wine64 \
    xvfb \
    xauth \
    ffmpeg \
    curl \
    ca-certificates \
    unzip \
    p7zip-full \
  && rm -rf /var/lib/apt/lists/*

# Always the latest GitHub release of thesydoruk/FaceFXWrapper.
# Release zips are built on Windows with `\` separators: unzip still extracts
# them but exits 1 ("warning"), so 1 is accepted and the find below checks.
RUN mkdir -p /opt/bethesda \
  && node --input-type=module -e '\
    const res = await fetch("https://api.github.com/repos/thesydoruk/FaceFXWrapper/releases/latest");\
    if (!res.ok) throw new Error(`GitHub latest: ${res.status}`);\
    const release = await res.json();\
    const asset = release.assets.find((row) => {\
      const name = String(row.name || "").toLowerCase();\
      return name.includes("facefxwrapper") && name.endsWith(".zip");\
    });\
    if (!asset) {\
      const names = (release.assets || []).map((row) => row.name).join(", ") || "(none)";\
      throw new Error(`no FaceFXWrapper zip on ${release.tag_name}: ${names}`);\
    }\
    const zip = await fetch(asset.browser_download_url);\
    if (!zip.ok) throw new Error(`download ${zip.status}`);\
    const { writeFileSync } = await import("node:fs");\
    writeFileSync("/tmp/FaceFXWrapper.zip", Buffer.from(await zip.arrayBuffer()));\
    process.stdout.write(`FaceFXWrapper ${release.tag_name}\\n`);\
  ' \
  && { unzip -o /tmp/FaceFXWrapper.zip -d /tmp/facefx || [ $? -eq 1 ]; } \
  && exe="$(find /tmp/facefx -name FaceFXWrapper.exe -print -quit)" \
  && test -n "$exe" \
  && mv "$exe" /opt/bethesda/FaceFXWrapper.exe \
  && rm -rf /tmp/FaceFXWrapper.zip /tmp/facefx

# xWMAEncode.exe from the Microsoft DirectX SDK (June 2010). Microsoft's download
# URL went 404 in 2026; the Internet Archive keeps the same installer (599 MB), which
# 7-Zip opens as a cabinet, so only the one file is pulled out. The installer's
# checksum pins what the build accepts.
ARG DXSDK_URL=https://archive.org/download/dxsdk_jun10/DXSDK_Jun10.exe
ARG DXSDK_SHA256=9f818a977c32b254af5d649a4cec269ed8762f8a49ae67a9f01101a7237ae61a
RUN curl -fsSL --retry 3 -o /tmp/DXSDK_Jun10.exe "$DXSDK_URL" \
  && echo "$DXSDK_SHA256  /tmp/DXSDK_Jun10.exe" | sha256sum -c - \
  && 7z e -y -o/opt/bethesda /tmp/DXSDK_Jun10.exe DXSDK/Utilities/bin/x86/xWMAEncode.exe >/dev/null \
  && test -s /opt/bethesda/xWMAEncode.exe \
  && rm -f /tmp/DXSDK_Jun10.exe

# RAD Video Tools: the one program that writes Bink 2. The link on RAD's download
# page serves an NSIS installer holding radvideo64.exe; 7-Zip opens it, so the
# installer never runs and only the one executable is kept. RAD serves the current
# version only and has renamed the file before (a password-protected RADTools.7z
# until 2026-11): when this step answers 403, read the link on
# https://www.radgametools.com/bnkdown.htm again. The tools are free for
# non-commercial use and nothing of them is redistributed with this repo.
ARG RAD_TOOLS_URL=https://www.radgametools.com/down/Bink/RADTools.exe
RUN curl -fsSL --retry 3 -o /tmp/RADTools.exe "$RAD_TOOLS_URL" \
  && 7z e -y -o/opt/bethesda /tmp/RADTools.exe radvideo64.exe >/dev/null \
  && test -s /opt/bethesda/radvideo64.exe \
  && rm -f /tmp/RADTools.exe

WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --ignore-scripts
# Every module at the top level: a list by name once left a new route's file out of the
# image, and the server died on its import at start. Tests live in __tests__ and stay out.
COPY *.ts ./

ENV NODE_ENV=production
ENV PORT=3210
ENV BETHESDA_TOOLS_DIR=/data/tools
ENV WINEPREFIX=/data/wine
ENV WINEARCH=win32
ENV WINEDEBUG=-all
ENV WINEDLLOVERRIDES=mscoree,mshtml=

EXPOSE 3210
CMD ["npx", "tsx", "server.ts"]
