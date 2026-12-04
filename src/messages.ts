// Messages from the owner or a branch manager to staff, shared by the app and the Worker.

export const MAX_MESSAGE = 500;
export const MAX_RECIPIENTS = 200;

/** A message as its recipient sees it. */
export interface Message { id: number; body: string; from: string; sentAt: number; toEveryone: boolean; read: boolean }
export interface Inbox { messages: Message[]; unread: number }

/** A message as its sender sees it, with how many of its recipients have read it. */
export interface SentMessage { id: number; body: string; from: string; sentAt: number; toEveryone: boolean; to: string[]; recipients: number; readBy: number }
