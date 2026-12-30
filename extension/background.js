importScripts('core.js');

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(console.error);

// One write at a time: each waits for the one before to reach storage.
let queue = Promise.resolve();

function run(op, args) {
  const job = queue.then(async () => {
    const lib = await Core.load();
    const result = Core.ops[op](lib, args);
    await chrome.storage.local.set({ library: lib });
    return result;
  });
  queue = job.catch(() => {});
  return job;
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return;
  if (msg.op === 'openLibrary') {
    chrome.tabs.create({ url: chrome.runtime.getURL('library.html') });
    reply({});
    return;
  }
  if (!Object.hasOwn(Core.ops, msg.op)) return;
  run(msg.op, msg.args).then(
    (result) => reply({ result }),
    (err) => reply({ error: err.message })
  );
  return true; // reply is asynchronous
});
