const chatReadListeners = new Map<string, Set<() => void>>();

export function subscribeToChatReadSuccess(
  chatId: string,
  listener: () => void,
): () => void {
  const listeners = chatReadListeners.get(chatId) ?? new Set<() => void>();
  chatReadListeners.set(chatId, listeners);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) chatReadListeners.delete(chatId);
  };
}

export function notifyChatReadSuccess(chatId: string): void {
  for (const listener of chatReadListeners.get(chatId) ?? []) listener();
}
