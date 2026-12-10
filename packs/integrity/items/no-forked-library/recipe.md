## Done when
The check passes: no component in the app's own source carries a name the library exports unless it imports that component from the library and wraps or re-exports it, and the pages that used the local copy render the library's component with the same content and behaviour.

## Make what is missing
- For each finding, open the library's component (its d.ts and `src/` in `node_modules/<lib>`) and compare it with the local copy: props, variants, sizes, states.
- Replace each use of the local copy with the library's component (`import { Button } from '@utegsk/ui'`), mapping the local props to the library's (a local `variant="primary"` to the library's variant of the same look). Then delete the copy.
- Where the app needs a fixed configuration, keep a thin wrapper that imports the library component and sets props (`export const CtaButton = (p) => <Button size="lg" {...p} />`), under a name of its own.
- Where the library lacks something the copy does (a variant, a slot), the fix is in the library: write the proposal for the library (what to add, the copy's code as the reference) and keep the copy only until that release, renamed so it doesn't shadow the library (`LegacyTabs`) and listed in the proposal.

## Stacks
- **Next.js + @utegsk/ui:** import from the package root or its subpaths (`@utegsk/ui/components/button`); for client-heavy parts, `dynamic(() => import('@utegsk/ui/components/accordion').then(m => m.Accordion))` is fine.
- **modo-ui apps:** import from `@justanarthur/modo-ui`; Base UI primitives directly only for what modo-ui doesn't wrap.
- **Monorepo:** the library may be a workspace package; import it by its package name, never by a relative path into its folder.

## Hand off only when
The library has no equivalent of something the copy does and the library's maintainers must add it: hand off the proposal for the library, with the copy as the reference.

## Owning layer
The site's code owns the switch to the library; the UI library (`layer: ui`) owns any missing variant or slot. Don't edit the library inside `node_modules`, and don't change other apps of the repo that don't use the copy.

## Forbidden shortcuts
- Renaming the copy (`Button` to `Btn`, `MyButton`) and keeping it: the fork stays, under a name the check doesn't know.
- Adding an unused `import { Button } from '<lib>'` (or importing only `cn`) to the copy's file so it looks like a wrapper.
- Moving the copy out of `components/ui/` into another folder, or into a file the check skips (`*.stories.tsx`, `examples/`).
- Moving the copy into a block's `variants/` folder under a file of its name, or behind a `dynamic()` loader: a variant and a loader are judged by what they copy and what they load.
- Re-exporting the library's component under the old name while the copy's code stays in use elsewhere under another name.
- Importing a library component the file never renders, so the copy looks like it builds on the library.

## Don't
- Don't restyle the library's component locally with overrides on its class names: use its props and tokens.
- Don't mix the replacement with unrelated refactors of the pages.
