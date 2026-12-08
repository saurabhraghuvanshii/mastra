---
'@mastra/core': patch
---

Fixed `subscribeToThread()` losing steps when it joins a run already in progress. Steps the run saved before the subscriber first read its stream were missing from both the `thread-history` chunk and the replayed output; they now arrive in one or the other. Fixes [#32533](https://github.com/mastra-ai/mastra/issues/32533).
