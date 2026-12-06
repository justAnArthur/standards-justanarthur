import type { Context, Outcome } from 'just-standards/sdk'
import { has, isUi, perApp } from '../../stack.ts'

const MINE = ['@justanarthur/modo-ui', '@base-ui-components/react', '@base-ui/react']
const OTHER = [
  /^@mui\//,
  'antd',
  /^@chakra-ui\//,
  /^@mantine\//,
  'react-bootstrap',
  /^@radix-ui\//,
  '@headlessui/react',
  /^@nextui-org\//,
  /^@heroui\//,
  'primereact',
  'semantic-ui-react',
  /^@ark-ui\//,
  'react-aria-components',
  'vuetify',
  'element-plus',
  'daisyui',
  'flowbite',
  'flowbite-react',
]

/** A React or Preact app builds its interface from modo-ui and Base UI, with no other component library. */
export default function uiLibrary(ctx: Context): Promise<Outcome> {
  return perApp(
    ctx,
    app => isUi(app) && has(app, 'react', 'preact').length > 0,
    app => {
      const other = has(app, ...OTHER)
      if (other.length) return `uses ${other.join(', ')}`
      if (has(app, ...MINE).length === 0) return 'neither modo-ui nor Base UI'
    },
    'React or Preact app',
  )
}
