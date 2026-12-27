# Contributing

Issues and pull requests are welcome in English or Turkish. For a large change, open an issue first.

## Run it

You need Rust, Node.js 24 and `cargo install tauri-cli --version "^2" --locked`.

```
npm --prefix ui install
cargo tauri dev
```

## Where things are

- `src-tauri/src/ssh.rs`: connection, running commands, sudo, transfers, terminal
- `ui/src/lib/shell.ts`: the command behind each action
- `ui/src/lib/parse.ts`: turning command output into data
- `ui/src/lib/project.ts`: recognising a dropped folder and the steps that run it
- `ui/src/lib/nginx.ts`: reading and changing Nginx settings
- `ui/src/lib/flow.ts`, `ui/src/lib/haproxy.ts`, `ui/src/lib/swarm.ts`: joining Nginx, HAProxy, Traefik and Swarm into one path; `ui/src/apps/routes/` draws it
- `ui/src/lib/assistant.ts`, `ui/src/apps/assistant/`: the assistant's tools, its rules and its conversation loop
- `ui/src/lib/ai.ts`: what is sent to the AI and how its answer is checked
- `src-tauri/src/vault.rs`: the encrypted copy of an AI key (Windows account and security chip)
- `ui/src/lib/guard.py`: the nightly security job that runs on the server (Python standard library only); `ui/src/lib/guard.ts`, `ui/src/apps/guard/`: reading its report and the window
- `ui/src/lib/bot.py`: the Telegram listener on the server; answers reports, shows the commands of an order and runs them once approved
- `ui/src/lib/code.ts`, `ui/src/apps/code/`: Claude Code sessions, kept alive on the server in a separate tmux
- `src-tauri/src/folder.rs`, `src-tauri/src/ai.rs`: packing a local folder, talking to AI providers
- `ui/src/desktop/`: windows and taskbar
- `ui/src/apps/`: what is inside each window

## Texts and languages

The code holds the English text and `ui/src/tr.ts` holds the Turkish one: `t("Delete {0}?", name)`. A text without a
translation does not compile. Messages written in Rust are translated by the `backend` part of the same file.

To add a language, copy `tr.ts`, translate the values, and add it to `catalogs` and `LANGUAGES` in `ui/src/i18n.ts`.

## Test it

```
npm --prefix ui test
cargo test --manifest-path src-tauri/Cargo.toml
```

`dev/test-server/baslat.ps1` starts a throwaway Ubuntu in Docker, reachable only from your own computer. The live tests
use it to check dropped and frozen networks, full sessions, changed host keys and changed sudo passwords:

```
cargo test --manifest-path src-tauri/Cargo.toml -- --ignored --test-threads=4
```

`dev/deneme/gorev_test.py` tests the rules of the security job. It needs Linux; its first lines say how to run it in that Ubuntu.

The scripts in `dev/deneme/` drive the real window from end to end. [docs/gelistirme.md](docs/gelistirme.md) (in Turkish) lists them.
