import { clientBundle } from '../tsdown.client.ts'

export default clientBundle(
  '@squidharness/squid-client-ui-theme',
  ['lib/types/index.js'],
  {
    lib: {
      copy: [{
        from: 'src/styles/{brand-font.css,jetbrains-mono-*.woff2,pixelify-sans-*.woff2,JetBrainsMono-OFL.txt,PixelifySans-OFL.txt}',
        to: 'lib/styles',
      }],
    },
  },
)
