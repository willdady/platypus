import {
  eventTriggerEventSchema,
  triggerRunWebhookEventSchema,
  type WebhookEvent,
} from "@platypus/schemas";
import { FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";

export const EVENT_LABELS: Record<WebhookEvent, string> = {
  "notification.created": "Notification created",
  "notification.updated": "Notification updated",
  "notification.read": "Notification read",
  "notification.dismissed": "Notification dismissed",
  "card.created": "Card created",
  "card.updated": "Card updated",
  "card.moved": "Card moved",
  "card.deleted": "Card deleted",
  "trigger_run.succeeded": "Trigger run succeeded",
  "trigger_run.failed": "Trigger run failed",
  "trigger_run.cancelled": "Trigger run cancelled",
  "trigger_run.suppressed": "Trigger run suppressed",
};

type EventGroup<E extends WebhookEvent> = { label: string; events: E[] };

export const EVENT_TRIGGER_EVENT_GROUPS = [
  {
    label: "Notifications",
    events: eventTriggerEventSchema.options.filter((e) =>
      e.startsWith("notification."),
    ),
  },
  {
    label: "Cards",
    events: eventTriggerEventSchema.options.filter((e) =>
      e.startsWith("card."),
    ),
  },
];

// why: trigger run events are Webhook-only; an Event Trigger cannot subscribe
export const WEBHOOK_EVENT_GROUPS: EventGroup<WebhookEvent>[] = [
  ...EVENT_TRIGGER_EVENT_GROUPS,
  { label: "Trigger runs", events: triggerRunWebhookEventSchema.options },
];

export function SwitchOption({
  id,
  label,
  checked,
  onToggle,
  disabled,
}: {
  id: string;
  label: string;
  checked: boolean;
  onToggle: () => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex items-center gap-3">
      <Switch
        id={id}
        checked={checked}
        onCheckedChange={onToggle}
        disabled={disabled}
      />
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
    </div>
  );
}

export function EventSwitches<E extends WebhookEvent>({
  groups,
  selected,
  onToggle,
  disabled,
}: {
  groups: EventGroup<E>[];
  selected: E[];
  onToggle: (event: E) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex flex-col gap-5">
      {groups.map((group) => (
        <FieldSet key={group.label} className="gap-0">
          <FieldLegend variant="label">{group.label}</FieldLegend>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {group.events.map((event) => (
              <SwitchOption
                key={event}
                id={`event-${event}`}
                label={EVENT_LABELS[event]}
                checked={selected.includes(event)}
                onToggle={() => onToggle(event)}
                disabled={disabled}
              />
            ))}
          </div>
        </FieldSet>
      ))}
    </div>
  );
}
