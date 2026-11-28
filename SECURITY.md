# Security Policy

## Supported versions

Skein is self-hosted software. Security fixes land on the latest release; run the newest version
you can and keep your hub and host daemons on the same minor release.

## Reporting a vulnerability

Please **do not open a public issue** for a suspected vulnerability.

Use GitHub's private vulnerability reporting on this repository
(**Security → Report a vulnerability**). If that is unavailable, contact the maintainers privately
through the repository's issue tracker by asking for a private channel — do not include exploit
details in the public request.

Please include:

- the affected version and component (hub, CLI/daemon, web portal, installer);
- a description of the impact and the prerequisites;
- reproduction steps or a proof of concept, if you have one;
- any suggested mitigation.

We aim to acknowledge a report within three business days and to agree on a disclosure timeline
with you. Please give us time to ship a fix before publishing details.

## Scope

In scope: authentication and session handling, CSRF and origin checks, host-token and device-code
handling, sealed key grants, tenant isolation, artifact handling, delegation and approval checks,
the installer and updater, and command execution boundaries.

Out of scope: vulnerabilities in third-party agents, MCP servers or skills that a user chooses to
install; misconfiguration of the host machine; and the documented fact that portal access is
equivalent to code execution on joined hosts within the configured policy.

See [docs/SECURITY.md](docs/SECURITY.md) for the threat model and the controls described above.
