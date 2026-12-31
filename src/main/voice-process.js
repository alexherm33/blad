'use strict';
// The process of the natural voices. One text at a time, in the order in which they were asked for.
const { Engine } = require('./voice-engine.js');

const engine = new Engine(process.argv.at(-1));
let line = Promise.resolve();
/** Everything that was asked for before this is no longer wanted. */
let wanted = 0;

process.parentPort.on('message', ({ data }) => {
  if (data.hush) return void (wanted = data.id);
  line = line.then(async () => {
    try {
      const stopped = () => data.id <= wanted;
      const sound = stopped() ? null : await engine.say(data.text, stopped);
      // Give a message that something isn't wanted any more the chance to come in.
      await new Promise((resolve) => setImmediate(resolve));
      process.parentPort.postMessage({ id: data.id, sound });
    } catch (error) {
      process.parentPort.postMessage({ id: data.id, error: String(error?.message ?? error) });
    }
  });
});
