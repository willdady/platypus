import { experimental_createSteering, type UserModelMessage } from "ai";
import type { TaskResultData } from "@platypus/schemas";
import type { PlatypusUIMessage } from "../types.ts";

export type DeliveredSteeringMessage = {
  id: string;
  message: UserModelMessage;
  stepNumber: number;
};

export type SteeringDelivery =
  | {
      type: "delivered";
      id: string;
      stepNumber: number;
      message: UserModelMessage;
    }
  | { type: "not-delivered"; id: string; reason: string };

export type RunSteering = {
  steer: (message: UserModelMessage, id: string) => Promise<SteeringDelivery>;
  streamOptions: () => {
    experimental_steering: ReturnType<typeof experimental_createSteering>;
  };
  deliveredMessages: () => readonly DeliveredSteeringMessage[];
};

export type SteeringAttempt = {
  readInbox: () => Promise<void>;
  streamOptions: RunSteering["streamOptions"];
  deliveredMessages: () => readonly DeliveredSteeringMessage[];
  steeringParts: (entryId: string) => PlatypusUIMessage["parts"] | undefined;
  taskResult: (entryId: string) => TaskResultData | undefined;
};

export type DriveSteering = {
  startAttempt: () => SteeringAttempt;
};

// why: the SDK's steering entry points are experimental and live behind this module only
export const createRunSteering = (): RunSteering => {
  const steering = experimental_createSteering();
  const delivered: DeliveredSteeringMessage[] = [];
  return {
    async steer(message, id) {
      const outcome = await steering.steer(message, { id });
      if (outcome.type === "not-delivered") {
        return {
          type: "not-delivered",
          id: outcome.id,
          reason: outcome.reason,
        };
      }
      delivered.push({
        id: outcome.id,
        message: outcome.message,
        stepNumber: outcome.stepNumber,
      });
      return {
        type: "delivered",
        id: outcome.id,
        stepNumber: outcome.stepNumber,
        message: outcome.message,
      };
    },
    streamOptions: () => ({ experimental_steering: steering }),
    deliveredMessages: () => delivered,
  };
};
