import { clientBundle } from '../../client/tsdown.client.ts'

export default clientBundle(
  '@squidharness/squid-session-log-export',
  ['lib/types/index.js'],
  { hostPhase: true },
)
