# Security

Please report vulnerabilities privately with
[GitHub's report form](https://github.com/mustafawiped/terdesk/security/advisories/new), not in a public issue.
Include the version, the server's Ubuntu version and the steps to reproduce.

Only the latest release gets fixes.

Known limits: the SSH password is held in memory in plain form for as long as the connection is open, and an AI key until TerDesk
closes. Secrets are removed from text sent to an AI by file name and by pattern, so one that is written into code in an unusual form can get through.
