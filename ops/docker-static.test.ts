import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const dockerfile = readFileSync(path.join(root, "ops", "docker", "Dockerfile"), "utf8");
const entrypoint = readFileSync(path.join(root, "ops", "docker", "brain-entrypoint.sh"), "utf8");
const compose = readFileSync(path.join(root, "ops", "docker", "docker-compose.smoke.yml"), "utf8");
const runtimeScript = readFileSync(path.join(root, "ops", "install-node-runtime.sh"), "utf8");
const ci = readFileSync(path.join(root, ".github", "workflows", "ci.yml"), "utf8");
const release = readFileSync(path.join(root, ".github", "workflows", "release.yml"), "utf8");

describe("container image", () => {
  it("pins the same Node as the runtime installer and both workflows", () => {
    const pinned = /^version="(\d+\.\d+\.\d+)"$/m.exec(runtimeScript)?.[1];
    expect(pinned).toBe("22.23.1");
    expect(dockerfile).toContain(`FROM node:${pinned}-bookworm-slim\n`);
    expect(dockerfile).toContain(`test "$(node --version)" = "v${pinned}"`);
    expect(ci).toContain(`node-version: ${pinned}\n`);
    expect(release).toContain(`node-version: ${pinned}\n`);
  });
  it("installs ripgrep and git, refuses native modules, and drops to the node user", () => {
    expect(dockerfile).toContain("apt-get install --yes --no-install-recommends ca-certificates git ripgrep");
    expect(dockerfile).toContain("test -z \"$(find /opt/brain/current -name '*.node' -print -quit)\"");
    expect(dockerfile).toContain("test -f /opt/brain/current/release.json");
    expect(dockerfile).toContain("USER node\n");
    expect(dockerfile).toContain('ENTRYPOINT ["/opt/brain/bin/brain-entrypoint.sh"]\n');
    expect(dockerfile).toContain('CMD ["web"]\n');
    expect(entrypoint).toContain("exec node /opt/brain/current/server.js");
    expect(entrypoint).toContain("exec node /opt/brain/bin/brain-mail-activate.mjs");
  });
  it("runs web, mail, an isolated MIME pool and Codex from one image", () => {
    expect(compose.match(/image: \$\{BRAIN_SMOKE_IMAGE:\?set BRAIN_SMOKE_IMAGE\}/g)).toHaveLength(4);
    expect(compose).toContain('command: ["web"]');
    expect(compose).toContain('command: ["mail"]');
    expect(compose.match(/- mail-socket:\/run\/brain-mail/g)).toHaveLength(2);
    expect(compose.match(/init: true/g)).toHaveLength(4);
    expect(compose).not.toMatch(/restart:/);
    for (const source of [compose, readFileSync(path.join(root, "ops/docker/docker-compose.yml"), "utf8")]) {
      const mime = source.split("  mail-mime:\n")[1]!.split("\n  codex:")[0]!;
      expect(mime).toContain('command: ["mail-mime"]');
      expect(mime).toContain("network_mode: none");
      expect(mime).toContain("read_only: true");
      expect(mime).toContain("cap_drop: [ALL]");
      expect(mime).toContain('security_opt: ["no-new-privileges:true"]');
      expect(mime).toContain("mem_limit: 384m");
      expect(mime).toContain("pids_limit: 32");
      expect(mime.match(/^      - /gm)).toHaveLength(1);
      expect(mime).toContain("- mail-mime-socket:/run/brain-mail-mime");
      expect(source.match(/- mail-mime-socket:\/run\/brain-mail-mime/g)).toHaveLength(2);
    }
  });
  it("gives the container with the ChatGPT sign-in nothing of Brain's", () => {
    expect(entrypoint).toContain("exec node /opt/brain/current/codex-service/main.mjs");
    for (const source of [compose, readFileSync(path.join(root, "ops/docker/docker-compose.yml"), "utf8")]) {
      const codex = source.split("  codex:\n")[1]!.split("\nvolumes:")[0]!;
      for (const line of [
        'command: ["codex"]',
        "read_only: true",
        "cap_drop: [ALL]",
        'security_opt: ["no-new-privileges:true"]',
        "mem_limit: 512m",
        "pids_limit: 128",
      ]) {
        expect(codex).toContain(line);
      }
      expect(codex).not.toMatch(/environment:|env_file:|ports:/);
      expect(codex.match(/^      - .*/gm)).toEqual([
        "      - codex-state:/var/lib/brain-codex",
        "      - codex-socket:/run/brain-codex",
      ]);
      expect(source.match(/- codex-state:/g)).toHaveLength(1);
      expect(source.match(/- codex-socket:/g)).toHaveLength(2);
    }
  });
  it("closes the same things to the systemd service", () => {
    const unit = readFileSync(path.join(root, "ops/brain-codex.service"), "utf8");
    const closed = /^InaccessiblePaths=(.*)$/m.exec(unit)![1]!.split(" ");
    for (const folder of ["/opt/brain/notes", "/etc/brain", "/var/lib/brain", "/var/lib/brain-mail"]) {
      expect(closed).toContain(`-${folder}`);
    }
    for (const line of ["DynamicUser=true", "NoNewPrivileges=true", "ProtectSystem=strict", "CapabilityBoundingSet=", "StateDirectoryMode=0700"]) {
      expect(unit.split("\n")).toContain(line);
    }
    expect(unit).not.toMatch(/EnvironmentFile/);
    const socket = readFileSync(path.join(root, "ops/brain-codex.socket"), "utf8").split("\n");
    expect(socket).toContain("ListenStream=/run/brain-codex/brain-codex.sock");
    expect(socket).toContain("SocketGroup=brain");
    expect(socket).toContain("SocketMode=0660");
  });
});
