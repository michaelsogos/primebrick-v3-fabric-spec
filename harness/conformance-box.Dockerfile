# conformance-box — the lane measurement machine (DECISIONS.md 2026-12-21:
# development executes inside docker, the host is never consumed). The
# conformance orchestrator `bun harness/run.ts` runs inside this image:
# bun transpiles the harness and the reference TS sources through the
# workspace bind mount, and the docker CLI spawns testee sibling containers
# through the host daemon socket (docker-outside-docker). Both behavior
# pins are exact digests — same artifact, same measured truth.
#
# Build:  MSYS_NO_PATHCONV=1 docker build -t primebrick-rs-conformance:dev -f harness/conformance-box.Dockerfile harness
# Run:    MSYS_NO_PATHCONV=1 docker run --rm -i \
#           -v /var/run/docker.sock:/var/run/docker.sock \
#           -v /mnt/host/d/git/primebrick:/mnt/host/d/git/primebrick \
#           -w /mnt/host/d/git/primebrick/primebrick-v3-fabric-spec-rs \
#           primebrick-rs-conformance:dev \
#           bun harness/run.ts golden/<surface>/vectors.json harness/testees/rs/<surface>.rs harness/out/<surface>.rs.json
#
# The tree mount MUST land at the same path the Docker Desktop VM uses for
# the host drives (/mnt/host/...): the harness derives testee mount sources
# from its own filesystem view, and those VM-form paths are valid bind
# sources for the host daemon — measured T1/T2/T3 in the rs lane plan
# (2026-12-24 turno 3).

FROM oven/bun:1.5.0-alpine@sha256:7e147893b5d516a55e86dddb9e2613c9ff255533f43d88ae870f5fc86e897645

# docker CLI — the client binary only, copied from the pinned official
# image. The daemon is never in here: the socket mount reaches the host's.
COPY --from=docker:28-cli@sha256:625d9431a9f54c5a2bc90f24f0e1c3d55b1349fd857dd85035f98c2c9acbdd4d /usr/local/bin/docker /usr/local/bin/docker

# git — the governed lane tooling (gitflow audit/finish) executes in here
# too: host execution is dead by doctrine, and an audit without git is a
# vacuous one (cs-lane propagation trap 3: absence-of-error is never green).
# safe.directory `*` is structural: the bind-mounted repos are owned by the
# host user, never by the container's — ownership mismatch is the mount
# contract, not a defect.
RUN apk add --no-cache git && git config --global --add safe.directory '*'
