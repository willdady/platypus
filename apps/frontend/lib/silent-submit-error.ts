// why: a rejected submit keeps the draft, but a cancelled or already-reported failure must stay quiet
class SilentSubmitError extends Error {
  constructor() {
    super("Submit cancelled");
    this.name = "SilentSubmitError";
  }
}

export function silentSubmitError(): Error {
  return new SilentSubmitError();
}

export function isSilentSubmitError(error: unknown): boolean {
  return error instanceof SilentSubmitError;
}
