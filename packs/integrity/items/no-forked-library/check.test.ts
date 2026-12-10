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
    'export declare const Tabs: any;\nexport declare function TabsList(): any;\nexport type TabsProps = {};\n',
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
  expect(outcome.evidence).toContain("src/components/Badge.tsx:2 defines Badge without using the library's components")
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
  expect(outcome.evidence).toContain("defines Table without using the library's components, though @justanarthur/modo-ui exports Table")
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
