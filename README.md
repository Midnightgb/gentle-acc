# gentle-acc

Run [Gentle Shell](https://github.com/Gentleman-Programming) with one of several accounts and rotate to the next one when a provider answers with a rate limit or quota error (429).

Linux only (Ubuntu, Pop!_OS). Requires `gentle-shell` on the `PATH`.

## Install

    ./install.sh

## Use

    gentle-acc list                  accounts and the providers they are signed in to
    gentle-acc add <name>            create an account home, then run `gentle-acc <name>` and `/login`
    gentle-acc <name> [-- args]      launch with that account (args go to gentle-shell)
    gentle-acc rotate a,b,c          set the rotation order (2+ accounts)
    gentle-acc auto [-- args]        launch the first account and switch on 429/quota errors
    gentle-acc rm <name>             move an account home to ~/backups (never deletes)

Each account keeps its own `auth.json` and `mcp-auth.json` under `~/.gentle-shell/homes/<name>`.
Skills, agents, chains, sessions and `mcp.json` are symlinked to the default home.

## Notes

- Credentials never live in this repository; the rotation extension keeps keys in memory only.
- `share/rotate.ts` is the rotation extension, honouring `retry-after`.
