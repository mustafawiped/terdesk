<div align="center">

<img src="src-tauri/icons/icon.png" width="88" alt="">

# TerDesk

**A desktop for your Ubuntu server, over plain SSH. Nothing to install on the server.**

[![Release](https://img.shields.io/github/v/release/mustafawiped/terdesk)](https://github.com/mustafawiped/terdesk/releases/latest)
[![CI](https://github.com/mustafawiped/terdesk/actions/workflows/ci.yml/badge.svg)](https://github.com/mustafawiped/terdesk/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

[**Download for Windows**](https://github.com/mustafawiped/terdesk/releases/latest) · [Try it safely](#try-it-on-a-throwaway-server) · [Questions](#questions) · [Türkçe](README.tr.md)

![TerDesk in use](docs/demo.gif)

</div>

TerDesk connects to a server over SSH and gives you windows for files, services, updates, packages and Docker.
There is no agent, no web panel and no open port besides SSH. Every click runs an ordinary shell command,
and TerDesk turns its output into a window.

**You always see the command.** The strip at the bottom of each window shows what produced the view. Click it to read
the full command, copy it, or send it to the terminal. It is a GUI you can learn the command line from.

![The Services window, with the journalctl command in the strip at the bottom](docs/services.png)

The interface is in English and Turkish. It follows your Windows language, and you can change it on the connection screen.

## Who it is for

You run one or a few Ubuntu servers, a VPS or a box at home, and you work from Windows. You can use a terminal, but you
do not want to look up the `journalctl` or `docker` flags every time, and you do not want another web panel on the server.

It is probably not for you if you manage many servers at once, or need other distributions today. [Cockpit](https://cockpit-project.org)
covers more of them, in the browser, with a service on the server.

## What you get

| Window | What it does | Commands behind it |
|---|---|---|
| Files | Browse, copy, move, delete, permissions, drag-and-drop upload, download | `find`, `cp`, `mv`, `rm`, `chmod`, `tar` |
| Editor | Syntax colours, save with sudo, warns if someone else changed the file | `cat`, `stat` |
| Terminal | A real shell | |
| System | CPU, memory, network, disk, processes | `/proc`, `df`, `ps`, `kill` |
| Services | Start, stop, enable at boot, follow logs | `systemctl`, `journalctl` |
| Updates | Security and system updates, automatic updates, release upgrades, reboot | `apt`, `dpkg`, `do-release-upgrade` |
| Packages | Search, install, remove | `apt-get`, `apt-cache` |
| Docker | Containers, images, volumes, networks, cleanup | `docker` |
| Command log | Every command run in this session | |

Services, Updates, Packages and Docker appear only if the server has the tools they need.

| | |
|---|---|
| ![Docker window: containers, their load and live logs](docs/docker.png) | ![Editor window: an nginx file with syntax colours](docs/editor.png) |
| ![System window: CPU, memory, network, disk and processes](docs/system.png) | ![Desktop with the Files and Terminal windows open](docs/desktop.png) |

**Connecting.** Sign in with a password, a key file or the Windows SSH agent. Servers in your `~/.ssh/config` are listed for you.
You can keep several servers open and give each its own desktop colour, so you always know which one you are on.

## Install

Get a file from the [latest release](https://github.com/mustafawiped/terdesk/releases/latest):

- `TerDesk_x.y.z_x64-setup.exe` (3.5 MB) installs for the current user, no administrator rights needed.
- `TerDesk_x.y.z_x64-portable.exe` (10 MB) runs without installing.

It runs on 64-bit Windows 10 and 11. The server needs SSH and Ubuntu; it is tested on 24.04 and 26.04.

The files are not code-signed, so SmartScreen may warn you: choose **More info → Run anyway**. They are built by
[GitHub Actions](.github/workflows/release.yml) from this repository, and you can check that yourself:

```
gh attestation verify TerDesk_0.2.0_x64-setup.exe --repo mustafawiped/terdesk
```

### Try it on a throwaway server

You do not have to start with a server you care about. With Docker Desktop, this builds a disposable Ubuntu that only your own
computer can reach:

```
git clone https://github.com/mustafawiped/terdesk
docker build -t terdesk-test terdesk/dev/test-server
docker run -d --name terdesk-test --hostname web-01 --privileged -p 127.0.0.1:2299:22 terdesk-test
```

Connect to `127.0.0.1`, port `2299`, user `deneme`, password `terdesk-deneme`. It has no Docker inside, so the Docker window does
not appear. The container is privileged because systemd needs it. Remove it when you are done: `docker rm -f terdesk-test`.

## Security

- SSH and sudo passwords stay in memory. They are never written to disk, to a command line or to the command log.
- Server identities are checked against your own `~/.ssh/known_hosts`. You approve the fingerprint of a new server.
  TerDesk refuses a server whose key changed, arrives with a different key type, or is marked `@revoked`.
- A command that times out or is cancelled is also ended on the server.
- A file is not overwritten when the disk has no room for the new version.
- Deleting, stopping and killing ask first and show the exact command.

Deleted files do not go to a trash folder. To report a vulnerability, see [SECURITY.md](SECURITY.md).

## Questions

**Does it leave anything on the server?** No program and no service. While you save or upload a file, its new content first goes
to a temporary file, which is removed when the transfer ends.

**Does it send my data anywhere?** There is no account, no telemetry and no update check. TerDesk connects only to the servers you choose.

**Does it work on Debian or other distributions?** It is not tested there yet. If you try it, please
[tell us what happened](https://github.com/mustafawiped/terdesk/discussions).

**Can it break my server?** It can do what your user can do, so yes, like a terminal. Risky actions show their command and ask first.
Deleting a top-level folder or upgrading the Ubuntu release also makes you type a name.

## Not there yet

- Jump hosts (ProxyJump): [#2](https://github.com/mustafawiped/terdesk/issues/2)
- macOS and Linux builds: [#3](https://github.com/mustafawiped/terdesk/issues/3)
- Two-factor login, folder upload and saved passwords
- The editor does not open files over 2 MB or files that are not UTF-8.

Missing something you need? [Open an idea](https://github.com/mustafawiped/terdesk/issues/new/choose) and say what you want to do on your server.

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
