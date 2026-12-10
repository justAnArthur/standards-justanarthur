import { expect, test } from 'bun:test'
import { nextApp, runner } from '../../fixture.ts'
import check from './check.ts'

const run = runner(check)

/** @utegsk/ui as installed: its package.json points `exports['.'].types` at a d.ts that re-exports each component folder. */
const library = {
  'node_modules/@utegsk/ui/package.json': JSON.stringify({
    name: '@utegsk/ui',
    version: '3.1.0',
    types: 'dist/index.d.ts',
    exports: { '.': { types: './dist/index.d.ts', import: './dist/index.js' }, './components/*': { types: './dist/components/*/index.d.ts' } },
  }),
  'node_modules/@utegsk/ui/dist/index.d.ts': [
    "export { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from './components/accordion';",
    "export type { AccordionProps } from './components/accordion';",
    "export { Button, ButtonNative, buttonVariants } from './components/button';",
    "export { PageSection, SectionHeader } from './blocks/page-section';",
    "export { cn } from './lib/cn';",
    "export * from './components/badge';",
    "export * from './components/tabs';",
    "export { Table, TableBody, TableRow } from './components/data/table';",
    "export * from './components/link';",
  ].join('\n'),
  'node_modules/@utegsk/ui/dist/components/badge/index.d.ts': "export { Badge, badgeVariants } from './badge';\nexport type { BadgeProps } from './badge';\n",
  'node_modules/@utegsk/ui/dist/components/tabs/index.d.ts':
    'export declare const Tabs: any;\nexport declare function TabsList(): any;\nexport type TabsProps = { value?: string; defaultValue?: string; onValueChange?: (value: string) => void };\n',
  'node_modules/@utegsk/ui/dist/components/link/index.d.ts':
    "export interface LinkProps { href: string; variant?: 'inline' | 'standalone'; underline?: 'hover' | 'always'; external?: boolean }\nexport declare function Link(props: LinkProps): any;\n",
}

const site = (files: Record<string, string>) => ({
  '.gitignore': 'node_modules/\n.next/\n',
  'package.json': nextApp({ dependencies: { '@utegsk/ui': '^3.1.0' } }),
  ...library,
  ...files,
})

test('wrappers, lazy re-exports, a block config and a section built from the library pass', async () => {
  const outcome = await run(
    site({
      'src/components/site/lazy.client.tsx': [
        "'use client'",
        "import dynamic from 'next/dynamic'",
        "export const Accordion = dynamic(() => import('@utegsk/ui/components/accordion').then((m) => m.Accordion))",
        "export const Badge = dynamic(() => import('@utegsk/ui/components/badge').then((m) => m.Badge))",
      ].join('\n'),
      'src/components/cta.tsx': [
        "import { Button as UiButton, type ButtonProps } from '@utegsk/ui'",
        'export function Button(props: ButtonProps) {',
        '  return <UiButton size="lg" {...props} />',
        '}',
      ].join('\n'),
      'src/blocks/index.ts': "import type { Block } from 'payload'\nexport const Table: Block = { slug: 'table', fields: [] }\n",
      'src/blocks/components/company/Table.tsx': [
        "import { PageSection, SectionHeader } from '@utegsk/ui'",
        'export function Table({ title }: { title: string }) {',
        '  return <PageSection><SectionHeader title={title} /></PageSection>',
        '}',
      ].join('\n'),
      'src/components/site/index.ts': "export { Badge as Chip } from '@utegsk/ui'\nexport const SITE_NAME = 'UTEG'\n",
    }),
  )
  expect(outcome.state).toBe('pass')
  expect(outcome.evidence).toBe("no local component shadows the library's (@utegsk/ui: 15 components from node_modules/@utegsk/ui/dist/index.d.ts)")
})

test('a shadcn-style copy of Button and Tabs fails, naming each file and line', async () => {
  const outcome = await run(
    site({
      'src/components/ui/button.tsx': [
        "import * as React from 'react'",
        "import { cva } from 'class-variance-authority'",
        "const buttonVariants = cva('inline-flex items-center rounded-md', { variants: { size: { lg: 'h-11' } } })",
        '',
        'export const Button = React.forwardRef<HTMLButtonElement, React.ButtonHTMLAttributes<HTMLButtonElement>>((props, ref) => (',
        '  <button ref={ref} className={buttonVariants({ size: "lg" })} {...props} />',
        '))',
      ].join('\n'),
      'src/components/ui/tabs.tsx': [
        "import * as TabsPrimitive from '@radix-ui/react-tabs'",
        'const Tabs = TabsPrimitive.Root',
        'function TabsList(props: TabsPrimitive.TabsListProps) {',
        '  return <TabsPrimitive.List className="flex gap-2" {...props} />',
        '}',
        'export { Tabs, TabsList }',
      ].join('\n'),
    }),
  )
  expect(outcome).toEqual({
    state: 'fail',
    evidence:
      "3 components forked from the library instead of imported: src/components/ui/button.tsx:5 defines Button without using the library's components, though @utegsk/ui exports Button; src/components/ui/tabs.tsx:2 defines Tabs without using the library's components, though @utegsk/ui exports Tabs; src/components/ui/tabs.tsx:3 defines TabsList without using the library's components, though @utegsk/ui exports TabsList",
  })
})

