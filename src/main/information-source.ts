/** Message input accepted by the local aggregation engine, without connection credentials. */
export interface GroupMessageInput {
  messageId: number;
  time: number;
  senderId: number;
  senderName: string;
  content: Array<{
    type: string;
    text?: string;
    url?: string;
    faceId?: string;
    qq?: string;
    raw?: string;
  }> | string;
}

/**
 * Reads a bounded recent-history window from an already available source.
 * The caller owns the group allowlist and signals availability separately.
 * This port does not send messages, switch processes, publish data, or promise
 * cursor-based catch-up. Those capabilities are outside the current contract.
 */
export type RecentGroupMessageReader = (
  groupId: number,
  count: number,
) => Promise<GroupMessageInput[]>;
