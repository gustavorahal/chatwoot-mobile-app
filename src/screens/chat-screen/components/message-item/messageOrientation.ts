import { MESSAGE_TYPES, ORIENTATION } from '@/constants';

// The contact is on the left. Everything the business sends (the user, other agents, bots,
// templates, private notes) is on the right, as on the web dashboard.
export const getMessageOrientation = (messageType: number): string => {
  if (messageType === MESSAGE_TYPES.ACTIVITY) return ORIENTATION.CENTER;
  if (messageType === MESSAGE_TYPES.INCOMING) return ORIENTATION.LEFT;
  return ORIENTATION.RIGHT;
};

// The avatar tells the other senders on the right apart from the user.
export const shouldShowSenderAvatar = (messageType: number, isMyMessage: boolean): boolean =>
  messageType !== MESSAGE_TYPES.ACTIVITY && !isMyMessage;
