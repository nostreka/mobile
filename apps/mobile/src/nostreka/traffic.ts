import { takeTraffic } from "./connect/transport.mjs";

const DAYS_KEPT = 30;

type Days = Record<string, Record<string, { direct: number; relay: number }>>;

/** Adds the bytes each service sent directly and through the relay to a file on this phone. */
export async function saveTraffic(): Promise<void> {
  const counted = Object.entries(takeTraffic());
  if (!counted.length) return;
  try {
    const { File, Paths } = await import("expo-file-system");
    const file = new File(Paths.document, "nostreka-traffic.json");
    let days: Days = {};
    try {
      if (file.exists) days = JSON.parse(file.textSync()) as Days;
    } catch {
      // A damaged file starts over.
    }
    const today = (days[new Date().toISOString().slice(0, 10)] ??= {});
    for (const [service, { direct, relay }] of counted) {
      const row = (today[service] ??= { direct: 0, relay: 0 });
      row.direct += direct;
      row.relay += relay;
    }
    const kept = Object.entries(days)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .slice(-DAYS_KEPT);
    file.write(JSON.stringify(Object.fromEntries(kept)));
  } catch {
    // Numbers are not worth interrupting anything for.
  }
}
