import { clientBundle } from '../../client/tsdown.client.ts'

export default clientBundle(
  '@squidharness/squid-api-workspace-files',
  ['lib/types/index.js'],
  { hostPhase: true },
)
