/** THE ONE CODEX THIS RELEASE OF BRAIN RUNS.
 *
 *  Fetched from npm the first time an owner connects, never shipped in the
 *  image: it is three hundred megabytes that most installations have no use
 *  for. The digest is npm's own `dist.integrity`, written down here so that
 *  what runs is what was reviewed. To move it, change the version and both
 *  digests together (`npm view @openai/codex@<version>-linux-x64
 *  dist.integrity`) and try a connection and a run by hand: the flags in
 *  `codex.mjs` are read by this version and no other. */
export const CODEX_VERSION = "0.163.0";

const PACKAGES = {
  "linux-x64": {
    triple: "x86_64-unknown-linux-musl",
    integrity:
      "sha512-uwRaOsrYogLQhcxAM/GoeWrw0QIWEMRo7c9gM8sKAviVkZQHlu9kRLJ5PkufbV+ABGjyZgIwiFdJ0LCJ0N6e8w==",
  },
  "linux-arm64": {
    triple: "aarch64-unknown-linux-musl",
    integrity:
      "sha512-IH2/R+4OarjGvsAf1ll3fdyLwrPgYLl3uzp6u9CyD9sj2Lw+ViDSe3QBZVHdcHJs0eIiZFg6Wprcuy4CRZaUGw==",
  },
};

/** The package for this machine, or null where Codex has none we have read. */
export function packageFor(platform = process.platform, arch = process.arch) {
  const name = `${platform}-${arch}`;
  const found = Object.hasOwn(PACKAGES, name) ? PACKAGES[name] : null;
  return found && {
    ...found,
    url: `https://registry.npmjs.org/@openai/codex/-/codex-${CODEX_VERSION}-${name}.tgz`,
  };
}
