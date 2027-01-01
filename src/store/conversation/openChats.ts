export interface OpenChat {
  conversationId: number;
  isSearch: boolean;
}

/** Chats in the navigation stack. The one on screen is the last. */
let openChats: OpenChat[] = [];

export const closeChat = (chat: OpenChat) => {
  openChats = openChats.filter(open => open !== chat);
};

export const showChat = (chat: OpenChat) => {
  closeChat(chat);
  openChats.push(chat);
};

export const currentChat = () => openChats.at(-1);

export const openConversationIds = () => openChats.map(({ conversationId }) => conversationId);
