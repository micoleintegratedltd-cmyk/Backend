declare module '../../../shared/events/event-bus.js' {
  interface EventMap {
    // Someone sent a message. The preview has contacts already hidden.
    'messaging.message_sent': {
      conversationId: string;
      messageId: string;
      senderId: string;
      recipientId: string;
      preview: string;
    };
  }
}

export {};
