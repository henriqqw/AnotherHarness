import { staticLinked } from '../tsdown.client.ts'

export default staticLinked(
  '@squidharness/squid-client-web',
  ['lib/types/index.js', 'lib/types/apply-injections.js'],
)
