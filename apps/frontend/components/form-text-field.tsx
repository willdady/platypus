import { type ReactNode } from "react";
import {
  Field,
  FieldLabel,
  FieldDescription,
  FieldError,
} from "@/components/ui/field";
import { formFieldIds } from "@/components/form-field-ids";
import { useInitialFocus } from "@/hooks/use-initial-focus";
import { Input } from "@/components/ui/input";
import { RevealableInput } from "@/components/ui/revealable-input";
import { cn } from "@/lib/utils";

export type FormTextFieldProps = {
  label: string;
  name: string;
  value: string;
  onChange: (value: string) => void;
  error?: string | null;
  description?: ReactNode;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  initialFocus?: boolean;
  autoComplete?: string;
  type?: string;
  action?: ReactNode;
  trailing?: ReactNode;
  className?: string;
  inputClassName?: string;
  min?: string | number;
  max?: string | number;
  step?: string | number;
  maxLength?: number;
  onKeyDown?: React.KeyboardEventHandler<HTMLInputElement>;
  revealable?: boolean;
  revealLabel?: string;
};

export function FormTextField({
  label,
  name,
  value,
  onChange,
  error,
  description,
  placeholder,
  disabled,
  required,
  initialFocus,
  autoComplete,
  type = "text",
  action,
  trailing,
  className,
  inputClassName,
  min,
  max,
  step,
  maxLength,
  onKeyDown,
  revealable,
  revealLabel,
}: FormTextFieldProps) {
  const ids = formFieldIds(name, { description, error });
  const input = useInitialFocus<HTMLInputElement>(!!initialFocus);
  const control = {
    id: name,
    type,
    placeholder,
    value,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
      onChange(e.target.value),
    disabled,
    required,
    autoComplete,
    "aria-invalid": !!error,
    "aria-describedby": ids.describedBy,
    className: cn(action && "min-w-0 flex-1", inputClassName),
    min,
    max,
    step,
    maxLength,
    onKeyDown,
  };
  const inputControl = revealable ? (
    <RevealableInput {...control} ref={input} revealLabel={revealLabel} />
  ) : (
    <Input {...control} ref={input} />
  );
  return (
    <Field className={className} data-invalid={!!error}>
      <FieldLabel htmlFor={name}>{label}</FieldLabel>
      {action ? (
        <div className="flex items-start gap-2">
          {inputControl}
          <div className="shrink-0">{action}</div>
        </div>
      ) : (
        inputControl
      )}
      {description && (
        <FieldDescription id={ids.descriptionId}>
          {description}
        </FieldDescription>
      )}
      {trailing ? (
        <div className="flex justify-between mt-1">
          {error ? <FieldError id={ids.errorId}>{error}</FieldError> : <div />}
          {trailing}
        </div>
      ) : (
        error && <FieldError id={ids.errorId}>{error}</FieldError>
      )}
    </Field>
  );
}
