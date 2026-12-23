# Security policy

## Supported versions

Only the [latest release](https://github.com/vishal6042/smartthings-sound-mcp/releases/latest) gets security fixes. Fixes come as a new release.

## Report a vulnerability

Please don't open a public issue for a security problem. Report it privately:

1. Open the [security page](https://github.com/vishal6042/smartthings-sound-mcp/security) of this repository.
2. Choose **Report a vulnerability**.
3. Describe what can go wrong, how to make it happen, and which version you use.

Never include a SmartThings token or anything from `signin/data`, not even if it has expired. If a token has leaked, delete it first at https://account.smartthings.com/tokens.

Only you and the maintainer can see the report. Once a fix is released, the problem is published as a security advisory, and you are credited if you want to be.

## What counts

These are the promises the server makes, so breaking one of them is a security problem:

- The SmartThings token is sent only to SmartThings, and never appears in an answer, a message or a log.
- Only the chosen speaker can be controlled, and no other SmartThings device.
- Nothing goes above the volume limit without a person's approval.
- Text from an AI app, a web address or a song title can't run commands on your PC.

These are known limits, not vulnerabilities:

- Any program or person that can read `token.txt` can use the token until it expires.
- Any program or person that can read `signin/data` can control your SmartThings devices until you remove the login's access in SmartThings.
- Anything that can edit `config.json` can change the speaker and the volume limit.
- The volume limit covers only this server, not the Samsung app or the remote.