test("junk: a fork that imports only the library's cn helper, or sits in ui/ beside a real import, still fails", async () => {
  const outcome = await run(
    site({
      'src/components/Badge.tsx':
        "import { cn } from '@utegsk/ui'\nexport function Badge({ className }: { className?: string }) {\n  return <span className={cn('rounded px-2', className)} />\n}\n",
      'src/components/ui/accordion.tsx':
        "import { Button } from '@utegsk/ui'\nexport const Accordion = ({ title }: { title: string }) => <details><summary><Button>{title}</Button></summary></details>\n",
    }),
  )
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain("src/components/Badge.tsx:2 defines Badge using only @utegsk/ui's cn, none of its components")
  expect(outcome.evidence).toContain('src/components/ui/accordion.tsx:2 defines Accordion in a primitives folder')
})

test('an app without one of the org libraries is not applicable', async () => {
  const outcome = await run({ 'package.json': nextApp(), 'src/components/Button.tsx': 'export function Button() { return <button /> }\n' })
  expect(outcome.state).toBe('na')
})

test('a library that is not installed is an error, not a pass', async () => {
  const outcome = await run({ 'package.json': nextApp({ dependencies: { '@justanarthur/modo-ui': '^1.0.0' } }), 'src/a.tsx': 'export const A = () => null\n' })
  expect(outcome.state).toBe('error')
  expect(outcome.evidence).toContain("can't read the exports of @justanarthur/modo-ui (www)")
})

test('a library that is a workspace package of the same repo is read from its source', async () => {
  const outcome = await run({
    'package.json': JSON.stringify({ name: 'mono', private: true, workspaces: ['apps/*', 'packages/*'] }),
    'packages/ui/package.json': JSON.stringify({ name: '@justanarthur/modo-ui', exports: { '.': { source: './src/index.ts' } } }),
    'packages/ui/src/index.ts': "export { SegmentedControl } from './segmented-control'\n",
    'packages/ui/src/segmented-control.tsx': 'export function SegmentedControl() { return null }\n',
    'apps/web/package.json': nextApp({ name: 'web', dependencies: { '@justanarthur/modo-ui': 'workspace:*' } }),
    'apps/web/src/filters.tsx':
      'export function SegmentedControl({ options }: { options: string[] }) {\n  return <div role="radiogroup">{options.length}</div>\n}\n',
  })
  expect(outcome.evidence).toBe(
    "1 component forked from the library instead of imported: apps/web/src/filters.tsx:1 defines SegmentedControl without using the library's components, though @justanarthur/modo-ui exports SegmentedControl",
  )
})

test('junk: an unused import of a library component next to a fork does not make it a wrapper', async () => {
  const outcome = await run(
    site({
      'src/components/Card.tsx':
        'import { PageSection } from \'@utegsk/ui\'\nexport function Badge({ label }: { label: string }) {\n  return <span className="rounded px-2">{label}</span>\n}\n',
      'src/components/Button.tsx':
        'import { Button as UiButton } from \'@utegsk/ui\'\nexport function Button(props: { label: string }) {\n  return <button className="btn">{props.label}</button>\n}\n',
    }),
  )
  expect(outcome.evidence).toContain("src/components/Button.tsx:2 defines Button without using the library's components")
  expect(outcome.evidence).toContain("src/components/Card.tsx:2 defines Badge without using the library's components")
})

test("the site's own Link passes, unless it copies the library's props", async () => {
  const own = await run(
    site({
      'src/components/site/Link.tsx':
        "import NextLink from 'next/link'\nexport function Link({ href, children }: { href: string; children: React.ReactNode }) {\n  return <NextLink href={href}>{children}</NextLink>\n}\n",
    }),
  )
  expect(own.state).toBe('pass')
  const copy = await run(
    site({
      'src/components/site/Link.tsx':
        "export function Link({ href, variant = 'inline', underline = 'hover' }: { href: string; variant?: string; underline?: string }) {\n  return <a href={href} data-variant={variant} data-underline={underline} />\n}\n",
    }),
  )
  expect(copy.evidence).toContain("src/components/site/Link.tsx:1 defines Link without using the library's components, though @utegsk/ui exports Link")
})

