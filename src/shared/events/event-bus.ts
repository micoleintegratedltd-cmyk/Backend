/** Registry of event names to payloads. Modules add their events through declaration merging. */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface EventMap {}

export type EventName = keyof EventMap;
type Handler<K extends EventName> = (payload: EventMap[K]) => Promise<void> | void;

/** In-process publish/subscribe used for module-to-module notifications. Handlers run in the publisher's transaction. */
export class EventBus {
  private readonly handlers = new Map<EventName, Handler<EventName>[]>();

  subscribe<K extends EventName>(name: K, handler: Handler<K>): void {
    const list = this.handlers.get(name) ?? [];
    list.push(handler as Handler<EventName>);
    this.handlers.set(name, list);
  }

  async publish<K extends EventName>(name: K, payload: EventMap[K]): Promise<void> {
    for (const handler of this.handlers.get(name) ?? []) await handler(payload);
  }
}
