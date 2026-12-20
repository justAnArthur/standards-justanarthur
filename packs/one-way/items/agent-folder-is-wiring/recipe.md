## Done when
The check passes: a biome.json or biome.jsonc of the repo lists just-agents' `agent-folder-is-wiring.grit` plugin from the installed package, what it reports in the agent folders is fixed, and the lint and tests pass. Until the plugin reports errors it warns, so read its warnings as part of done.

## Make what is missing
- Add the plugin from the installed `@justanarthur/just-agents` package to `plugins` in biome.jsonc (the path into `node_modules/@justanarthur/just-agents/` — or into the alias folder the package is installed under — ending in `agent-folder-is-wiring.grit`).
- Fix what it reports: move the logic out of the agent folder into a registry item (a just-agents module, or a package of the org's own), and leave the folder importing and exporting.

## Hand off only when
Moving a piece of logic means choosing between two owners in the registry, a design decision: propose the owner with the reasons.

## Owning layer
The repo's Biome config for the plugin, and the registry for the moved code. The plugin itself belongs to just-agents: don't change it here.

## Forbidden shortcuts
- A second, own wiring lint for the same rule.
- Excluding the agent folders from Biome (`files.includes`, overrides that turn the linter off for them).
- Copying the .grit file into the repo.
- Ignoring the plugin's diagnostics with a suppression comment.

## Don't
- Don't point the plugin at anything but the installed package's file.