test('a library installed only above the repository root is not read', async () => {
  const { rm } = await import('node:fs/promises')
  const { contextOf, gitRepo } = await import('just-standards/sdk/testing/repo')
  const outer = await gitRepo({
    ...library,
    'inner/package.json': nextApp({ dependencies: { '@utegsk/ui': '^3.1.0' } }),
    'inner/src/a.tsx': 'export const A = () => null\n',
  })
  for (const args of [
    ['init', '-q'],
    ['add', '.'],
  ])
    Bun.spawnSync(['git', ...args], { cwd: `${outer}/inner` })
  const outcome = await check(contextOf({ path: `${outer}/inner` }))
  await rm(outer, { recursive: true, force: true })
  expect(outcome.state).toBe('error')
})

test('imports without semicolons are read one statement at a time', async () => {
  // No semicolons: a clause that ran on to the library import took the lines before it, and their text became a regex.
  const outcome = await run(
    site({
      'src/components/cta.tsx': [
        "import dynamic from 'next/dynamic' // loaded lazily (see the docs)",
        "import { cn } from '@/lib/cn'",
        "import { Button as UiButton } from '@utegsk/ui'",
        'export function Button({ className }: { className?: string }) {',
        '  return <UiButton className={cn(className)} />',
        '}',
      ].join('\n'),
    }),
  )
  expect(outcome.state).toBe('pass')
})

test('a section built from one org library passes though the other library exports its name', async () => {
  const outcome = await run({
    ...site({
      'src/blocks/components/company/Table.tsx': [
        "import { PageSection } from '@utegsk/ui'",
        'export function Table({ rows }: { rows: string[] }) {',
        '  return <PageSection><table>{rows.map(r => <tr key={r}><td>{r}</td></tr>)}</table></PageSection>',
        '}',
      ].join('\n'),
    }),
    'package.json': nextApp({ dependencies: { '@utegsk/ui': '^3.1.0', '@justanarthur/modo-ui': '^1.0.0' } }),
    'node_modules/@justanarthur/modo-ui/package.json': JSON.stringify({ name: '@justanarthur/modo-ui', version: '1.0.0', types: 'dist/index.d.ts' }),
    'node_modules/@justanarthur/modo-ui/dist/index.d.ts': 'export declare function Table(): any;\nexport declare function Button(): any;\n',
  })
  expect(outcome.state).toBe('pass')
})

test("junk: a copy of one library's component that only imports helpers from the other still fails", async () => {
  const outcome = await run({
    ...site({
      'src/components/button.tsx': ["import { cn } from '@utegsk/ui'", 'export function Button() {', '  return <button className={cn("b")} />', '}'].join('\n'),
    }),
    'package.json': nextApp({ dependencies: { '@utegsk/ui': '^3.1.0', '@justanarthur/modo-ui': '^1.0.0' } }),
    'node_modules/@justanarthur/modo-ui/package.json': JSON.stringify({ name: '@justanarthur/modo-ui', version: '1.0.0', types: 'dist/index.d.ts' }),
    'node_modules/@justanarthur/modo-ui/dist/index.d.ts': 'export declare function Table(): any;\nexport declare function Button(): any;\n',
  })
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('src/components/button.tsx:2 defines Button')
})

test("junk: a copy of one library's component beside another library's section fails when it copies its props", async () => {
  const outcome = await run({
    ...site({
      'src/components/actions.tsx': [
        "import { PageSection } from '@utegsk/ui'",
        "export function Pill({ variant, size, loading }: { variant?: 'solid'; size?: 'sm'; loading?: boolean }) {",
        '  return <PageSection><button data-variant={variant} data-size={size} disabled={loading} /></PageSection>',
        '}',
      ].join('\n'),
    }),
    'package.json': nextApp({ dependencies: { '@utegsk/ui': '^3.1.0', '@justanarthur/modo-ui': '^1.0.0' } }),
    'node_modules/@justanarthur/modo-ui/package.json': JSON.stringify({ name: '@justanarthur/modo-ui', version: '1.0.0', types: 'dist/index.d.ts' }),
    'node_modules/@justanarthur/modo-ui/dist/index.d.ts':
      "export interface PillProps { variant?: 'solid'; size?: 'sm' | 'lg'; loading?: boolean }\nexport declare function Pill(props: PillProps): any;\n",
  })
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('though @justanarthur/modo-ui exports Pill')
})

test("junk: a copy of the other library's component wrapped in this library's section fails, though both export its name", async () => {
  const outcome = await run({
    ...site({
      'src/blocks/components/company/Table.tsx': [
        "import { PageSection } from '@utegsk/ui'",
        "export function Table({ rows, density, striped }: { rows: string[]; density?: 'compact'; striped?: boolean }) {",
        '  return <PageSection><table data-density={density} data-striped={striped}>{rows.map(r => <tr key={r}><td>{r}</td></tr>)}</table></PageSection>',
        '}',
      ].join('\n'),
    }),
    'package.json': nextApp({ dependencies: { '@utegsk/ui': '^3.1.0', '@justanarthur/modo-ui': '^1.0.0' } }),
    'node_modules/@justanarthur/modo-ui/package.json': JSON.stringify({ name: '@justanarthur/modo-ui', version: '1.0.0', types: 'dist/index.d.ts' }),
    'node_modules/@justanarthur/modo-ui/dist/index.d.ts':
      "export interface TableProps { rows: string[]; density?: 'compact' | 'roomy'; striped?: boolean }\nexport declare function Table(props: TableProps): any;\n",
  })
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain(
    "defines Table with @utegsk/ui's components but a copy of @justanarthur/modo-ui's, though @justanarthur/modo-ui exports Table",
  )
})

