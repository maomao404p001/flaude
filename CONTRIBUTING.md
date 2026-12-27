# Contributing

Pull requests are welcome. These rules make them easy to take.

## One thing per pull request

A pull request does one thing: a phone gesture, a notice, a fix. Do not put several features in one branch. Each is
reviewed and taken on its own, and one that is not taken does not hold the others back.

## Start from the latest main

Branch from `main` as it is now, and bring your branch up to date before you open the pull request. Resolve conflicts
on your side.

## It must work on Windows, macOS and Linux

Flaude runs on all three. A feature that needs one system (tmux, Hyprland, systemd, `/proc`) checks for it first, and
does nothing elsewhere: no error, no empty button, no menu entry that cannot work. The rest of Flaude behaves as before
on the other systems.

## Tests

- New behaviour comes with a test in `test/`.
- A fix comes with a test that fails without the fix.
- `npm test` passes before you open the pull request.

## Words on the page

What the person reads in Flaude is in Traditional Chinese, in plain words. Code comments and commit messages are in
English.

## Commit messages

```
<type>: <what it does, in one line>
```

Types: `feat`, `fix`, `refactor`, `docs`, `test`, `chore`, `perf`, `ci`.
