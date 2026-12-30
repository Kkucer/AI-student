const { tracingChannel } = require('node:diagnostics_channel');

// This desktop release supports personal API connections and ChatGPT only.
// Leave older local shared-model settings untouched, including during upgrades.
process.env.WHYBOARD_DISABLE_OFFICIAL = '1';

// Report only our own successful bind. A different listener must never receive
// the web view's cookies or get access to its persistent storage.
const listen = tracingChannel('net.server.listen');
listen.asyncEnd.subscribe(({ server }) => {
  const address = server.address();
  if (address?.address === process.env.HOSTNAME && address.port === Number(process.env.PORT)) {
    process.stdout.write('WHYBOARD_LISTENING\n');
  }
});
listen.error.subscribe(({ error }) => {
  if (error.code === 'EADDRINUSE') process.stdout.write('WHYBOARD_BUSY\n');
});
// Close even if the parent is force-quit.
process.stdin.on('end', () => process.exit(0)).resume();
require('./server.js');
