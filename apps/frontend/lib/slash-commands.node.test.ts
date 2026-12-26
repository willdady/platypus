import { describe, expect, it } from "vitest";
import {
  builtInCommandOf,
  completeSlashCommand,
  rankSlashCommands,
  skillCommandOf,
  skillsForAgent,
  slashQueryOf,
  type SlashCommand,
} from "./slash-commands";

function command(name: string): SlashCommand {
  return { name };
}

describe("slashQueryOf", () => {
  it("reads the partial name of a command being typed", () => {
    expect(slashQueryOf("/")).toBe("");
    expect(slashQueryOf("/blog")).toBe("blog");
  });

  it("refuses a slash anywhere but position 0", () => {
    expect(slashQueryOf("tell me about /blog")).toBe(null);
    expect(slashQueryOf(" /blog")).toBe(null);
  });

  it("ends the command at the first space, where the prompt begins", () => {
    expect(slashQueryOf("/blog-post ")).toBe(null);
    expect(slashQueryOf("/blog-post about otters")).toBe(null);
  });

  it("refuses an empty value", () => {
    expect(slashQueryOf("")).toBe(null);
  });
});

describe("rankSlashCommands", () => {
  const commands = [
    command("deploy-staging"),
    command("blog-post"),
    command("deploy"),
  ];

  it("offers everything for a bare slash, alphabetically", () => {
    expect(rankSlashCommands(commands, "").map((c) => c.name)).toEqual([
      "blog-post",
      "deploy",
      "deploy-staging",
    ]);
  });

  it("puts an exact match ahead of a longer name sharing its prefix", () => {
    expect(rankSlashCommands(commands, "deploy").map((c) => c.name)).toEqual([
      "deploy",
      "deploy-staging",
    ]);
  });

  it("ranks a prefix match ahead of a mid-name one", () => {
    const withMid = [command("run-deploy"), command("deploy-staging")];
    expect(rankSlashCommands(withMid, "deploy").map((c) => c.name)).toEqual([
      "deploy-staging",
      "run-deploy",
    ]);
  });

  it("ignores case", () => {
    expect(rankSlashCommands(commands, "BLOG").map((c) => c.name)).toEqual([
      "blog-post",
    ]);
  });

  it("returns nothing for a name no Skill carries", () => {
    expect(rankSlashCommands(commands, "usr")).toEqual([]);
  });
});

describe("completeSlashCommand", () => {
  it("leaves a trailing space, which both closes the picker and starts the prompt", () => {
    expect(completeSlashCommand("blog-post")).toBe("/blog-post ");
  });
});

describe("skillsForAgent", () => {
  const skills = [
    { id: "s1", name: "blog-post" },
    { id: "s2", name: "deploy" },
    { id: "s3", name: "audit" },
  ];

  it("narrows the Workspace's Skills to the Agent's, in assignment order", () => {
    expect(skillsForAgent(skills, ["s3", "s1"])).toEqual([
      { id: "s3", name: "audit" },
      { id: "s1", name: "blog-post" },
    ]);
  });

  it("drops an id no Skill answers to, rather than leaving a hole", () => {
    expect(skillsForAgent(skills, ["s1", "gone"])).toEqual([
      { id: "s1", name: "blog-post" },
    ]);
  });

  it("offers nothing for an Agent with no assignment", () => {
    expect(skillsForAgent(skills, [])).toEqual([]);
  });
});

describe("skillCommandOf", () => {
  const skills = [command("blog-post"), command("deploy")];

  it("matches a Skill command at the start of the message", () => {
    expect(skillCommandOf("/blog-post about otters", skills)).toEqual(
      command("blog-post"),
    );
    expect(skillCommandOf("/deploy", skills)).toEqual(command("deploy"));
  });

  it("does not match a Skill name later in the message or a partial name", () => {
    expect(skillCommandOf("write /blog-post", skills)).toBe(null);
    expect(skillCommandOf("/blog", skills)).toBe(null);
    expect(skillCommandOf("/blog-post-extra", skills)).toBe(null);
  });
});

describe("builtInCommandOf", () => {
  it("reads a built-in command and its trailing instruction", () => {
    expect(builtInCommandOf("/compact keep the API decisions")).toEqual({
      name: "compact",
      argument: "keep the API decisions",
    });
  });

  it("reads a bare command with no instruction", () => {
    expect(builtInCommandOf("/compact")).toEqual({ name: "compact" });
    expect(builtInCommandOf("/compact   ")).toEqual({ name: "compact" });
  });

  it("is null for a Skill, a longer name, or a command not at position 0", () => {
    expect(builtInCommandOf("/blog-post about otters")).toBe(null);
    expect(builtInCommandOf("/compact-notes")).toBe(null);
    expect(builtInCommandOf("please /compact")).toBe(null);
  });
});
