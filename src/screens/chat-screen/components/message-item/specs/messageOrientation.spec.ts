import { MESSAGE_TYPES, ORIENTATION } from '@/constants';
import { getMessageOrientation, shouldShowSenderAvatar } from '../messageOrientation';

const { INCOMING, OUTGOING, ACTIVITY, TEMPLATE } = MESSAGE_TYPES;

describe('getMessageOrientation', () => {
  it.each([
    ['the contact', INCOMING, ORIENTATION.LEFT],
    ['an agent, a bot or a private note', OUTGOING, ORIENTATION.RIGHT],
    ['a template', TEMPLATE, ORIENTATION.RIGHT],
    ['an activity line', ACTIVITY, ORIENTATION.CENTER],
  ])('places %s', (_sender, messageType, expected) => {
    expect(getMessageOrientation(messageType)).toBe(expected);
  });
});

describe('shouldShowSenderAvatar', () => {
  it('identifies everyone but the user', () => {
    expect(shouldShowSenderAvatar(INCOMING, false)).toBe(true);
    expect(shouldShowSenderAvatar(OUTGOING, false)).toBe(true);
    expect(shouldShowSenderAvatar(TEMPLATE, false)).toBe(true);
    expect(shouldShowSenderAvatar(OUTGOING, true)).toBe(false);
    expect(shouldShowSenderAvatar(ACTIVITY, false)).toBe(false);
  });
});
