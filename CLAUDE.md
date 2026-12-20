# standards-justanarthur

justAnArthur's own standards: a pack source for [just-standards](https://github.com/justAnArthur/just-standards). The domain's words are in [GLOSSARY.md](GLOSSARY.md); how a pack is written is in just-standards' `packs/README.md`.

## Commands

```bash
bun install
```

```bash
bun run check
```

```bash
bun test ./packs
```

There is no build. To try the packs, list this folder as a pack source in a just-standards workspace (`packs.yml`: `- { id: justanarthur, path: <this folder> }`) and run `standards validate`.

## Layout

```text
standards.yml              sdk: the SDK major the checks are written against
packs/payload-www/         org Payload sites built with @justanarthur/payload-www; payload-www.ts holds the org constants
packs/repo-standard/       the repo house style; SKILL.md, references/, scripts/ and assets/ are the repo-standard skill
packs/ai-ready/            agent conventions: design system, brand folder, content source, sites map
packs/brand-media/         og:video
packs/stack/               what apps are built with; stack.ts reads every package.json in a repo, items judge each app
packs/integrity/           root-cause fixes: workaround code a repo must not merge; integrity.ts reads code token by token
packs/structure/           where code lives: house structure rules from justAnArthur's rewrites
packs/one-way/             one way per job: one release version, agent folders as wiring
```

## Rules

- Checks import only `just-standards/sdk` and their own pack's files: just-standards' `standards validate` fails anything else.
- Pack ids must not collide with just-standards' built-in packs.
- Bump a pack's `version` and add a `changelog` entry when an item changes.
