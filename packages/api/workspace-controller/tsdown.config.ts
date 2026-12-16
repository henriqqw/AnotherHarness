import { clientBundle } from '../../client/tsdown.client.ts'

export default clientBundle(
  '@squidharness/squid-api-workspace-controller',
  ['lib/types/index.js'],
  { hostPhase: true },
)
