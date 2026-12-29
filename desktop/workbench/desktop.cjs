const fs = require('node:fs');
const path = require('node:path');
const { homedir } = require('node:os');
const { tracingChannel } = require('node:diagnostics_channel');

const directory = path.join(homedir(), 'Library', 'Application Support', 'Whyboard');
const settings = path.join(directory, 'shared-model.json');
const fields = ['WHYBOARD_SHARED_DEEPSEEK_KEY', 'WHYBOARD_SHARED_PER_USER', 'WHYBOARD_SHARED_DAILY'];

// Installation only. Never include an .env file or credentials in the bundle.
if (process.argv[2] === '--import-settings') {
  const env = require('node:util').parseEnv(fs.readFileSync(process.argv[3], 'utf8'));
  if (env.WHYBOARD_SHARED_DEEPSEEK_KEY && !fs.existsSync(settings)) {
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    fs.writeFileSync(settings, JSON.stringify(env, fields), { flag: 'wx', mode: 0o600 });
  }
  process.exit(0);
}

if (fs.existsSync(settings)) {
  const config = JSON.parse(fs.readFileSync(settings, 'utf8'));
  for (const key of fields) if (typeof config[key] === 'string') process.env[key] = config[key];
}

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
