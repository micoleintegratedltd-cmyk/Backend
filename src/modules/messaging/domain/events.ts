declare module '../../../shared/events/event-bus.js' {
  interface EventMap {
    // Someone sent a message. The preview has contacts already hidden. Recipients are everyone on the other
    // side; the team is the sender's own side, like the agency owner when staff write.
    'messaging.message_sent': {
      conversationId: string;
      messageId: string;
      senderId: string;
      recipientIds: string[];
      teamIds: string[];
      preview: string;
      // The whole text, when the support team asked for the reply to be emailed as well.
      emailBody?: string;
    };
    // Someone read a conversation up to a message. Readers are everyone on that side, since they share the
    // read marker.
    'messaging.conversation_read': {
      conversationId: string;
      readerIds: string[];
      otherIds: string[];
      upTo: string;
    };
    // A support admin escalated a ticket; the super admins are told.
    'messaging.ticket_escalated': { ticketId: string; reference: string; subject: string; adminId: string };
  }
}

export {};
