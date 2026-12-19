import { sValidator } from "@hono/standard-validator";
import type { ValidationTargets } from "hono";

type StandardSchema = Parameters<typeof sValidator>[1];

const validateWithSchema = <
  Target extends keyof ValidationTargets,
  Schema extends StandardSchema,
>(
  target: Target,
  schema: Schema,
) =>
  sValidator(target, schema, (result, c) =>
    result.success ? undefined : c.json({ error: result.error }, 400),
  );

export const validate = <
  Target extends keyof ValidationTargets,
  Schema extends StandardSchema,
>(
  target: Target,
  schema: Schema,
) => validateWithSchema(target, schema);

export const validateWith = <
  Target extends keyof ValidationTargets,
  Schema extends StandardSchema,
>(
  target: Target,
  schemaFor: () => Schema,
) => {
  const build = (schema: Schema) => validateWithSchema(target, schema);
  type Middleware = ReturnType<typeof build>;
  return ((c: Parameters<Middleware>[0], next: Parameters<Middleware>[1]) =>
    build(schemaFor())(c, next)) as Middleware;
};
