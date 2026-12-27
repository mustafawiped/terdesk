# How each part works

[Back to the README](../README.md) · [Türkçe](guide.tr.md)

What TerDesk does in its larger windows, what it leaves on the server, and what it sends to whom.

- [Routing](#domain-routing)
- [Assistant](#assistant)
- [Security](#closing-known-security-holes), with [Telegram](#reports-and-orders-from-telegram)
- [Projects](#run-a-project-from-a-folder)
- [Claude Code](#claude-code-on-the-server)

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
