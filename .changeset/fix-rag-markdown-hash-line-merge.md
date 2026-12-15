---
'@mastra/rag': patch
---

Fixed Markdown header chunking merging a section into the next, deeper section when its last line started with `#` but was not a configured heading, such as `#hashtag`, `#1 rule`, or an unconfigured `#### Note`. Each section now stays in its own chunk with its own metadata. Fixes [#33406](https://github.com/mastra-ai/mastra/issues/33406).
