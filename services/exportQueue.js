const { AsyncLocalStorage } = require("node:async_hooks");

// One heavy export at a time, including data preparation, photos and Chromium.
// Nested renderer calls share the slot held by their HTTP request.
function createExportQueue(maxPending = 2) {
  const context = new AsyncLocalStorage();
  let tail = Promise.resolve();
  let pending = 0;
  return function enqueue(job) {
    if (context.getStore()?.active) return Promise.resolve().then(job);
    if (pending >= maxPending + 1) {
      const error = new Error("Há outras imagens sendo geradas. Aguarde alguns segundos e tente novamente.");
      error.code = "EXPORT_QUEUE_FULL";
      error.status = 503;
      return Promise.reject(error);
    }
    pending += 1;
    const run = tail.then(() => context.run({ active: true }, async () => {
      const slot = context.getStore();
      try { return await job(); } finally { slot.active = false; }
    }));
    const settled = run.finally(() => { pending -= 1; });
    tail = settled.catch(() => {});
    return settled;
  };
}

const enqueueExport = createExportQueue(2);
module.exports = { createExportQueue, enqueueExport };