test("a wrapper of one library's component passes though the other library exports its name, in ui/ or with shared props", async () => {
  const outcome = await run({
    ...site({
      'src/components/ui/button.tsx': [
        "import { Button as UiButton } from '@utegsk/ui'",
        "export function Button({ variant, size }: { variant?: 'solid'; size?: 'sm' }) {",
        '  return <UiButton variant={variant} size={size} />',
        '}',
      ].join('\n'),
      'src/components/link.tsx': [
        "import * as Ui from '@utegsk/ui'",
        'export function Link({ href, variant, external }: { href: string; variant?: string; external?: boolean }) {',
        '  return <Ui.Link href={href} variant={variant} external={external} />',
        '}',
      ].join('\n'),
    }),
    'package.json': nextApp({ dependencies: { '@utegsk/ui': '^3.1.0', '@justanarthur/modo-ui': '^1.0.0' } }),
    'node_modules/@justanarthur/modo-ui/package.json': JSON.stringify({ name: '@justanarthur/modo-ui', version: '1.0.0', types: 'dist/index.d.ts' }),
    'node_modules/@justanarthur/modo-ui/dist/index.d.ts':
      "export interface ButtonProps { variant?: 'solid'; size?: 'sm' }\nexport declare function Button(props: ButtonProps): any;\nexport interface LinkProps { href: string; variant?: 'inline'; external?: boolean }\nexport declare function Link(props: LinkProps): any;\n",
  })
  expect(outcome.state).toBe('pass')
})

test("junk: a namespace named only in a string or a comment doesn't make a primitive a wrapper", async () => {
  const outcome = await run(
    site({
      'src/components/ui/button.tsx': [
        "import * as Ui from '@utegsk/ui'",
        '// unlike Ui.Button, this one is ours',
        "export const label = 'Ui.Button'",
        'export function Button() {',
        '  return <Ui.PageSection><button /></Ui.PageSection>',
        '}',
      ].join('\n'),
    }),
  )
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('src/components/ui/button.tsx:4 defines Button in a primitives folder')
})

test('an import written in a comment is no import', async () => {
  const outcome = await run(
    site({
      'src/components/cta.tsx': [
        '// import Button wrapper from',
        "import { Button as UiButton } from '@utegsk/ui'",
        'export function Button() {',
        '  return <UiButton />',
        '}',
      ].join('\n'),
    }),
  )
  expect(outcome.state).toBe('pass')
})

/** A Payload block's config: what makes its folder a block's, and its `variants/` the editor's choices. */
const blockConfig = (slug: string) => `import type { Block } from 'payload'\nexport const Config: Block = { slug: '${slug}', fields: [] }\n`

test('CMS variants named after their file and blocks that only pick a variant pass', async () => {
  const outcome = await run(
    site({
      'src/blocks/hero/config.ts': blockConfig('hero'),
      'src/blocks/stats/config.ts': "import type { Block } from 'payload'\nexport default { slug: 'stats', fields: [] } satisfies Block\n",
      'src/blocks/tabs/config.ts': blockConfig('tabs'),
      'src/blocks/hero/variants/badge.tsx': [
        "import { BlockSection } from '@/shared/BlockSection'",
        'export function Badge({ appearance, media }: { appearance: string; media: unknown }) {',
        '  return <BlockSection appearance={appearance}><img alt="" src={String(media)} /></BlockSection>',
        '}',
      ].join('\n'),
      'src/blocks/stats/variants/table-row.tsx':
        'export function TableRow({ label, value }: { label: string; value: number }) {\n  return <div className="flex justify-between"><span>{label}</span><span>{value}</span></div>\n}\n',
      'src/blocks/tabs/tabs.block.tsx': [
        "import { Pills } from './variants/pills'",
        "import { Sidebar } from './variants/sidebar'",
        'const VARIANTS = { pills: Pills, sidebar: Sidebar }',
        'export default function Tabs(props: { variant: keyof typeof VARIANTS; items: string[] }) {',
        '  const Variant = VARIANTS[props.variant] ?? Sidebar',
        '  return <Variant {...props} />',
        '}',
      ].join('\n'),
    }),
  )
  expect(outcome.state).toBe('pass')
})

