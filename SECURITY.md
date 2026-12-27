# Security

Please report vulnerabilities privately with
[GitHub's report form](https://github.com/mustafawiped/terdesk/security/advisories/new), not in a public issue.
Include the version, the server's Ubuntu version and the steps to reproduce.

Only the latest release gets fixes.

Known limits: the SSH password is held in memory in plain form for as long as the connection is open, and an AI key until TerDesk
closes. A remembered AI key is encrypted with DPAPI and, where there is one, the TPM; malware running as the same Windows user can still use both. The nightly security check, if turned on, runs on the server as root; its Telegram key is kept there in a file only root can read.
If orders from Telegram are allowed, commands approved in the owner's private chat run as root: that Telegram account is then as powerful as an
administrator's password. Text on the server (logs, names) reaches the Claude Code that writes the plan and could try to mislead it; it works with
a read-only disk and without sudo or Docker, and the approval of the exact commands is the safeguard.
Claude Code, if installed from the Code sessions window, has the rights of the SSH user and keeps its sign-in in `~/.claude` on the server.
Secrets are removed from text sent to an AI by file name and by pattern, so one that is written into code in an unusual form can get through.
