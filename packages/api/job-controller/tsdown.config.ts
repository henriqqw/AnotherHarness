import { clientBundle } from '../../client/tsdown.client.ts'

export default clientBundle(
  '@squidharness/squid-api-job-controller',
  ['lib/types/index.js'],
  { hostPhase: true },
)
