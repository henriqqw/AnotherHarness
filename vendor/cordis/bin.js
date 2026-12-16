#!/usr/bin/env node

import { Context } from '@squidharness/cordis'
import { pathToFileURL } from 'node:url'
import Loader from '@squidharness/cordis-plugin-loader'

const ctx = new Context()
ctx.baseUrl = pathToFileURL(process.cwd()).href + '/'

await ctx.plugin(Loader)
await ctx.loader.create({
  name: '@squidharness/cordis-plugin-include',
  config: {
    path: './cordis.yml',
  },
})
