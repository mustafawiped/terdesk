<div align="center">

<img src="src-tauri/icons/icon.png" width="88" alt="">

# TerDesk

**Your Ubuntu server as a desktop, over plain SSH.**<br>
See what runs, what is broken and why. Fix it with a click, and always see the real command.

[![Release](https://img.shields.io/github/v/release/mustafawiped/terdesk)](https://github.com/mustafawiped/terdesk/releases/latest)
[![CI](https://github.com/mustafawiped/terdesk/actions/workflows/ci.yml/badge.svg)](https://github.com/mustafawiped/terdesk/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

[**Download for Windows**](https://github.com/mustafawiped/terdesk/releases/latest) · [How it works](docs/guide.md) · [Türkçe](README.tr.md)

![An address does not answer. The map shows where the request stops, the assistant finds the mistake in a settings file, and after one approval the path works again.](docs/demo.gif)

</div>

*An address stopped working. The map shows where the request ends, the assistant finds the mistake, and nothing changes until you
press Approve. The server and the fault are real; the assistant's sentences were scripted for this recording.*

## Why TerDesk

- **Nothing to install on the server.** No agent, no web panel, no open port besides SSH. Extras that do live there, such as the nightly
  security check, are added only when you turn them on, and the [guide](docs/guide.md) lists what each one leaves there.
- **You always see the command.** The strip at the bottom of each window shows what produced the view. Read it, copy it, or send it to the
  terminal. It is a GUI you can learn the command line from.
- **It asks first.** Deleting, stopping, installing and every plan of the assistant show the exact commands and wait for you.

## See the way into your server

![Routing window: the path of shop.example.com/api through Nginx to a port where nothing is listening](docs/routing.png)

Type an address and watch the path it takes through HAProxy, Nginx, Traefik and Docker Swarm to the container or program that answers.
What is down is red. Connect a domain with a free HTTPS certificate; a broken Nginx setting never goes live.
[More about routing](docs/guide.md#domain-routing)

## Ask, read the plan, approve

![Assistant window: it read the routing, a log and a settings file, and shows a plan with two steps to approve](docs/assistant.png)

The assistant knows which window is in front of you, so "why does this not work?" is enough. It reads logs, services and settings on its own,
then shows every change as one plan. It works with Claude and your own API key, and known passwords are removed from what it sends.
[More about the assistant](docs/guide.md#assistant)

## Close known security holes while you sleep

![Security window: the server as a wall; the PostgreSQL brick is broken and has 93 holes that can be closed](docs/security.png)

TerDesk compares Ubuntu, your containers and your projects with public lists of holes. If you allow it, a nightly job installs the fixes,
checks that everything still answers and undoes what does not. It reports to Telegram, where you can also ask for a report or give an
order that runs only after you approve it. [More about security](docs/guide.md#closing-known-security-holes)

## Drop a folder, get a running project

![Projects window: the commands that will run on the server, waiting for approval](docs/projects.png)

Drag a project from Windows. TerDesk recognises Node.js, Docker, Compose and plain HTML, shows the commands and runs them once you approve.
The project keeps running after you close TerDesk, and **Update** sends only what changed. [More about projects](docs/guide.md#run-a-project-from-a-folder)

## And the everyday work

| | |
|---|---|
| ![Files and a terminal side by side](docs/desktop.png) | ![Docker window with containers and logs](docs/docker.png) |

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
| Projects | Drop a project folder, approve the commands, and it runs on the server; stop, restart, logs, update | `tar`, `npm`, `systemctl`, `docker` |
| Routing | Shows live which container or program each request ends up at, through HAProxy, Nginx, Traefik and Docker Swarm; connect domains, HTTPS, change targets | `nginx`, `docker`, `ss`, `certbot`, `tail` |
| Security | Finds known holes in Ubuntu, your containers and your projects; can close them by itself every night and tell you on Telegram, where you can also ask for reports and give orders | `apt-get`, `docker`, `npm`, `systemctl`, `python3` |
| Code sessions | Installs Claude Code on the server and runs it in a folder you pick; the session goes on when you close the window or lose the connection | `claude`, `tmux`, `curl` |
| Assistant | Write what you want; it reads the server, shows its plan and does it once you approve | All of the above |
| Command log | Every command run in this session | |
| Appearance | Theme, the server's color, text size, motion and the icons on the taskbar | |

Code sessions run [Claude Code on the server itself](docs/guide.md#claude-code-on-the-server) and go on while your computer is off.

Services, Updates, Packages, Docker and Routing appear only when the server has them. The interface is in English and Turkish and follows
your Windows language.

## Install

Get a file from the [latest release](https://github.com/mustafawiped/terdesk/releases/latest):

- `TerDesk_x.y.z_x64-setup.exe` installs for the current user, no administrator rights needed.
- `TerDesk_x.y.z_x64-portable.exe` runs without installing.

It runs on 64-bit Windows 10 and 11. The server needs SSH and Ubuntu; it is tested on 24.04 and 26.04.

The files are not code-signed, so SmartScreen may warn you: choose **More info → Run anyway**. They are built by
[GitHub Actions](.github/workflows/release.yml) from this repository, and you can check that yourself:

```
gh attestation verify <the file you downloaded> --repo mustafawiped/terdesk
```

## Safety

- SSH and sudo passwords stay in memory. They are never written to disk, to a command line or to the command log.
- Server identities are checked against your own `~/.ssh/known_hosts`. You approve the fingerprint of a new server.
  TerDesk refuses a server whose key changed, arrives with a different key type, or is marked `@revoked`.
- A command that times out or is cancelled is also ended on the server.
- A file is not overwritten when the disk has no room for the new version.
- An AI key is never sent over an unencrypted connection. If you let TerDesk remember it, it is encrypted twice: for your Windows account, and
  with a key that never leaves this computer's security chip (TPM), so a copy of the file or of the whole disk does not open elsewhere.
  Without a chip only the first is used, and TerDesk says so. It goes only to the address it was saved with. Untick the box and it stays in
  memory. A program running in your own Windows account could still get at it; set a spending limit on the provider's page.
- No AI is contacted unless you connect one or have saved a key for it.
- Deleting, stopping and killing ask first and show the exact command.

Deleted files do not go to a trash folder. What is stored and what is sent to whom is in the [privacy policy](PRIVACY.md).
To report a vulnerability, see [SECURITY.md](SECURITY.md).

## Tried on a real server

The new windows of 0.3.0 were first tested on example servers. This is where they stand on a real one, as of 28 December 2026:

| Part | On a real server |
|---|---|
| Telegram | ✅ Worked |
| Automatic updates | ✅ Worked |
| HTTPS certificate from Let's Encrypt | ✅ Worked |
| Signing in to Claude Code on the server | ✅ Worked |
| Going back to a PostgreSQL backup | ✅ Worked |
| Routing map and assistant with a real API key | ✅ Worked |
| Removing the nightly security job | ✅ Worked |
| Dragging a project folder from Windows | ✅ Worked |

That is one server, the author's own, so yours may differ. If something works or breaks on yours,
[please say so](https://github.com/mustafawiped/terdesk/issues) and this table will grow.

## Not there yet

macOS and Linux builds, jump hosts (ProxyJump), two-factor login and saved passwords.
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
