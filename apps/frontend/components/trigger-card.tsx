import type { ReactNode } from "react";
import cronstrue from "cronstrue";
import {
  CalendarClock,
  CircleCheck,
  Timer,
  TriangleAlert,
  Webhook,
  Zap,
  type LucideIcon,
} from "lucide-react";
import type {
  Agent,
  BearerTokenStatus,
  Trigger,
  TriggerType,
} from "@platypus/schemas";
import { AgentAvatar } from "@/components/agent-avatar";
import {
  CardDetails,
  CardLayout,
  DetailRow,
  NameList,
} from "@/components/card-layout";
import { DisabledBadge } from "@/components/disabled-badge";
import { EVENT_LABELS } from "@/components/event-switches";
import { StatusIcon } from "@/components/trigger-run-parts";
import { Badge } from "@/components/ui/badge";
import type { Serialized } from "@/lib/api-write";
import { TOKEN_STATUS_LABELS } from "@/lib/bearer-token";
import { formatDateTime } from "@/lib/format-date";
import { formatRelativeTime } from "@/lib/relative-time";

type CardTrigger = Serialized<Trigger>;

export const TRIGGER_TYPE_LABELS: Record<TriggerType, string> = {
  cron: "Cron",
  event: "Event",
  inbound: "Inbound",
};

const TRIGGER_TYPE_ICONS: Record<TriggerType, LucideIcon> = {
  cron: Timer,
  event: Zap,
  inbound: Webhook,
};

const TOKEN_PROBLEMS: Partial<Record<BearerTokenStatus, string>> = {
  none: "No token",
  expiring: "Token expiring soon",
  expired: "Token expired",
};

export function hasFired(trigger: Pick<CardTrigger, "firedAt">): boolean {
  return Boolean(trigger.firedAt);
}

function isOneOff(trigger: CardTrigger): boolean {
  return trigger.type === "cron" && Boolean(trigger.config.isOneOff);
}

function describeSchedule(cronExpression: string): string {
  try {
    return cronstrue.toString(cronExpression, { verbose: false });
  } catch {
    return cronExpression;
  }
}

function tokenStatus(trigger: CardTrigger): BearerTokenStatus {
  return trigger.tokenStatus ?? "none";
}

function firesOn(trigger: CardTrigger): string | null {
  switch (trigger.type) {
    case "cron":
      return describeSchedule(trigger.config.cronExpression);
    case "event":
      return trigger.config.events
        .map((event) => EVENT_LABELS[event])
        .join(", ");
    case "inbound": {
      const count = trigger.config.inputs.length;
      return count ? `${count} input${count === 1 ? "" : "s"}` : null;
    }
  }
}

function TriggerSubtitle({ trigger }: { trigger: CardTrigger }) {
  const type = isOneOff(trigger)
    ? "One-off"
    : TRIGGER_TYPE_LABELS[trigger.type];
  const problem =
    trigger.type === "inbound" && TOKEN_PROBLEMS[tokenStatus(trigger)];
  if (problem) {
    return (
      <div className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
        <span className="shrink-0">{type} ·</span>
        <TriangleAlert className="size-3 shrink-0 text-warning-foreground" />
        <span className="truncate text-warning-foreground" title={problem}>
          {problem}
        </span>
      </div>
    );
  }
  const text = [type, firesOn(trigger)].filter(Boolean).join(" · ");
  return (
    <div className="truncate text-xs text-muted-foreground" title={text}>
      {text}
    </div>
  );
}

function TriggerDetails({
  trigger,
  agent,
}: {
  trigger: CardTrigger;
  agent?: Serialized<Agent>;
}) {
  const type = TRIGGER_TYPE_LABELS[trigger.type];
  return (
    <CardDetails name={trigger.name}>
      <DetailRow label="Type">
        {isOneOff(trigger) ? `${type}, one-off` : type}
      </DetailRow>
      {agent && (
        <DetailRow label="Agent">
          <span className="flex items-center gap-1.5">
            <AgentAvatar agent={agent} className="size-4" decorative />
            <span className="min-w-0">{agent.name}</span>
          </span>
        </DetailRow>
      )}
      {trigger.type === "cron" && (
        <>
          <DetailRow label="Schedule">
            {describeSchedule(trigger.config.cronExpression)}
            <div className="font-mono text-muted-foreground">
              {trigger.config.cronExpression}
            </div>
          </DetailRow>
          <DetailRow label="Timezone">{trigger.config.timezone}</DetailRow>
          {trigger.enabled && trigger.nextRunAt && (
            <DetailRow label="Next run">
              {formatDateTime(trigger.nextRunAt)}
            </DetailRow>
          )}
        </>
      )}
      {trigger.type === "event" && (
        <DetailRow label="Events">
          <NameList
            names={trigger.config.events.map((event) => EVENT_LABELS[event])}
          />
        </DetailRow>
      )}
      {trigger.type === "inbound" && (
        <>
          <DetailRow label="Inputs">
            <NameList
              names={trigger.config.inputs.map((input) => input.name)}
            />
          </DetailRow>
          <DetailRow label="Token">
            {TOKEN_STATUS_LABELS[tokenStatus(trigger)]}
          </DetailRow>
        </>
      )}
      <DetailRow label="Last run">
        {trigger.lastRunStatus && trigger.lastRunStartedAt ? (
          <span className="flex items-center gap-1.5">
            <StatusIcon status={trigger.lastRunStatus} />
            {formatDateTime(trigger.lastRunStartedAt)}
          </span>
        ) : (
          "Never"
        )}
      </DetailRow>
    </CardDetails>
  );
}

function LastRun({ trigger }: { trigger: CardTrigger }) {
  if (!trigger.lastRunStatus || !trigger.lastRunStartedAt) {
    return <span className="shrink-0">Never run</span>;
  }
  return (
    <span className="flex shrink-0 items-center gap-1">
      <span className="sr-only">Last run:</span>
      <StatusIcon status={trigger.lastRunStatus} />
      <span title={`Last run: ${formatDateTime(trigger.lastRunStartedAt)}`}>
        {formatRelativeTime(trigger.lastRunStartedAt)}
      </span>
    </span>
  );
}

export function TriggerCard({
  trigger,
  agent,
  menu,
}: {
  trigger: CardTrigger;
  agent?: Serialized<Agent>;
  menu: ReactNode;
}) {
  const TypeIcon = isOneOff(trigger)
    ? CalendarClock
    : TRIGGER_TYPE_ICONS[trigger.type];
  return (
    <CardLayout
      media={
        <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground dark:bg-foreground/10">
          <TypeIcon className="size-5" />
        </span>
      }
      name={trigger.name}
      marks={
        hasFired(trigger) ? (
          <Badge variant="pill">
            <CircleCheck />
            Fired
          </Badge>
        ) : (
          !trigger.enabled && <DisabledBadge />
        )
      }
      subtitle={<TriggerSubtitle trigger={trigger} />}
      actions={
        <>
          <TriggerDetails trigger={trigger} agent={agent} />
          {menu}
        </>
      }
      description={trigger.description}
      footer={
        <>
          <span className="flex min-w-0 items-center gap-1.5">
            {agent && (
              <>
                <AgentAvatar
                  agent={agent}
                  className="size-5 shrink-0"
                  decorative
                />
                <span className="truncate" title={agent.name}>
                  {agent.name}
                </span>
              </>
            )}
          </span>
          <LastRun trigger={trigger} />
        </>
      }
    />
  );
}
