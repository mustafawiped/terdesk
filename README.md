<div align="center">

<img src="src-tauri/icons/icon.png" width="88" alt="">

# TerDesk

**A desktop for your Ubuntu server, over plain SSH. Nothing to install on the server.**

[![Release](https://img.shields.io/github/v/release/mustafawiped/terdesk)](https://github.com/mustafawiped/terdesk/releases/latest)
[![CI](https://github.com/mustafawiped/terdesk/actions/workflows/ci.yml/badge.svg)](https://github.com/mustafawiped/terdesk/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

[**Download for Windows**](https://github.com/mustafawiped/terdesk/releases/latest) · [Türkçe](README.tr.md)

![TerDesk in use](docs/demo.gif)

</div>

TerDesk connects to a server over SSH and gives you windows for files, services, updates, packages and Docker.
There is no agent, no web panel and no open port besides SSH. Every click runs an ordinary shell command,
and TerDesk turns its output into a window.

**You always see the command.** The strip at the bottom of each window shows what produced the view. Click it to read
the full command, copy it, or send it to the terminal. It is a GUI you can learn the command line from.

> [!NOTE]
> The interface is currently in **Turkish only**. An English interface is the most wanted contribution:
> [see the issue](https://github.com/mustafawiped/terdesk/issues/1).

## What you get

| Window | What it does | Commands behind it |
|---|---|---|
| Files | Browse, copy, move, delete, permissions, drag-and-drop upload, download | `find`, `cp`, `mv`, `rm`, `chmod`, `tar` |
| Editor | Syntax colours, save with sudo, warns if someone else changed the file | `cat`, `stat` |
| Terminal | A real shell | |
| System | CPU, memory, network, disk, processes | `/proc`, `df`, `ps`, `kill` |
| Services | Start, stop, enable at boot, logs | `systemctl`, `journalctl` |
| Updates | Security and system updates, automatic updates, release upgrades, reboot | `apt`, `dpkg`, `do-release-upgrade` |
| Packages | Search, install, remove | `apt-get`, `apt-cache` |
| Docker | Containers, images, volumes, networks, cleanup | `docker` |
| Command log | Every command run in this session | |

| | |
|---|---|
| ![Docker window](docs/docker.png) | ![Editor window](docs/editor.png) |
| ![Services window](docs/services.png) | ![System window](docs/system.png) |

## Install

Get a file from the [latest release](https://github.com/mustafawiped/terdesk/releases/latest):

- `TerDesk_x.y.z_x64-setup.exe` installs for the current user, no administrator rights needed.
- `TerDesk_x.y.z_x64-portable.exe` runs without installing.

It runs on 64-bit Windows 10 and 11. The server needs SSH and Ubuntu; it is tested on 24.04 and 26.04.

The files are not code-signed, so SmartScreen may warn you: choose **More info → Run anyway**. They are built by
[GitHub Actions](.github/workflows/release.yml) from this repository, and you can check that yourself:

```
gh attestation verify TerDesk_0.1.0_x64-setup.exe --repo mustafawiped/terdesk
```

## Security

- SSH and sudo passwords stay in memory. They are never written to disk, to a command line or to the command log.
- Server identities are checked against your own `~/.ssh/known_hosts`. You approve the fingerprint of a new server.
  TerDesk refuses a server whose key changed, arrives with a different key type, or is marked `@revoked`.
- A command that times out or is cancelled is also ended on the server.
- A file is not overwritten when the disk has no room for the new version.
- Deleting, stopping and killing ask first and show the exact command.

Deleted files do not go to a trash folder. To report a vulnerability, see [SECURITY.md](SECURITY.md).

## Not there yet

An English interface, macOS and Linux builds, jump hosts (ProxyJump), two-factor login, folder upload and saved passwords.
The editor does not open files over 2 MB or files that are not UTF-8.

## Build it

You need Rust, Node.js 24 and `cargo install tauri-cli --version "^2" --locked`.

```
npm --prefix ui install
cargo tauri dev
```

It is built with [Tauri 2](https://tauri.app), [russh](https://github.com/Eugeny/russh), React, xterm.js and CodeMirror.
Tests, the code map and a throwaway test server are described in [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)
