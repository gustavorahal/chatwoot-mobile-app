export interface OpenChat {
  conversationId: number;
  isSearch: boolean;
}

/** Chats in the navigation stack, from the bottom to the top. */
let openChats: OpenChat[] = [];
/** The top chat, unless another screen covers it. */
let visibleChat: OpenChat | undefined;

export const openChat = (chat: OpenChat) => {
  openChats.push(chat);
  return () => {
    openChats = openChats.filter(open => open !== chat);
  };
};

export const showChat = (chat: OpenChat) => {
  visibleChat = chat;
  return () => {
    if (visibleChat === chat) visibleChat = undefined;
  };
};

export const currentChat = () => openChats.at(-1);

export const isChatVisible = (chat: OpenChat) => visibleChat === chat;

export const openConversationIds = () => openChats.map(({ conversationId }) => conversationId);
