---
'@mastra/browser-viewer': patch
---

Fixed Studio's Live view and `getCurrentUrl()` showing a blank page when a CLI such as `browser-use` drives the browser. `BrowserViewer` now follows the page the CLI opens, so Live view streams it, Studio input reaches it, and `getCurrentUrl()` and `getBrowserState()` report it. Fixes [#32993](https://github.com/mastra-ai/mastra/issues/32993).
