export const WEB_SEARCH_TOOL_NAME = "web_search";

export const READ_URL_TOOL_NAME = "read_url";

export const GET_CURRENT_TIME_TOOL_NAME = "getCurrentTime";

export const CONVERT_TIMEZONE_TOOL_NAME = "convertTimezone";

export const TIME_TOOL_NAMES: readonly string[] = [
  GET_CURRENT_TIME_TOOL_NAME,
  CONVERT_TIMEZONE_TOOL_NAME,
];

export const DELEGATE_TOOL_NAME = "delegate";

export const LOAD_SKILL_TOOL_NAME = "loadSkill";

export const READ_SKILL_FILE_TOOL_NAME = "readSkillFile";

export const SEARCH_PAST_SESSIONS_TOOL_NAME = "searchPastSessions";

export const READ_PAST_SESSION_TOOL_NAME = "readPastSession";

export const PAST_SESSION_TOOL_NAMES: readonly string[] = [
  SEARCH_PAST_SESSIONS_TOOL_NAME,
  READ_PAST_SESSION_TOOL_NAME,
];

export const LIST_DELEGATED_TASKS_TOOL_NAME = "listDelegatedTasks";

export const READ_DELEGATED_TASK_TOOL_NAME = "readDelegatedTask";

export const DELEGATED_TASK_TOOL_NAMES: readonly string[] = [
  LIST_DELEGATED_TASKS_TOOL_NAME,
  READ_DELEGATED_TASK_TOOL_NAME,
];

export const REMEMBER_FACT_TOOL_NAME = "rememberFact";

export const FORGET_FACT_TOOL_NAME = "forgetFact";

export const MEMORY_FACT_TOOL_NAMES: readonly string[] = [
  REMEMBER_FACT_TOOL_NAME,
  FORGET_FACT_TOOL_NAME,
];

export const WEB_BACKEND_TOOL_NAMES: readonly string[] = [
  WEB_SEARCH_TOOL_NAME,
  READ_URL_TOOL_NAME,
];

export const SKILL_TOOL_NAMES: readonly string[] = [
  LOAD_SKILL_TOOL_NAME,
  READ_SKILL_FILE_TOOL_NAME,
];

export const RESERVED_TURN_TOOL_NAMES: readonly string[] = [
  ...TIME_TOOL_NAMES,
  ...WEB_BACKEND_TOOL_NAMES,
  DELEGATE_TOOL_NAME,
  ...SKILL_TOOL_NAMES,
  ...PAST_SESSION_TOOL_NAMES,
  ...DELEGATED_TASK_TOOL_NAMES,
  ...MEMORY_FACT_TOOL_NAMES,
];
