/// <reference lib="webworker" />
// Answers "nested ok" if a worker can start a nested worker from a URL, which
// bb.js needs for its thread pool.
const child = new Worker(new URL("./probe-child.worker.ts", import.meta.url), { type: "module" });
child.onmessage = () => self.postMessage("nested ok");
child.onerror = () => self.postMessage("nested failed");
