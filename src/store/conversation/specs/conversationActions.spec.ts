import { conversationActions } from '../conversationActions';
import { ConversationService } from '../conversationService';
import { MESSAGE_STATUS } from '@/constants';
import type { Message } from '@/types';
import { rebuildOggFile } from '@/utils/oggOpus';

jest.mock('@/utils/oggOpus', () => ({ rebuildOggFile: jest.fn() }));

jest.mock('@sentry/react-native', () => ({
  captureException: jest.fn(),
}));

jest.mock('@/i18n', () => ({
  t: (key: string) => key,
}));

jest.mock('../conversationService', () => ({
  ConversationService: {
    retryMessage: jest.fn(),
    sendMessage: jest.fn(),
  },
}));

const stateWith = ({ stored, unsent = true }: { stored: Message; unsent?: boolean }) => ({
  conversations: { entities: { [stored.conversationId]: { messages: [stored] } } },
  unsentMessages: { messages: unsent ? { [stored.id]: stored } : {} },
});

const runThunk = async (message: Message, state = stateWith({ stored: message })) => {
  const dispatch = jest.fn();
  const thunk = conversationActions.retryMessage(message);
  await thunk(dispatch, () => state, undefined);
  return dispatch;
};

const addOrUpdateMessagePayloads = (dispatch: jest.Mock) =>
  dispatch.mock.calls
    .map(([action]) => action)
    .filter(action => action?.type === 'conversation/addOrUpdateMessage')
    .map(action => action.payload);

const failedMessage = (overrides: Partial<Message> = {}): Message =>
  ({
    id: 12,
    conversationId: 1,
    content: 'Hello',
    attachments: [],
    private: false,
    echoId: 'abcd1234',
    message: 'Hello',
    status: MESSAGE_STATUS.FAILED,
    contentAttributes: null,
    ...overrides,
  }) as unknown as Message;

describe('conversationActions.retryMessage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('uses the retry endpoint when the message failed with an external error', async () => {
    // The retry endpoint renders the same message partial as create, so the response carries the
    // id and conversation_id needed to move the message out of the progress state
    (ConversationService.retryMessage as jest.Mock).mockResolvedValueOnce({
      id: 12,
      conversation_id: 1,
      content: 'Hello',
      content_attributes: {},
    });

    const message = failedMessage({
      contentAttributes: { externalError: 'Recipient unreachable' },
    } as Partial<Message>);
    const dispatch = await runThunk(message);

    expect(ConversationService.retryMessage).toHaveBeenCalledWith({
      conversationId: 1,
      messageId: 12,
    });
    expect(ConversationService.sendMessage).not.toHaveBeenCalled();

    const payloads = addOrUpdateMessagePayloads(dispatch);
    expect(payloads[0].status).toBe(MESSAGE_STATUS.PROGRESS);
    // Without a conversationId and id the reducer cannot place the message and the bubble would be
    // left stuck showing as sending
    expect(payloads[1]).toEqual(
      expect.objectContaining({
        id: 12,
        conversationId: 1,
        status: MESSAGE_STATUS.SENT,
      }),
    );
  });

  it('creates the message again when it never reached the server', async () => {
    (ConversationService.sendMessage as jest.Mock).mockResolvedValueOnce({
      id: 13,
      conversation_id: 1,
      content: 'Hello',
      echo_id: 'abcd1234',
    });

    const dispatch = await runThunk(failedMessage());

    expect(ConversationService.retryMessage).not.toHaveBeenCalled();
    expect(ConversationService.sendMessage).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ content: 'Hello', echo_id: 'abcd1234' }),
      { headers: { 'Content-Type': 'application/json' }, timeout: 60000 },
    );

    const payloads = addOrUpdateMessagePayloads(dispatch);
    expect(payloads[0].status).toBe(MESSAGE_STATUS.PROGRESS);
    expect(payloads[1].status).toBe(MESSAGE_STATUS.SENT);
  });

  it('puts the message back into a failed state when the retry fails', async () => {
    (ConversationService.sendMessage as jest.Mock).mockRejectedValueOnce({
      response: { data: { errors: ['Network unreachable'] } },
    });

    const dispatch = await runThunk(failedMessage());

    const payloads = addOrUpdateMessagePayloads(dispatch);
    expect(payloads[0].status).toBe(MESSAGE_STATUS.PROGRESS);
    expect(payloads[1]).toEqual(
      expect.objectContaining({
        status: MESSAGE_STATUS.FAILED,
        meta: { error: 'Network unreachable' },
      }),
    );
  });

  it('remembers that a message without an answer may have been delivered', async () => {
    (ConversationService.sendMessage as jest.Mock)
      .mockRejectedValueOnce({ code: 'ECONNABORTED' })
      .mockRejectedValueOnce({ code: 'ERR_NETWORK' });

    const timedOut = addOrUpdateMessagePayloads(await runThunk(failedMessage()));
    const offline = addOrUpdateMessagePayloads(await runThunk(failedMessage()));

    expect(timedOut[1]).toMatchObject({ status: MESSAGE_STATUS.FAILED, mayHaveBeenSent: true });
    expect(offline[1].mayHaveBeenSent).toBe(false);
  });

  it('does not send again a message that is already being sent', async () => {
    const message = failedMessage();
    const stored = { ...message, status: MESSAGE_STATUS.PROGRESS } as Message;

    await runThunk(message, stateWith({ stored }));

    expect(ConversationService.sendMessage).not.toHaveBeenCalled();
  });

  it('does not fail a message that the server confirmed over the socket', async () => {
    (ConversationService.sendMessage as jest.Mock).mockRejectedValueOnce({ code: 'ERR_NETWORK' });
    const message = failedMessage({ id: 'abcd1234' } as unknown as Partial<Message>);

    const dispatch = await runThunk(message, stateWith({ stored: message, unsent: false }));

    const payloads = addOrUpdateMessagePayloads(dispatch);
    expect(payloads.map(({ status }) => status)).toEqual([MESSAGE_STATUS.PROGRESS]);
  });

  it('prepares a voice recording for WhatsApp before sending it', async () => {
    const file = {
      uri: 'file:///voice.ogg',
      type: 'audio/ogg',
      fileName: 'voice.ogg',
      isVoiceMessage: true,
    };
    await runThunk(failedMessage({ file } as unknown as Partial<Message>));
    expect(rebuildOggFile).toHaveBeenCalledWith(file.uri);
    expect(ConversationService.sendMessage).toHaveBeenCalledTimes(1);
  });
});
