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
There is no agent, no web panel and no open port besides SSH; only the nightly security check, if you turn it on, puts
a small script there. Every click runs an ordinary shell command,
and TerDesk turns its output into a window.

**You always see the command.** The strip at the bottom of each window shows what produced the view. Click it to read
the full command, copy it, or send it to the terminal. It is a GUI you can learn the command line from.

The interface is in English and Turkish. It follows your Windows language, and you can change it on the connection screen.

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
| Projects | Drop a project folder, approve the commands, and it runs on the server; stop, restart, logs, update | `tar`, `npm`, `systemctl`, `docker` |
| Routing | Shows live which container or program each request ends up at, through HAProxy, Nginx, Traefik and Docker Swarm; connect domains, HTTPS, change targets | `nginx`, `docker`, `ss`, `certbot`, `tail` |
| Security | Finds known holes in Ubuntu, your containers and your projects; can close them by itself every night and tell you on Telegram, where you can also ask for reports and give orders | `apt-get`, `docker`, `npm`, `systemctl`, `python3` |
| Code sessions | Installs Claude Code on the server and runs it in a folder you pick; the session goes on when you close the window or lose the connection | `claude`, `tmux`, `curl` |
| Assistant | Write what you want; it reads the server, shows its plan and does it once you approve | All of the above |
| Command log | Every command run in this session | |
| Appearance | Theme, the server's color, text size, motion and the icons on the taskbar | |

| | |
|---|---|
| ![Docker window](docs/docker.png) | ![Editor window](docs/editor.png) |
| ![Services window](docs/services.png) | ![System window](docs/system.png) |

## Run a project from a folder

Drag a project folder from Windows onto the desktop or the Projects window. TerDesk reads it, works out how to run it and
shows the commands. Nothing is sent or run until you approve.

