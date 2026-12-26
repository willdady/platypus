import { experimental_createSteering, type UserModelMessage } from "ai";

export type SteeringDelivery =
  | { type: "delivered"; id: string; stepNumber: number }
  | { type: "not-delivered"; id: string; reason: string };

export type RunSteering = {
  steer: (message: UserModelMessage, id: string) => Promise<SteeringDelivery>;
  streamOptions: () => {
    experimental_steering: ReturnType<typeof experimental_createSteering>;
  };
};

export type SteeringAttempt = {
  readInbox: () => Promise<void>;
  streamOptions: RunSteering["streamOptions"];
};

export type DriveSteering = {
  startAttempt: () => SteeringAttempt;
};

// why: the SDK's steering entry points are experimental and live behind this module only
export const createRunSteering = (): RunSteering => {
  const steering = experimental_createSteering();
  return {
    async steer(message, id) {
      const outcome = await steering.steer(message, { id });
      return outcome.type === "delivered"
        ? {
            type: "delivered",
            id: outcome.id,
            stepNumber: outcome.stepNumber,
          }
        : { type: "not-delivered", id: outcome.id, reason: outcome.reason };
    },
    streamOptions: () => ({ experimental_steering: steering }),
  };
};
