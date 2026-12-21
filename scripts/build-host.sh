#!/usr/bin/env bash
# Build both distributable engines on this machine, without Docker.
#
# This runs the same docker/entrypoint.sh that the Docker build runs, with its
# paths moved into a work directory. It exists for build servers that cannot
# run Docker, such as distribution build servers that rebuild the WebAssembly
# from source.
#
# Requirements: Debian's emscripten package at the version docker/Dockerfile
# pins (EMSCRIPTEN_DEB_VERSION), plus the build tools the Dockerfile installs:
# autoconf, automake, libtool, make, pkg-config, python3, nodejs, git, xa65.
#
# Environment:
#   LIBSIDPLAYFP_WASM_DIST_DIR        output directory (default: dist/)
#   LIBSIDPLAYFP_WASM_WORK_DIR        scratch directory (default: .cache/host-build)
#   LIBSIDPLAYFP_WASM_LIBSIDPLAYFP_REPO, LIBSIDPLAYFP_WASM_LIBRESIDFP_REPO
#                                     existing git checkouts of the upstream
#                                     repositories; when they already contain the
#                                     commits pinned in upstream.json, nothing is
#                                     fetched from the network. When unset, the
#                                     submodules third_party/libsidplayfp and
#                                     third_party/libresidfp are used if they are
#                                     checked out (git clone --recurse-submodules).
set -euo pipefail

SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
PACKAGE_ROOT=$(cd "${SCRIPT_DIR}/.." && pwd)

PINNED=$(sed -n 's/^ARG EMSCRIPTEN_DEB_VERSION=\(.*\)$/\1/p' "${PACKAGE_ROOT}/docker/Dockerfile")
INSTALLED=$(dpkg-query -W -f='${Version}' emscripten 2>/dev/null || true)
if [[ "${INSTALLED}" != "${PINNED}" ]]; then
    echo "Debian emscripten ${PINNED} is required (docker/Dockerfile), found '${INSTALLED:-none}'." >&2
    echo "Another version would not reproduce the published artifacts." >&2
    exit 1
fi

WORK_DIR="${LIBSIDPLAYFP_WASM_WORK_DIR:-${PACKAGE_ROOT}/.cache/host-build}"
mkdir -p "${WORK_DIR}"
# configure runs its emcc test programs with node. Inside this package they would
# inherit "type": "module" from package.json and fail to load as CommonJS, which
# configure reports as "cannot run C compiled programs".
printf '{ "type": "commonjs" }\n' > "${WORK_DIR}/package.json"

for submodule in libsidplayfp libresidfp; do
    variable="LIBSIDPLAYFP_WASM_${submodule^^}_REPO"
    if [[ -z "${!variable:-}" && -e "${PACKAGE_ROOT}/third_party/${submodule}/.git" ]]; then
        export "${variable}=${PACKAGE_ROOT}/third_party/${submodule}"
    fi
done

LIBSIDPLAYFP_WASM_ENGINE=both \
LIBSIDPLAYFP_WASM_PACKAGE_DIR="${PACKAGE_ROOT}" \
LIBSIDPLAYFP_WASM_SMOKE_SID="${PACKAGE_ROOT}/test/fixtures/test-tone-c4.sid" \
LIBSIDPLAYFP_WASM_WORK_DIR="${WORK_DIR}" \
LIBSIDPLAYFP_WASM_OUTPUT_DIR="${LIBSIDPLAYFP_WASM_DIST_DIR:-${PACKAGE_ROOT}/dist}" \
LIBSIDPLAYFP_WASM_CACHE_DIR="${WORK_DIR}/upstream" \
LIBSIDPLAYFP_WASM_SYSROOT_DIR="${WORK_DIR}/sysroot" \
bash "${PACKAGE_ROOT}/docker/entrypoint.sh"
