# SmolVM sandbox backend for `run_code` (Phase 2 pilot)

> Status: Phase A complete (install + smoke). Phase B/C/D in progress. Default backend is still bwrap until Phase D flips it.

This doc covers operator-facing details for the SmolVM-backed `run_code` sandbox. For the archived architectural plan, see [`docs/archive/superpowers/plans/2026-04-24-smolvm-run-code-migration.md`](../archive/superpowers/plans/2026-04-24-smolvm-run-code-migration.md). For background on why SmolVM (vs bwrap, vs smolBSD, vs Firecracker), see [`docs/research/microbsd-alternatives.md`](../research/microbsd-alternatives.md).

## What this is

`run_code` historically runs untrusted model-generated code inside a `bwrap` (bubblewrap) sandbox. Phase 2 adds a second backend: **SmolVM** — a libkrun-backed Linux microVM that boots a full guest kernel + OCI image per invocation. The pilot is structured as a full migration with a clean revert path: dual-backend abstraction, transparent fallback to bwrap when SmolVM is unavailable, and a six-point decision checklist at the end of a two-week observation window.

## Install

```bash
bash scripts/install-smolvm.sh
```

Idempotent, pinned version (currently `v0.5.20`), SHA256-verified. Installs to:

| Location | Purpose |
|---|---|
| `~/.local/share/smolvm/` | Bundle (binary, libkrun shared libs, agent rootfs, ext4 templates). ~1 GiB total. |
| `~/.local/bin/smolvm` | Symlink to the wrapper script in the bundle. The wrapper resolves symlinks back to the bundle dir to find `smolvm-bin` and `lib/`. |

To uninstall:

```bash
rm -rf ~/.local/share/smolvm ~/.local/bin/smolvm
```

To pin a different version, edit `SMOLVM_VERSION` and `SMOLVM_SHA256_LINUX_X86_64` in `scripts/install-smolvm.sh` together. The script refuses to install on a checksum mismatch.

## Prereqs

- Linux x86_64 (macOS support is parked for this pilot).
- `/dev/kvm` accessible to the running user. Either:
  - Add user to the `kvm` group: `sudo usermod -aG kvm $USER` then re-login, or
  - Set an explicit ACL: `sudo setfacl -m u:$USER:rw /dev/kvm` (verify with `getfacl /dev/kvm`).
- `curl`, `tar`, `sha256sum` for the installer.

The installer warns (does not abort) if `/dev/kvm` is missing or unreadable so it can be staged ahead of group membership taking effect.

## Verify install

```bash
smolvm --version                             # → smolvm 0.5.20
smolvm machine run --image alpine -- echo ok # warm: ~0.5s; cold pull: ~2s
```

If the second command errors with `agent rootfs not found`, the bundle was installed to the wrong location — re-run `scripts/install-smolvm.sh`.

## Sandbox model

SmolVM uses **OCI images** as the unit of distribution. There is no Dockerfile-equivalent or "Smolfile" we need to maintain for the pilot — we reference stock OCI tags from Docker Hub (e.g. `python:3.12-alpine`).

**Mount semantics** (`-v HOST:GUEST[:ro]`):
- inputs ro-mount → `:ro` suffix
- output scratchdir rw-mount → no suffix
- workdir → `-w GUEST_PATH`

**Resource limits:**
- `--mem MiB` — default 8192 (we clamp to 256 to match current bwrap policy)
- `--cpus N` — default 4 (we keep)
- `--timeout DURATION` — built-in kill, e.g. `--timeout 60s` (replaces our parent-side `setTimeout`)

**Network policy:**
- Default: no outbound. Matches our `run_code` bwrap stance.
- `--net` enables outbound (used only at image-pull time, not at `run_code` invocation time).
- Finer-grained: `--allow-cidr` / `--allow-host` if a future `run_code` capability needs scoped network.

## Choosing the backend

Default once Phase D ships: **SmolVM when probe passes, transparent fallback to bwrap otherwise.** Override via env (precedence: env > limits.json > auto):

```bash
SANDBOX_BACKEND=auto    # default — pick smolvm if available, else bwrap
SANDBOX_BACKEND=smolvm  # force smolvm — error if probe fails
SANDBOX_BACKEND=bwrap   # force bwrap — bypass smolvm entirely
```

Or persistently in `server/data/limits.json`:

```json
{ "sandbox_backend": "auto" }
```

## Reverting to bwrap

Single-command rollback:

```bash
export SANDBOX_BACKEND=bwrap
```

The bwrap backend stays in the codebase even after Phase E "keep" decisions — see the plan doc's Phase E for rationale (cheap belt-and-suspenders against SmolVM upstream surprises).

## Known limits

- **Project age.** SmolVM hit its first public release on 2026-04-17, two weeks before this pilot started. Pinned-version + transparent-fallback are the mitigation.
- **Memory flag semantics.** SmolVM's `--mem MiB` is a hard cap (guest VM memory ceiling). bwrap uses `systemd-run`'s `MemoryMax`. Behaviour differs at the boundary: SmolVM's cap is a kernel ceiling that triggers OOM-kill inside the guest; bwrap's is host-cgroup-enforced. Pilot will document any observed delta.
- **No GPU.** SmolVM doesn't expose host GPU to the guest. CUDA-from-model is out of scope for this pilot (it was never in scope for bwrap either).
- **macOS host support exists upstream**, untested here.

## Performance baseline (Phase A smoke, dev host)

Measured 2026-04-24 on the dev host:

| Scenario | Time |
|---|---|
| `smolvm --version` | <50 ms |
| Alpine `echo` cold (first pull) | ~2.0 s |
| Alpine `echo` warm | ~0.5 s |
| `python:3.12-alpine` first pull | ~14 s |
| `python:3.12-alpine` warm + script via volume | ~0.85 s |
| `--timeout 2s` kill on `sleep 30` | exits at ~2.2 s, message `container timed out after 2000ms` |

Phase E will produce a more rigorous bench via `bun run bench:sandbox`.
