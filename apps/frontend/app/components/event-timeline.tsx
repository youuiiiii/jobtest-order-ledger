import { formatTimestamp } from "../lib/date";
import type { Order } from "../types";

type EventTimelineProps = {
  order: Order | null;
};

export function EventTimeline({ order }: EventTimelineProps) {
  return (
    <section className="border border-neutral-300 bg-white">
      <div className="border-b border-neutral-300 p-5">
        <h2 className="text-xl font-semibold">Event timeline</h2>
        <p className="mt-1 text-sm text-neutral-500">
          Ordered by aggregate version.
        </p>
      </div>

      <div className="divide-y divide-neutral-200">
        {order?.events.map((event) => (
          <article
            key={event.id}
            className="grid gap-3 p-5 text-sm md:grid-cols-[120px_1fr_180px]"
          >
            <p className="font-mono text-neutral-500">v{event.version}</p>
            <div>
              <h3 className="font-semibold">{event.eventType}</h3>
              <p className="mt-1 break-all font-mono text-xs text-neutral-500">
                {event.idempotencyKey}
              </p>
            </div>
            <p className="text-neutral-500 md:text-right">
              {formatTimestamp(event.timestamp)}
            </p>
          </article>
        ))}

        {!order?.events.length ? (
          <p className="p-5 text-center text-sm text-neutral-500">
            No events loaded.
          </p>
        ) : null}
      </div>
    </section>
  );
}