test("junk: a variant that copies the library's props or draws its element, or a part not named after its file, still fails", async () => {
  const outcome = await run(
    site({
      'src/blocks/specs/config.ts': blockConfig('specs'),
      'src/blocks/co2/config.ts': blockConfig('co2'),
      'src/blocks/quotes/config.ts': blockConfig('quotes'),
      'src/blocks/specs/variants/tabs.tsx': [
        'export function Tabs({ value, defaultValue, onValueChange, items }: { value?: string; defaultValue?: string; onValueChange?: (v: string) => void; items: string[] }) {',
        '  return <div role="tablist" data-value={value ?? defaultValue}>{items.map(i => <button key={i} onClick={() => onValueChange?.(i)}>{i}</button>)}</div>',
        '}',
      ].join('\n'),
      'src/blocks/co2/variants/table.tsx':
        'export function Table({ rows }: { rows: string[] }) {\n  return <table><tbody>{rows.map(r => <tr key={r}><td>{r}</td></tr>)}</tbody></table>\n}\n',
      'src/blocks/quotes/variants/parts.tsx':
        'export function Badge({ label }: { label: string }) {\n  return <span className="rounded-full px-2">{label}</span>\n}\n',
    }),
  )
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain("src/blocks/specs/variants/tabs.tsx:1 defines Tabs without using the library's components")
  expect(outcome.evidence).toContain("src/blocks/co2/variants/table.tsx:1 defines Table without using the library's components")
  expect(outcome.evidence).toContain("src/blocks/quotes/variants/parts.tsx:1 defines Badge without using the library's components")
})

test('a lazy loader is judged by the component it loads: one built on the library passes', async () => {
  const outcome = await run(
    site({
      'src/components/Tabs.lazy.tsx':
        "'use client'\nimport dynamic from 'next/dynamic'\nexport const Tabs = dynamic(() => import('./Tabs').then((mod) => mod.Tabs))\n",
      'src/components/Tabs.tsx':
        "'use client'\nimport { Tabs as UiTabs } from '@utegsk/ui'\nexport function Tabs({ labels }: { labels: string[] }) {\n  return <UiTabs>{labels.join()}</UiTabs>\n}\n",
      'src/components/LazySectionHeader.tsx': [
        'type Props = { title: string }',
        'export async function SectionHeader(props: Props) {',
        "  const { SectionHeader: Render } = await import('./SectionHeader')",
        '  return <Render {...props} />',
        '}',
      ].join('\n'),
      'src/components/SectionHeader.tsx': [
        "import { PageSection } from '@utegsk/ui'",
        'export function SectionHeader({ title }: { title: string }) {',
        '  return <PageSection><h2>{title}</h2></PageSection>',
        '}',
      ].join('\n'),
    }),
  )
  expect(outcome.state).toBe('pass')
})

test('junk: a lazy loader of a fork fails with it', async () => {
  const outcome = await run(
    site({
      'src/components/Badge.lazy.tsx': "import dynamic from 'next/dynamic'\nexport const Badge = dynamic(() => import('./Badge').then((m) => m.Badge))\n",
      'src/components/Badge.tsx': 'export function Badge({ label }: { label: string }) {\n  return <span className="rounded px-2">{label}</span>\n}\n',
    }),
  )
  expect(outcome.evidence).toBe(
    "2 components forked from the library instead of imported: src/components/Badge.lazy.tsx:2 defines Badge by loading src/components/Badge.tsx:1, which defines it without using the library's components, though @utegsk/ui exports Badge; src/components/Badge.tsx:1 defines Badge without using the library's components, though @utegsk/ui exports Badge",
  )
})

/** The fixture library with overlays: Dialog and its parts, an imperative Modal whose props are a union, and a Drawer. */
const overlays = {
  'node_modules/@utegsk/ui/dist/index.d.ts': `${library['node_modules/@utegsk/ui/dist/index.d.ts']}\nexport * from './components/overlays';\n`,
  'node_modules/@utegsk/ui/dist/components/overlays/index.d.ts': [
    'export declare function Dialog(): any;',
    'export declare function DialogContent(): any;',
    'export declare function DialogTitle(): any;',
    'type SubmitModalProps = { onSubmit: () => void; submitLabel: string };',
    'type ComponentModalProps = { component: unknown };',
    'export type ModalProps = SubmitModalProps | ComponentModalProps;',
    'type ModalContextProps = { open: boolean; onOpenChange: (open: boolean) => void; title: string };',
    'export declare function Modal(props: ModalProps): any;',
    "export interface DrawerProps { side?: 'start' | 'end'; open?: boolean; onOpenChange?: (open: boolean) => void }",
    'export declare function Drawer(props: DrawerProps): any;',
  ].join('\n'),
}