- **Built-in rules** know Node.js (npm, pnpm, yarn; Next.js, Vite, React, Astro, Nuxt), Dockerfile, Docker Compose and plain HTML.
- **An AI can help with the rest**, if you want: it reads the project and suggests commands, and after a failure it reads the log
  and suggests a fix. You use your own API key (Claude, OpenAI, Gemini or a compatible provider) or [Ollama](https://ollama.com)
  on your own computer. Its suggestions go through the same approval.
- **The project keeps running** after you close TerDesk, as a systemd service under your own user, or as a container.
- **Update** sends only the files that changed. A file the server changed too, such as a database file, is not replaced unless you say so.

Not every project will run: one that needs a database, an `.env` file or a paid account still needs you to provide it. TerDesk says so
when it can tell. A project that listens on a port is open to anyone who can reach that port.

**What the AI gets:** file names, the text of files such as `README` and `package.json`, or the project's log. You can read the exact
text before it is sent. Files such as `.env` are never included, and their values and common key formats are removed from the rest.
Removal goes by patterns, so look at the text if your code has secrets written into it.

**What stays on the server:** the project's folder, a small record in `~/.terdesk`, and a `terdesk-<name>` service or container.
If the server has no Node.js, or one that is too old, TerDesk offers to download it into `~/.terdesk`. **Remove** deletes the service and the record.

## Closing known security holes

The Security window draws the server as a wall: Ubuntu at the bottom, your containers and projects on top. A brick with a known hole
looks broken. **Just looking** changes nothing on the server and writes nothing to it.

**Close them automatically** puts a small nightly job on the server, which works while your computer is off. You approve it once, after
reading what it may do. From then on it does not ask; it tells you afterwards:

- **Ubuntu:** installs security updates only. Services that use them may restart.
- **PostgreSQL:** upgrades the official image within the same major version (16.3 to 16.16, say), after backing up every database.
- **Next.js:** if the source is on the server, upgrades it within the same major version and builds it again. Upgrade the project on your
  own computer too, or the hole comes back with your next upload. The message reminds you.
- **What does not answer is undone:** if the new version does not come up, the old one returns and that version is not tried again by itself.

Restarts, major versions, a PostgreSQL whose data sits inside the container instead of a volume, other prebuilt images and holes without a
published fix are left to you, with the reason. You can leave out any container, stop the closing with one switch, or remove the job entirely.

**Where the information comes from:** [OSV](https://osv.dev) (Ubuntu, npm and PostgreSQL records), Ubuntu's own security archive, npm and
postgresql.org. Only package names and versions are sent there. For **Telegram** you connect your own bot; its key stays on the server in a
file only the administrator can read. Messages name the server, the containers and the holes, and pass through Telegram.

### Reports and orders from Telegram

Once the bot is connected, **Requests from Telegram** in the window's settings decides what you may write to it:

- **Reports only:** `report` answers with load, memory, disk, failed services, containers and projects; `security` with the known holes.
- **Reports and orders:** write what you want in your own words. The bot shows the exact commands with **Approve** and **Cancel** buttons, and
  nothing runs until you approve. `cancel` stops what is running. "restart nginx" and the like need nothing else; for other orders the Claude
  Code you signed in to on the server reads the order and writes the plan. While it does, the disk is read-only for it and it has neither
  `sudo` nor Docker.

Only your own private chat is answered. Approved commands can run as administrator, so whoever can open your Telegram can do the same: turn on
two-step verification there. Orders, plans and the ends of command outputs pass through Telegram; known password patterns are removed from
answers and outputs, but the commands themselves are shown as they are.

It does not close every hole: it cannot see mistakes in your own code, weak passwords or holes nobody has published yet.

**What stays on the server:** `/usr/local/lib/terdesk`, `/etc/terdesk`, `/var/lib/terdesk/guvenlik` and a timer named `guvenlik-terdesk`; a service named
`telegram-terdesk` if you allow requests from Telegram.
**Remove the security check** deletes these. Database backups in `/var/lib/terdesk/guvenlik/yedek` stay, and so do the previous images, kept in
Docker as `terdesk-eski/` so you can go back by hand.

## Domain routing

The Routing window draws the way into your server as a map. Requests enter from the internet through a port, meet whatever answers there,
and end at the container, project or program that replies. Layers are shown in the order they are really in:

- **HAProxy, Nginx, Traefik and Docker Swarm** each get their own stop when the server uses them. If HAProxy passes requests on to Nginx,
  Nginx hangs under it. A Swarm service shows its copies, and a service that is part of a stack is drawn inside it.
- **Try an address:** type `example.com/api` and the map lights up the path it takes, step by step.
- **A target that is down is red,** and requests travel along the lines as they arrive.

TerDesk changes only Nginx. It reads HAProxy, Traefik and Swarm but does not edit them.

- **Connect a domain:** type the name, pick the target, approve the commands. A free Let's Encrypt certificate is optional.
  If the domain's DNS does not point to this server, TerDesk tells you which address to enter.
- **Settings you wrote by hand** are on the map too, but TerDesk only changes the target address in them and leaves the rest alone.
- **Broken settings never go live:** each change is checked with `nginx -t`, and the old file is put back if it fails.

The live counters need a small extra Nginx log: time, domain, status code and the target that answered, not the visitor's address or the page.

## Assistant

The assistant knows which windows are open and what you have selected in the front one, so you can ask "why did this stop?".
It works with Claude and your own API key; Anthropic bills you.

- **It reads without asking:** it has its own tools for services, containers, projects, logs, files and settings. It reads as administrator if it has to.
- **It asks before it changes anything:** you see every step with its command in one list and approve once. It stops at the first step that fails.
  The old version of a file it changes is kept on the server.
- **You can see what was sent:** each thing it read can be opened in the conversation, exactly as it was sent.

It does not read private keys, password hashes or saved logins, and sees only the names in `.env` files. Known passwords are also removed
from everything else. That works by pattern, so a password written in an unusual form can get through. The output of commands you
approve is sent as well. The assistant can be wrong: look at the commands before you approve them.

## Claude Code on the server

The Code sessions window runs [Claude Code](https://code.claude.com) on the server itself, next to the code it works on.

- **Install:** approve the steps and Anthropic's own installer puts it in your home folder (about 300 MB). `tmux` is added if it is missing.
- **Sign in:** Claude Code shows an address; open it, sign in, paste the code back into its window. This needs a paid Claude plan or an Anthropic
  Console account. TerDesk does not store the sign-in; Claude Code keeps it on the server in `~/.claude`.
- **Sessions live on the server.** Close the window, lose the connection or turn your computer off: the session goes on, and the window shows
  its screen in small until you return. A server restart ends it; the conversation can be picked up again from the same folder.
- **Permissions:** pick whether it asks before each change, plans first, or edits files on its own.

Claude Code can do whatever your user on the server can do. If that user is root or in the `docker` group, that is everything, so read
each command before you allow it. What you ask and the files it reads go to Anthropic.

## Install

Get a file from the [latest release](https://github.com/mustafawiped/terdesk/releases/latest):

- `TerDesk_x.y.z_x64-setup.exe` installs for the current user, no administrator rights needed.
- `TerDesk_x.y.z_x64-portable.exe` runs without installing.

It runs on 64-bit Windows 10 and 11. The server needs SSH and Ubuntu; it is tested on 24.04 and 26.04.

The files are not code-signed, so SmartScreen may warn you: choose **More info → Run anyway**. They are built by
[GitHub Actions](.github/workflows/release.yml) from this repository, and you can check that yourself:

```
gh attestation verify TerDesk_0.2.0_x64-setup.exe --repo mustafawiped/terdesk
```

## Security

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

Deleted files do not go to a trash folder. To report a vulnerability, see [SECURITY.md](SECURITY.md).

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
