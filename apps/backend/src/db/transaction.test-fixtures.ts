import { db } from "../index.ts";
import { transactionWithFollowUp, type FollowUpTx } from "./transaction.ts";

export const inFollowUpTransaction = <T>(
  work: (transaction: FollowUpTx) => Promise<T>,
): Promise<T> => transactionWithFollowUp(db, work);