test("a primitive made of one library component's parts passes, though the library has an unrelated component of its name", async () => {
  const outcome = await run(
    site({
      ...overlays,
      'src/shared/ui/Modal.tsx': [
        "import { Dialog, DialogContent, DialogTitle } from '@utegsk/ui'",
        'export function Modal({ open, onOpenChange, title, children }: { open: boolean; onOpenChange: (o: boolean) => void; title: string; children: React.ReactNode }) {',
        '  return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent><DialogTitle>{title}</DialogTitle>{children}</DialogContent></Dialog>',
        '}',
      ].join('\n'),
    }),
  )
  expect(outcome.state).toBe('pass')
})

test("junk: a primitive of a library component's parts that copies the same-named component's props still fails", async () => {
  const outcome = await run(
    site({
      ...overlays,
      'src/shared/ui/Drawer.tsx': [
        "import { Dialog, DialogContent } from '@utegsk/ui'",
        "export function Drawer({ side = 'end', open, onOpenChange }: { side?: 'start' | 'end'; open?: boolean; onOpenChange?: (o: boolean) => void }) {",
        '  return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent data-side={side} /></Dialog>',
        '}',
      ].join('\n'),
    }),
  )
  expect(outcome.evidence).toBe(
    '1 component forked from the library instead of imported: src/shared/ui/Drawer.tsx:2 defines Drawer in a primitives folder, though @utegsk/ui exports Drawer',
  )
})

/** Both libraries: @utegsk/ui with a form's parts, modo-ui with its Field; `covers` lists the libraries @utegsk/ui declares it is built on. */
const twoLibraries = (covers: boolean) => ({
  'package.json': nextApp({ dependencies: { '@utegsk/ui': '^3.1.0', '@justanarthur/modo-ui': '^3.2.2' } }),
  'node_modules/@utegsk/ui/package.json': JSON.stringify({
    ...JSON.parse(library['node_modules/@utegsk/ui/package.json']),
    ...(covers && { peerDependencies: { '@justanarthur/modo-ui': '^3.2.2', react: '19' } }),
  }),
  'node_modules/@utegsk/ui/dist/index.d.ts': `${library['node_modules/@utegsk/ui/dist/index.d.ts']}\nexport { Form, FormItem, FormLabel, FormControl } from './components/form';\n`,
  'node_modules/@utegsk/ui/dist/components/form/index.d.ts':
    'export declare function Form(): any;\nexport declare function FormItem(): any;\nexport declare function FormLabel(): any;\nexport declare function FormControl(): any;\n',
  'node_modules/@justanarthur/modo-ui/package.json': JSON.stringify({ name: '@justanarthur/modo-ui', version: '3.2.2', types: 'dist/index.d.ts' }),
  'node_modules/@justanarthur/modo-ui/dist/index.d.ts':
    'export interface FieldProps { invalid?: boolean; disabled?: boolean; required?: boolean; name?: string }\nexport declare function Field(props: FieldProps): any;\n',
})

const field = [
  "import { FormControl, FormItem, FormLabel } from '@utegsk/ui'",
  'export function Field({ label, required, children }: { label: string; required?: boolean; children: React.ReactNode }) {',
  '  return <FormItem><FormLabel>{label}{required && " *"}</FormLabel><FormControl>{children}</FormControl></FormItem>',
  '}',
].join('\n')

test('a component built on a library that is built on another counts as built on that one too', async () => {
  const outcome = await run({ ...site({ 'src/shared/ui/field.tsx': field }), ...twoLibraries(true) })
  expect(outcome.state).toBe('pass')
})

test("junk: without that dependency, or copying the other library's props, the same field still fails", async () => {
  const uncovered = await run({ ...site({ 'src/shared/ui/field.tsx': field }), ...twoLibraries(false) })
  expect(uncovered.state).toBe('fail')
  expect(uncovered.evidence).toContain('src/shared/ui/field.tsx:2 defines Field')
  const copy = await run({
    ...site({
      'src/shared/ui/field.tsx': field
        .replace('{ label, required, children }', '{ label, required, invalid, disabled, children }')
        .replace('required?: boolean;', 'required?: boolean; invalid?: boolean; disabled?: boolean;'),
    }),
    ...twoLibraries(true),
  })
  expect(copy.evidence).toContain(
    "src/shared/ui/field.tsx:2 defines Field with @utegsk/ui's components but a copy of @justanarthur/modo-ui's, though @justanarthur/modo-ui exports Field",
  )
})

test("a copy that uses only the library's variants function says so", async () => {
  const outcome = await run(
    site({
      'src/shared/ui/Badge.tsx': [
        "import { badgeVariants } from '@utegsk/ui/components/badge'",
        'export function Badge({ children }: { children: React.ReactNode }) {',
        "  return <span className={badgeVariants({ size: 'compact' })}>{children}</span>",
        '}',
      ].join('\n'),
    }),
  )
  expect(outcome.evidence).toBe(
    "1 component forked from the library instead of imported: src/shared/ui/Badge.tsx:2 defines Badge using only @utegsk/ui's badgeVariants, none of its components, though @utegsk/ui exports Badge",
  )
})

