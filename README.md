# standards-justanarthur

justAnArthur's own standards, as a pack source for [just-standards](https://github.com/justAnArthur/just-standards). The generic packs (SEO, security, accessibility, EU consumer law, Payload, Next.js, repo basics…) ship with just-standards. These are the house rules on top of them.

| Pack | What it holds |
|---|---|
| `payload-www` | Org Payload sites are composed with `@justanarthur/payload-www`: public API only, a current toolkit, the org plugins, theme tokens, a CMS 404, the generated import map |
| `repo-standard` | The repo house style: a rendered banner and topics from the house vocabulary; its fixer is the `repo-standard` skill |
| `ai-ready` | Agent conventions: the design system written down, a brand folder with a README, where content comes from, which folder is which site |
| `brand-media` | An og:video loop for link previews, made from the brand assets |
| `stack` | What apps are built with: Bun (install, run, test, lint, fmt), strict TypeScript, Next.js + React or Preact on Bun, UnoCSS, modo-ui + Base UI, Tauri 2, Drizzle, Vercel Blob, Better Auth, Resend, next-intl, zod-validated env, Vercel Observability |
| `integrity` | Root-cause fixes, so a workaround can't merge unnoticed: no local fork of the org's component library, no check silenced without a reason, no `as any`, overrides within their parents' major, secrets that fail when missing, verified TLS, migrations that throw instead of skipping and carry no site copy, no rate limit in one serverless instance's memory, previews apart from production's storage and database |
| `structure` | Where code lives, from justAnArthur's own rewrites: constants beside the code that owns them, not in a `constants.ts` dump |
| `one-way` | One way per job: one release version for every package of a repo, and an agent's folder kept as wiring by just-agents' Biome plugin; the rest of the principle is a reviewer's call |

## Use it

In a just-standards workspace, add it to `packs.yml`:

```yaml
- id: justanarthur
  git: https://github.com/justAnArthur/standards-justanarthur.git
```

Then run `standards packs sync`, and adopt the packs in a business (`packs: [payload-www, repo-standard]`).

## Develop

Checks import only `just-standards/sdk` (see just-standards' `packs/README.md`). For types and tests, link a just-standards checkout:

```bash
bun install
```

```bash
bun test ./packs
```

When just-standards loads this source, it links `node_modules/just-standards` to itself, so the checks run against the engine's SDK.

## The repo-standard pack

A [Claude Code](https://claude.com/claude-code) skill that brings a GitHub repo up to one standard: a README written from the code, a banner, Mermaid diagrams where the code has structure, description, topics, homepage, license, `.gitignore`, and archive state. It plans first and changes nothing on GitHub until you add `--apply`.

Built while auditing the 107 repos on this account, and the rules come from that run: coursework kept in its original language under an English summary, no license on code other people wrote, secrets reported and never printed.

### Install

```bash
git clone https://github.com/justAnArthur/standards-justanarthur ~/Projects/justanarthur/standards-justanarthur
```

```bash
ln -s ~/Projects/just-standards/packs/repo ~/.claude/skills/repo-standard
```

```bash
bun install --cwd ~/Projects/justanarthur/standards-justanarthur/packs/repo-standard/scripts
```

Requirements:

- `gh`, logged in with the `repo` scope (`gh auth status`)
- `git` and Node 18+
- `rsvg-convert` to preview banners as PNG (`brew install librsvg`)
- network access for `bunx @mermaid-js/mermaid-cli`, which checks that diagrams parse
- optional: `gitleaks`, for scanning history for secrets

Then make it yours: edit the **Configuration** table at the top of [`packs/repo-standard/SKILL.md`](packs/repo-standard/SKILL.md) (owner, your git author names, licenses, university topic), and the copyright holder in [`packs/repo-standard/assets/licenses/MIT.txt`](packs/repo-standard/assets/licenses/MIT.txt).

### Use

In Claude Code:

```text
/repo-standard my-repo                          audit and plan; changes nothing
/repo-standard my-repo --apply                  write README, banner, metadata, license; push; archive if the tier says so
/repo-standard my-repo --tier portfolio --apply pick the tier yourself
```

Plain requests work too: "standardize my-repo", "run the repo standard over all my coursework repos". For many repos, the skill works in batches and finishes one repo for you to check before doing the rest.

The two scripts also work without Claude:

```bash
# what's missing in one repo, as JSON
bash ~/.claude/skills/repo-standard/scripts/audit.sh owner/repo | jq .gaps

# render a banner from a spec (fields documented at the top of banner.mjs)
node ~/.claude/skills/repo-standard/scripts/banner.mjs references/banner-examples/flagship-modo.json banner.svg
```

### Tiers

| tier | for | gets |
|---|---|---|
| `flagship` | public, maintained | banner, full README with diagrams, description, 3–8 topics, homepage, MIT license, `.gitignore` |
| `portfolio` | public, finished: coursework, hackathons, thesis, hiring challenges | banner, portfolio README with results, CC BY-NC-ND 4.0 license, then archived |
| `private` | private, still used | short README, description |
| `notes` | study notes, vaults | one-paragraph README, description, then archived |
| `fork` | forks | a description saying what the fork is for; code untouched |
| `skip` | anything you exclude | nothing |

### How it works

```mermaid
flowchart LR
  A[audit.sh: metadata and gaps] --> B[Read the code]
  B --> C{Tier}
  C --> D[README from a template]
  D --> E[Banner and diagrams]
  E --> F[Description, topics, homepage]
  F --> G[License and .gitignore]
  G --> H{Release workflow on push?}
  H -->|no| I[Push to main]
  H -->|yes| J[Pull request]
  I --> K[Archive if the tier says so]
  J --> K
```

Every claim in a README has to come from the code or the existing docs. When the code does something other than what the title promises, the README says what the code does.

### What it won't do

Without your confirmation for that exact repo, it never deletes a repo, changes visibility, force-pushes, rewrites history, closes or merges PRs, or touches a fork's code. It never prints secret values; it untracks them and tells you what to rotate. It adds no license where other people wrote the code.

### Structure

```text
packs/repo-standard/SKILL.md                      configuration, tiers, procedure, guardrails
packs/repo-standard/references/readme.md          README templates per tier
packs/repo-standard/references/visuals.md         banner, diagram, screenshot and badge rules
packs/repo-standard/references/topics.md          topic vocabulary and course codes
packs/repo-standard/references/banner-examples/   two complete banner specs
packs/repo-standard/scripts/audit.sh              one-repo audit → JSON with gaps
packs/repo-standard/scripts/banner.mjs            banner renderer: outlined Inter / Geist Mono, light and dark in one SVG
packs/repo-standard/assets/licenses/              MIT and CC BY-NC-ND 4.0 texts
packs/repo-standard/assets/fonts/                 Inter and Geist Mono, with their OFL license files
```

## License

[MIT](LICENSE). The fonts in `packs/repo-standard/assets/fonts` are under the SIL Open Font License (license files next to them). `packs/repo-standard/assets/licenses/CC-BY-NC-ND-4.0.txt` is Creative Commons' legal code, shipped for the portfolio tier.
