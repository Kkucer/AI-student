const { tracingChannel } = require('node:diagnostics_channel');

// Cloud access requires an explicitly enabled build and user confirmation.
// Never run the legacy paid gateway in a desktop process.
delete process.env.WHYBOARD_SHARED_DEEPSEEK_KEY;
delete process.env.WHYBOARD_XHY_GPT_KEY;
delete process.env.WHYBOARD_ENABLE_CLOUD;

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