test("junk: a copy of modo-ui's Table wrapped in @utegsk/ui's section fails though @utegsk/ui is built on modo-ui", async () => {
  const outcome = await run({
    ...site({
      'src/blocks/components/company/Table.tsx': [
        "import { PageSection } from '@utegsk/ui'",
        "export function Table({ rows, density, striped }: { rows: string[]; density?: 'compact'; striped?: boolean }) {",
        '  return <PageSection><div data-density={density} data-striped={striped}>{rows.join()}</div></PageSection>',
        '}',
      ].join('\n'),
    }),
    'package.json': nextApp({ dependencies: { '@utegsk/ui': '^3.1.0', '@justanarthur/modo-ui': '^1.0.0' } }),
    'node_modules/@utegsk/ui/package.json': JSON.stringify({
      ...JSON.parse(library['node_modules/@utegsk/ui/package.json']),
      peerDependencies: { '@justanarthur/modo-ui': '^1.0.0' },
    }),
    'node_modules/@justanarthur/modo-ui/package.json': JSON.stringify({ name: '@justanarthur/modo-ui', version: '1.0.0', types: 'dist/index.d.ts' }),
    'node_modules/@justanarthur/modo-ui/dist/index.d.ts':
      "export interface TableProps { rows: string[]; density?: 'compact' | 'roomy'; striped?: boolean }\nexport declare function Table(props: TableProps): any;\n",
  })
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain(
    "src/blocks/components/company/Table.tsx:2 defines Table with @utegsk/ui's components but a copy of @justanarthur/modo-ui's, though @justanarthur/modo-ui exports Table",
  )
})

test("junk: a dynamic import elsewhere in the file doesn't make a fork a lazy loader", async () => {
  const outcome = await run(
    site({
      'src/components/chip.tsx': [
        "import dynamic from 'next/dynamic'",
        "export const Wrapped = dynamic(() => import('./real-badge').then((m) => m.Badge))",
        'export function Badge({ label }: { label: string }) {',
        '  return <span className="rounded px-2">{label}</span>',
        '}',
      ].join('\n'),
      'src/components/real-badge.tsx':
        "import { Badge as UiBadge } from '@utegsk/ui'\nexport function Badge({ label }: { label: string }) {\n  return <UiBadge>{label}</UiBadge>\n}\n",
    }),
  )
  expect(outcome.evidence).toBe(
    "1 component forked from the library instead of imported: src/components/chip.tsx:3 defines Badge without using the library's components, though @utegsk/ui exports Badge",
  )
})

test("junk: props destructured in the body, read off a rest, or named under a type from elsewhere still count as the library's", async () => {
  const outcome = await run(
    site({
      'src/components/body/Link.tsx': [
        "import type { Props } from './types'",
        'export function Link(props: Props) {',
        '  const { variant, underline } = props',
        '  return <a href={props.href} data-variant={variant} data-underline={underline} />',
        '}',
      ].join('\n'),
      'src/components/rest/Link.tsx': [
        "type P = React.ComponentProps<'a'> & { tone?: string }",
        'export function Link({ href, ...rest }: P) {',
        '  return <a href={href} data-variant={rest.variant} data-underline={rest.underline} />',
        '}',
      ].join('\n'),
      'src/components/imported/Link.tsx': [
        "import { type LinkLike, pick } from './types'",
        'export const Link = (p: LinkLike) => {',
        "  const variant = pick(p, 'variant')",
        "  const underline = pick(p, 'underline')",
        '  return <a data-variant={variant} data-underline={underline} />',
        '}',
      ].join('\n'),
    }),
  )
  expect(outcome.state).toBe('fail')
  for (const path of ['body', 'rest', 'imported']) expect(outcome.evidence).toContain(`src/components/${path}/Link.tsx:2 defines Link`)
})

test("junk: a variants folder that isn't a block's (no block config beside it) gives no variant's pass", async () => {
  const outcome = await run(
    site({
      'src/components/variants/badge.tsx': 'export function Badge({ label }: { label: string }) {\n  return <span className="rounded px-2">{label}</span>\n}\n',
      'src/components/config.ts': "export const config = { theme: 'light' }\n",
    }),
  )
  expect(outcome.evidence).toBe(
    "1 component forked from the library instead of imported: src/components/variants/badge.tsx:1 defines Badge without using the library's components, though @utegsk/ui exports Badge",
  )
})

