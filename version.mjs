/** Nach jeder Änderung ausführen: setzt eine neue Versionsnummer, damit die App auf den Geräten das Update lädt. */
import { createHash } from "node:crypto";
import { readFileSync as read, writeFileSync as write } from "node:fs";
const v = createHash("sha1").update(["app.css", "app.js", "store.js", "index.html"].map((f) => read(f, "utf8")).join("")).digest("hex").slice(0, 8);
write("config.js", read("config.js", "utf8").replace(/version: '\w+'/, `version: '${v}'`));
write("sw.js", read("sw.js", "utf8").replace(/coach-\w{8}'/, `coach-${v}'`));
console.log("Version", v);
