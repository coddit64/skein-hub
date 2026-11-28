# Release Checklist

These are the steps for cutting a release from this repository.

1. Bump the version in the root and package `package.json` files.
2. `npm install && npm test && npm run typecheck`
3. `npm run build` — produces `dist/skein`, `dist/skein-hub`, `dist/install.sh`,
   `dist/manifest.json` (computed on request), and `dist/package.json`.
   Run `npm run build:hub-bundle` to produce the architecture-specific prebuilt hub tarball.
   The host binaries are platform-neutral JavaScript bundles; macOS hosts need no separate bundle.
   `npm run build:hub-bundle` and the `skein-hub-<version>-linux-<arch>.tar.gz` artifact remain
   Linux-only. The macOS host installer downloads the official darwin Node 22 tarball at install
   time.
4. Smoke the installed binary: `dist/skein --version`, `dist/skein-hub --version`.
5. Run the installed-binary E2E (`packages/cli/test/e2e-install.test.ts`).
6. If you are the vendor, replace the license placeholder public key in
   `packages/hub/src/services/license.ts` with your key and verify `skein-hub license status`.
   The stock repository ships a placeholder; license verification is advisory and never blocks
   core features.
7. Tag the commit and attach a signed checksum list (`sha256sum dist/skein dist/skein-hub`).
8. Serve the files from a hub's `SKEIN_RELEASE_DIR`, or attach them to the tagged release.