test('junk: a fork that imports the real component in an effect is no lazy loader', async () => {
  const outcome = await run(
    site({
      'src/components/badge.tsx': [
        "import { useEffect } from 'react'",
        'export function Badge({ label }: { label: string }) {',
        "  useEffect(() => { import('./badge-real').then((m) => m.Badge) }, [])",
        '  return <span className="rounded px-2">{label}</span>',
        '}',
      ].join('\n'),
      'src/components/badge-real.tsx':
        "import { Badge as UiBadge } from '@utegsk/ui'\nexport function Badge({ label }: { label: string }) {\n  return <UiBadge>{label}</UiBadge>\n}\n",
      'src/components/lazy-badge.tsx': [
        'export async function Badge({ label }: { label: string }) {',
        '  const load = async () => {',
        "    const { Badge: Real } = await import('./badge-real')",
        '    return Real',
        '  }',
        '  await load()',
        '  return <span className="rounded px-2">{label}</span>',
        '}',
      ].join('\n'),
    }),
  )
  expect(outcome.evidence).toBe(
    "2 components forked from the library instead of imported: src/components/badge.tsx:2 defines Badge without using the library's components, though @utegsk/ui exports Badge; src/components/lazy-badge.tsx:1 defines Badge without using the library's components, though @utegsk/ui exports Badge",
  )
})

test("junk: a config that names a block only in a comment or a string doesn't make a block's folder", async () => {
  const outcome = await run(
    site({
      'src/blocks/promo/config.ts': "// Block slug: promo\nexport const note = 'Block { slug: promo }'\nexport const promo = { name: 'promo' }\n",
      'src/blocks/promo/variants/badge.tsx':
        'export function Badge({ label }: { label: string }) {\n  return <span className="rounded px-2">{label}</span>\n}\n',
    }),
  )
  expect(outcome.evidence).toBe(
    "1 component forked from the library instead of imported: src/blocks/promo/variants/badge.tsx:1 defines Badge without using the library's components, though @utegsk/ui exports Badge",
  )
})

test('junk: a component that awaits the real one but returns its own markup is no lazy loader; one that renders it is', async () => {
  const real = "import { Badge as UiBadge } from '@utegsk/ui'\nexport function Badge({ label }: { label: string }) {\n  return <UiBadge>{label}</UiBadge>\n}\n"
  const outcome = await run(
    site({
      'src/components/badge-real.tsx': real,
      'src/components/own.tsx': [
        'export async function Badge({ label }: { label: string }) {',
        "  const { Badge } = await import('./badge-real')",
        '  void Badge',
        '  return <div className="rounded px-2">{label}</div>',
        '}',
      ].join('\n'),
      'src/components/renamed.tsx': [
        'export async function Badge({ label }: { label: string }) {',
        "  const { Badge: Real } = await import('./badge-real')",
        '  void Real',
        '  return <div className="rounded px-2">{label}</div>',
        '}',
      ].join('\n'),
      'src/components/loader.tsx': [
        'export async function Badge(props: { label: string }) {',
        "  const { Badge } = await import('./badge-real')",
        '  return <Badge {...props} />',
        '}',
      ].join('\n'),
    }),
  )
  expect(outcome.evidence).toBe(
    "2 components forked from the library instead of imported: src/components/own.tsx:1 defines Badge without using the library's components, though @utegsk/ui exports Badge; src/components/renamed.tsx:1 defines Badge without using the library's components, though @utegsk/ui exports Badge",
  )
})

test('junk: a loader that returns the real component on one branch and its own markup on another is judged as itself', async () => {
  const outcome = await run(
    site({
      'src/components/badge-real.tsx':
        "import { Badge as UiBadge } from '@utegsk/ui'\nexport function Badge({ label }: { label: string }) {\n  return <UiBadge>{label}</UiBadge>\n}\n",
      'src/components/early.tsx': [
        'export async function Badge({ label, on }: { label: string; on?: boolean }) {',
        "  const { Badge: Real } = await import('./badge-real')",
        '  if (on) return <Real label={label} />',
        '  return <article className="rounded px-2">{label}</article>',
        '}',
      ].join('\n'),
      'src/components/dead.tsx': [
        'export async function Badge({ label }: { label: string }) {',
        "  const { Badge: Real } = await import('./badge-real')",
        '  if (false) {',
        '    return <Real label={label} />',
        '  }',
        '  return <article className="rounded px-2">{label}</article>',
        '}',
      ].join('\n'),
      'src/components/mapped.tsx': [
        'export async function Badge({ labels }: { labels: string[] }) {',
        "  const { Badge: Real } = await import('./badge-real')",
        '  const items = labels.map((label) => {',
        '    return label.trim()',
        '  })',
        '  return <Real label={items.join()} />',
        '}',
      ].join('\n'),
    }),
  )
  expect(outcome.evidence).toBe(
    "2 components forked from the library instead of imported: src/components/dead.tsx:1 defines Badge without using the library's components, though @utegsk/ui exports Badge; src/components/early.tsx:1 defines Badge without using the library's components, though @utegsk/ui exports Badge",
  )
})
