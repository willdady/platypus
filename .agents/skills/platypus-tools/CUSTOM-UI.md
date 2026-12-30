# Custom Tool UI

A tool's part renders as JSON unless a component claims it: in the session message component, a **predicate** recognising the part plus a renderer entry pairing it with your component. Match one tool by its exact part type, or a family by prefix (the way sub-agent delegation claims every delegate call).

## The double-render trap

Every specialised predicate must also join the specialised matchers list. The generic JSON renderer's predicate is derived from it, so a part missing there renders _twice_: your card, then raw JSON beneath it. Registered there, renderer order stops mattering.

## The card

Handle every state that reaches it: `input-streaming`, `input-available`, `output-available`, `output-error`, `output-denied` (a refused approval). A card drawing only success renders a failed or denied call as blank space.

Tool parts fold into a collapsed tool-call group by default; a card that must stay visible (sub-agent, artifact) is also excluded from the groupable-part predicate.

Done when the tool draws your card and no JSON block follows it.

## Typed input and output

`input`/`output` are `unknown` until the tool is listed, by hand, in the custom-UI tools type in `@platypus/schemas` (the frontend must not compile backend source). Add a matching equality assertion in the backend's types module: nothing else fails when the hand-written entry and the tool's inferred shape drift apart. Only core tools with bespoke UI belong there. Plugin and MCP tools aren't known at compile time, so their renderers take the generic tool part type and cast: the trade the extension points force, not an oversight.
