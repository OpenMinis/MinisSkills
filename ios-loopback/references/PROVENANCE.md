# `ios-loopback` Binary Provenance

`scripts/setup.sh` downloads a CI-built static ARM64 Linux binary from GitHub
Releases rather than committing a 1.6 MB ELF binary directly into
`MinisSkills`.

- **Source repository**: `https://github.com/zh0ngtian/ios-loopback`
- **License**: Apache-2.0
- **Default channel**: `latest` release (`https://github.com/zh0ngtian/ios-loopback/releases/latest/download/ios-loopback-aarch64-unknown-linux-musl`)
- **Checksum verification**: automatically fetches `SHA256SUMS.txt` from the same release and verifies the binary before installing
- **Optional pinning**: set `IOS_LOOPBACK_VERSION=v0.1.0` (or pass `--version v0.1.0`) and optionally `IOS_LOOPBACK_SHA256=<sha256>` to lock a specific build
- **Format**: `ELF 64-bit LSB executable, ARM aarch64, version 1 (SYSV), statically linked, stripped`
- **Build mechanism**: GitHub Actions `.github/workflows/release.yml` using Rust + `zig cc -target aarch64-linux-musl`, with GitHub Build Provenance Attestation enabled.

## Verifying the release artifact

On a workstation with GitHub CLI installed, verify the cryptographic build
provenance attestation for any downloaded release binary:

```sh
gh attestation verify ios-loopback-aarch64-unknown-linux-musl \
  --repo zh0ngtian/ios-loopback
```

## Pinning a specific version or hash

```sh
IOS_LOOPBACK_VERSION=v0.1.0 \
IOS_LOOPBACK_SHA256="<sha256-from-SHA256SUMS.txt>" \
  sh scripts/setup.sh
```

## Building from source yourself

Users who prefer not to download a prebuilt binary can compile from source on
any macOS or Linux machine (with Rust and `zig` installed) and pass the output
to `scripts/setup.sh --local`:

```sh
git clone https://github.com/zh0ngtian/ios-loopback.git
cd ios-loopback
./scripts/build-musl.sh
# Transfer dist/ios-loopback-aarch64-unknown-linux-musl to Minis, then run:
sh scripts/setup.sh --local /path/to/ios-loopback-aarch64-unknown-linux-musl
```
