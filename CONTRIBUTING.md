# Contributing

Issues and pull requests are welcome in English or Turkish. For a large change, open an issue first.

## Good places to start

- Try TerDesk on a server you can afford to lose and report what was wrong or unclear.
- Add a language. It is one file, see [below](#texts-and-languages).
- Pick an open [issue](https://github.com/mustafawiped/terdesk/issues). Leave a comment first, so work is not done twice.

Code comments and the scripts in `dev/` are in Turkish for now. English comments are fine in your change, and you can ask in the
issue if something is unclear.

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

The scripts in `dev/deneme/` drive the real window from end to end against that server. Keep `npm --prefix ui run dev` running, open the
debug build with `dev/deneme/ac.ps1`, then run them with a folder for the screenshots, for example `node dev/deneme/dosyalar.mjs $env:TEMP`.

| Script | What it checks |
|---|---|
| `baglan.mjs` | Saves the test server; run it once, first |
| `dosyalar.mjs` | Files and Editor |
| `uygulamalar.mjs` | Terminal, System, Services, Packages, Docker, transfers, a dropped connection |
| `pencereler.mjs` | Moving, snapping and resizing windows, two servers at once |
| `docker-guncelleme.mjs` | Docker tabs and updates |
| `guvenlik.mjs` | Key sign-in, a changed server identity, sudo |
| `ingilizce.mjs` | Untranslated or overflowing text in the English interface |

The Docker parts need a container called `selam` on the server, and `docker-guncelleme.mjs` also needs a pending update.
