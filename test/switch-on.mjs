// FishFryer ships switched off (shared/available.js). `npm test` loads this first, so the unit
// tests check the code as if it were switched on: every import of shared/available.js gets
// test/available-on.js instead. test/unit/coming-soon.test.js checks the switch as shipped.

import { register } from "node:module";

register("./switch-on-hooks.mjs", import.meta.url);
