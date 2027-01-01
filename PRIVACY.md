# TerDesk privacy policy

Last updated: 1 January 2027 · [Türkçe](PRIVACY.tr.md)

This policy covers TerDesk, the open source Windows app published by [mustafawiped](https://github.com/mustafawiped) at
[github.com/mustafawiped/terdesk](https://github.com/mustafawiped/terdesk), in all its versions. Projects, Routing, Assistant, Security,
Telegram and Code sessions exist from version 0.3.0 on; what is said about them does not apply to older versions.

## In short

- TerDesk has no account, no advertising, no usage statistics and no crash reports. It sends nothing to its author.
- It connects your computer to the servers **you** choose, over SSH. What you type and the files you move go to those servers.
- It stores your server list and settings on your computer. SSH and sudo passwords are never written to disk.
- Anything beyond that, such as an AI provider or Telegram, is used only after you set it up.

## What is stored on your computer

| What | Where |
|---|---|
| Your server list: name, address, port, user name, sign-in method, the path of your SSH key file and a color. No passwords, and not the key itself. | `%APPDATA%\dev.mustafawiped.terdesk\servers.json` |
| The identity keys of servers you approve | `~/.ssh/known_hosts`, the file OpenSSH also uses |
| Settings: language, look, the AI provider, address and model you picked, the code session mode, and the folders you recently used for projects and code sessions | `%LOCALAPPDATA%\dev.mustafawiped.terdesk` |
| An AI key, only if "Remember it on this computer" is ticked when you connect (it is ticked at first; untick it to keep the key in memory only) | `%APPDATA%\dev.mustafawiped.terdesk\ai-*.kilitli`, encrypted |

A remembered AI key is encrypted for your Windows account and, where the computer has one, with its security chip (TPM). A program running in your
own Windows account could still get at it. While a key is saved, TerDesk signs in to that provider with it when you open a window that uses it.

TerDesk also reads `~/.ssh/config`, to list the servers in it, and the SSH key file you choose, to sign in. Your private key is not sent anywhere.

**Kept only in memory:** SSH and sudo passwords, key passphrases, the command log and the conversation with the assistant.
They are gone when you close TerDesk.

## What goes to your servers

TerDesk works by running commands on the server you connect to. Over the encrypted SSH connection it sends:

- your user name and your sign-in (a password, or proof that you hold the key), and your sudo password when you enter it,
- the commands behind each window, and what you type in the terminal, including mouse actions when the program running there asks for them,
- the files and project folders you upload or edit. An `.env` file in a project folder goes to your server with the rest.

What the server answers, such as files, logs and lists of processes, comes back to your computer to be shown. TerDesk does not capture
or share your computer's screen.

Some parts leave files on the server, and the [guide](docs/guide.md) lists them: projects, the nightly security check, the Telegram listener, code sessions,
a small Nginx log (time, domain, status code and the target that answered, without the visitor's address), and the old versions of files the
assistant changed. Your server's administrator can see what you do there.

## What goes to others, and when

Each of these services handles what it receives under its own privacy policy.

| Who | When | What |
|---|---|---|
| **Anthropic (Claude)** | You connect the assistant with your own API key and write to it | Your messages, the server's name, system, user name and home folder, the titles and selection of open TerDesk windows, and whatever the assistant reads to answer you: logs, settings, files, lists of services. It reads without asking each time; each thing it read can be opened in the conversation exactly as it was sent. The output of commands you approve is sent too. |
| **The AI provider you pick:** Anthropic, OpenAI, Google (Gemini) or an address you enter | You ask an AI about a project | File names, the text of files such as `README` and `package.json`, the project's commands and the end of its log. You can read the exact text before it is sent. With [Ollama](https://ollama.com) on your own computer nothing leaves it. |
| **Anthropic (Claude Code)** | You install Claude Code on your server and use it there, or let it plan orders you give through Telegram | What you ask, and what it reads on the server. Its sign-in is kept on the server by Claude Code. |
| **Telegram** | You connect your own bot | Messages with the names of the server, containers and projects, its state and known security holes; if you allow orders, also your orders, the commands and the ends of their output. The bot's key is kept on the server, readable only by its administrator. |
| **[OSV](https://osv.dev), npm and postgresql.org** | You run the security check, or turn on the nightly one | Names and versions of the packages on the server. They are asked by your server, so they see its address and not your computer's. |
| **Let's Encrypt** | You ask for an HTTPS certificate | The domain, and your e-mail address if you enter one. |
| **Download sources** such as Ubuntu, Docker registries, npm, nodejs.org and claude.ai | You install or update something on the server | What any download shows: the server's address and what is asked for. |

**Secrets and AI:** before text goes to an AI provider, TerDesk leaves out private keys, password files and the values in `.env` files, and removes known
passwords and common key formats from the rest. That works by file name and pattern, so a secret written in an unusual form can get through.
Logs and files on a server can also hold other people's personal data. If yours do, decide whether the assistant may read them before you use it.
This removal does not apply to Claude Code, which reads files on the server by itself.

TerDesk does not sell data and does not use it for advertising.

## Windows and downloads

TerDesk does not check for updates by itself. Its window is drawn by Microsoft Edge WebView2, a part of Windows; if it is missing, the installer downloads it
from Microsoft. WebView2 falls under [Microsoft's privacy statement](https://privacy.microsoft.com/privacystatement). If you download TerDesk from
GitHub or install it with winget, GitHub and Microsoft see that download as they see any other.

## Deleting your data

- **A server in your list:** press **Remove from list** on the start screen. The folders you used with it stay in the settings until you delete those.
- **A remembered AI key:** press **Delete** next to the saved key. To cancel the key itself, use the provider's page.
- **Everything TerDesk keeps on your computer:** delete the saved AI keys, uninstall with **Delete the application data** ticked, or
  delete the two `dev.mustafawiped.terdesk` folders above by hand. Entries in `~/.ssh/known_hosts` stay, because OpenSSH uses them too.
- **On the server:** **Remove the security check** deletes that check, the Telegram listener and the bot's key, but keeps database backups. **Remove** on a project
  deletes its service and record, but keeps its folder. The guide lists where the rest is.
- **At the services above:** ask them. The author of TerDesk has no copy of your data and so cannot look it up, send it to you or delete it.

## Changes and contact

If TerDesk starts to handle data differently, this page is updated, and [its history](https://github.com/mustafawiped/terdesk/commits/main/PRIVACY.md)
shows every change. For questions, open an [issue](https://github.com/mustafawiped/terdesk/issues). Issues are public, so leave out passwords and
personal data.
