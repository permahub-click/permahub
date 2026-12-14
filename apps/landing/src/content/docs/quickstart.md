---
title: "Install the CLI"
description: "Install the tools, create an encrypted signing identity, and back up your keys."
section: "Getting started"
order: 1
legacyAnchor: "quickstart"
---

## 1. Check the prerequisites

The source installer uses Bash, Git, Bun, and Rust/Cargo. Install these first, along with any native compiler tools required by your operating system.

```bash
git --version
bun --version
cargo --version
```

Each command should print a version. If one is not found, install it before continuing.

## 2. Install the CLI and Git helper

Run these commands in a terminal. If you already have the Permahub source, enter that directory instead of cloning it again.

```bash
git clone https://github.com/permahub-click/permahub.git
cd permahub
bash scripts/install-local.sh
export PATH="$HOME/.local/bin:$PATH"
command -v permahub
command -v git-remote-permahub
```

The installer installs dependencies and builds two executables into `~/.local/bin`: `permahub` for CLI commands and `git-remote-permahub` for Git transport. The last two commands should print their installed paths. Add the PATH setting to your shell configuration if you want it to persist in new terminals. The repository README and CLI help are the source of truth for commands available in the version you installed.

## 3. Create encrypted local keys

New key files require a passphrase. In Bash, use a hidden prompt so the passphrase itself is not saved in your command history:

```bash
read -r -s -p 'Permahub key passphrase: ' PERMAHUB_KEY_PASSPHRASE
printf '\n'
export PERMAHUB_KEY_PASSPHRASE
permahub init
```

**Expected result:** the CLI prints `ed25519:` followed by 64 lowercase hexadecimal characters. Save this full public address. It is safe to share; your key files and passphrase are not.

Initialization creates `~/.permahub/key.json` and `~/.permahub/upload-key.json` if they are missing. Existing valid files are preserved. Running `init` again is not a key rotation and does not encrypt an older plaintext key.

## 4. Back up before continuing

Keep secure backups of both key files and store the passphrase separately. You need the file *and* its passphrase to unlock an encrypted key. When you finish using the CLI in this terminal, clear the environment variable:

```bash
unset PERMAHUB_KEY_PASSPHRASE
```

Repeat the hidden prompt when a later CLI command needs to sign with an encrypted key. The dashboard asks for the passphrase separately.

Next, [connect your workspace](/docs/workspace/) and choose a product guide. Account and product commands that sign requests must use the environment matching the API installation. For a non-production installation, use only non-sensitive test content and keep independent backups.
