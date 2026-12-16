import { clientBundle } from '../../client/tsdown.client.ts'

export default clientBundle(
  '@squidharness/squid-api-session-controller',
  ['lib/types/index.js'],
  { hostPhase: true },
)
