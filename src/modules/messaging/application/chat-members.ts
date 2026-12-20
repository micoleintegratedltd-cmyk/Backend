import { firstName } from '../../../shared/kernel/index.js';
import type { AgenciesApi } from '../../agencies/index.js';
import type { IdentityApi } from '../../identity/index.js';
import { SUPPORT_TEAM_ID, type Conversation, type Message, type Side } from '../domain/conversation.js';

// Everyone in a conversation, by side. On the provider side, an agency's staff on the job join the owner, and
// in a support chat every active admin answers for AskMico.
export interface Members {
  customer: string[];
  provider: string[];
}

export interface ChatMembersDeps {
  agencies: Pick<AgenciesApi, 'chatStaff' | 'staffChats'>;
  identity: Pick<IdentityApi, 'getUser' | 'listUsers'>;
}

// Most admins who share the support inbox.
const SUPPORT_TEAM_SIZE = 100;

// Works out who is in a conversation and what each staff sender is called.
export class ChatMembers {
  constructor(private readonly deps: ChatMembersDeps) {}

  async of(conversation: Conversation): Promise<Members> {
    if (conversation.kind === 'support') {
      const admins = await this.deps.identity.listUsers({
        role: 'admin',
        status: 'active',
        limit: SUPPORT_TEAM_SIZE,
      });
      return { customer: [conversation.customerId], provider: admins.map((admin) => admin.id) };
    }
    const staff = conversation.projectId
      ? await this.deps.agencies.chatStaff(conversation.projectId, conversation.providerId)
      : [];
    return {
      customer: [conversation.customerId],
      provider: [conversation.providerId, ...staff.map((person) => person.userId)],
    };
  }

  // The projects whose chats an agency staff member can join.
  staffProjects(userId: string): Promise<{ projectId: string; ownerId: string }[]> {
    return this.deps.agencies.staffChats(userId);
  }

  // First names of the agency staff, or AskMico team members, who sent any of these messages. They stay on
  // messages sent before the person left the job.
  async staffNames(conversation: Conversation, messages: Message[]): Promise<Map<string, string>> {
    const senders = new Set(
      messages
        .map((message) => message.senderId)
        .filter(
          (id) => id !== conversation.customerId && id !== conversation.providerId && id !== SUPPORT_TEAM_ID,
        ),
    );
    const names = new Map<string, string>();
    for (const id of senders) {
      const user = await this.deps.identity.getUser(id);
      names.set(id, user ? firstName(user.fullName) : 'Staff');
    }
    return names;
  }
}

export const sideIn = (members: Members, userId: string): Side | null =>
  members.customer.includes(userId) ? 'customer' : members.provider.includes(userId) ? 'provider' : null;

// Everyone on the other side from this one.
export const otherSide = (members: Members, side: Side): string[] =>
  side === 'customer' ? members.provider : members.customer;

// Everyone on this side except the given person, like the agency owner when staff send a message.
export const sameSide = (members: Members, side: Side, except: string): string[] =>
  members[side].filter((id) => id !== except);
