# testee-throttled — the rust testee compile image with bounded parallelism.
#
# Why this image exists (measured, never speculative): the composite
# rs-testee release link is the heaviest single compile of the lane —
# umya-spreadsheet + the full tokio stack + the sdk tree in one binary.
# On 2026-12-29 an unthrottled invocation saturated the Docker Desktop VM
# (com.docker.backend CPU zero, API mute 30+ minutes, WSL VM swollen 6-7GB
# then frozen): the whole dev fleet died mid-measurement and needed a
# Docker Desktop restart. Full incident ledger in the rs lane plan,
# arch-polyglot-rust-microservices.md (2026-12-29/30 entries).
#
# The throttle: CARGO_BUILD_JOBS=4 caps codegen/link parallelism — the peak
# memory of the link phase is what kills the VM, and it scales with the
# number of concurrent codegen units, not with the source size. The cost is
# wall-clock compile time; the incremental cache volume
# (primebrick-rs-testee-target) absorbs it across runs.
#
# Selection: harness/run.ts honors PRIMEBRICK_RS_DOCKER_IMAGE (run.ts:120)
# — pass `PRIMEBRICK_RS_DOCKER_IMAGE=primebrick-rs-testee-throttled:dev`
# into the conformance-box environment. Zero deviation from the shared
# machinery: the env hook is part of the sanctioned contract.
#
# Build:  MSYS_NO_PATHCONV=1 docker build -t primebrick-rs-testee-throttled:dev -f harness/testee-throttled.Dockerfile harness
#
# The base image is the governed dev image of the rust lane
# (primebrick-v3-core-rs:dev) — same toolchain, same digest pins; this
# layer adds the memory bound and nothing else.

FROM primebrick-v3-core-rs:dev

ENV CARGO_BUILD_JOBS=4
