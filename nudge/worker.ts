// The nudge has no agent tool: it acts from the server's scheduler alone. The worker facet exists so the plugin
// ships to workers as any plugin does (testing.md: a harness needs one), and registers nothing on them.

import { defineFacet } from "@earendil-works/pi-roam/v1";

export default defineFacet(() => {});
