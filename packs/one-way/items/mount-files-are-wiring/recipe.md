## Done when
The check passes: the repo's biome.json or biome.jsonc lists just-agents' `agent-folder-is-wiring.grit` plugin, what it reports in the agent folders is fixed, and the lint and tests pass.

## Make what is missing
- Add the plugin from the installed `@justanarthur/just-agents` package to `plugins` in biome.jsonc (the path into `node_modules`, ending in `agent-folder-is-wiring.grit`).
- Fix what it reports: move the logic out of the agent folder into a registry item (a just-agents module, or a package of the org's own), and leave the folder importing and exporting.

## Hand off only when
Moving a piece of logic means choosing between two owners in the registry, a design decision: propose the owner with the reasons.

## Owning layer
The repo's Biome config for the plugin, and the registry for the moved code. The plugin itself belongs to just-agents: don't change it here.

## Forbidden shortcuts
- A second, own lint for the same rule.
- Excluding the agent folders from Biome (`files.includes`, overrides that turn the linter off for them).
- Turning the plugin down to a warning, or ignoring its diagnostics with a suppression comment.

## Don't
- Don't copy the .grit file into the repo: list the installed one.
