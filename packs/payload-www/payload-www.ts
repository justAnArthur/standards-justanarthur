// What makes a Payload site an org site: the toolkit and the org's plugins. The generic helpers are in packs/payload.
export * from 'just-standards/sdk/payload'

/** The org's toolkit, published from github.com/justAnArthur/payload-www. */
export const TOOLKIT = '@justanarthur/payload-www'
export const ORG_PLUGINS = ['@justanarthur/payload-plugin-seo', '@justanarthur/payload-imagehash-plugin', '@justanarthur/payload-plugin-translator']
