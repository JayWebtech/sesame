// Regenerates keys/dev-test-key.json (TEST ONLY). Changing it requires the
// watchers to register the new fingerprint on-chain before tokens validate.
import { writeFileSync } from "node:fs";
import { newDevKey } from "./server.js";
const k = await newDevKey();
k.kid = "dev-test-key-1";
k.privateJwk.kid = k.kid;
writeFileSync(new URL("../keys/dev-test-key.json", import.meta.url), JSON.stringify(k, null, 2) + "\n");
console.log("wrote keys/dev-test-key.json", k.kid);
