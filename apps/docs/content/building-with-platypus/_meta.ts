// Building with Platypus section order. Audience: Workspace Owner.
// Sessions comes first — it is the screen everyone spends the most time in.
// Then the build sequence: the Agent, the capabilities you give it (Skills, tool
// sets, MCP), the surfaces it works against (Triggers, Boards,
// Artifacts, Notifications), and integrating outward (Webhooks, A2A endpoints). The worked example sits
// last because it uses every form above it.
const meta = {
  index: "Overview",
  sessions: "Sessions",
  agents: "Agents & Sub-Agents",
  skills: "Skills",
  "tool-sets": "Tool sets",
  mcp: "MCP servers",
  triggers: "Triggers",
  boards: "Boards",
  artifacts: "Artifacts",
  notifications: "Notifications",
  webhooks: "Webhooks",
  "a2a-endpoints": "A2A endpoints",
  "board-digest": "Worked example: a daily board digest",
};

export default meta;
