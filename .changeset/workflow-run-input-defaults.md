---
'@mastra/core': patch
---

Fixed `run.start()`, `run.startAsync()`, `run.stream()`, and `schedule.inputData` requiring fields that the workflow's `inputSchema` fills in with `.default()`. Workflow input is now typed with the schema's input type, so defaulted fields are optional and `.transform()` schemas accept their raw input. Steps still receive the parsed values. Fixes [#32854](https://github.com/mastra-ai/mastra/issues/32854).

```ts
const workflow = createWorkflow({
  id: 'search',
  inputSchema: z.object({ q: z.string(), limit: z.number().default(5) }),
  outputSchema: z.object({}),
})
  .then(step)
  .commit();

const run = await workflow.createRun();
await run.start({ inputData: { q: 'mastra' } }); // limit is now optional
```
