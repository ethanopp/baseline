import type { HeartRateZones } from '../server/analytics/cardio';
import { formatMinutes } from './units';

type Zone = NonNullable<HeartRateZones['zones']>[number];

const pct = (share: number) => Math.round(share * 100);

/** A zone's name from its bound and the next one's: "Under 65%", "65–75%", "95%+". */
function zoneLabel(zone: Zone, next: Zone | undefined): string {
  if (!next) return `${pct(zone.from)}%+`;
  return zone.from === 0 ? `Under ${pct(next.from)}%` : `${pct(zone.from)}–${pct(next.from)}%`;
}

/**
 * The last 30 days' time in each heart-rate zone, highest first, with its share of the zoned time
 * and a bar against the largest zone; then the workout time without heart rate. Without a max
 * heart rate it points to Settings instead. Every number comes from the server.
 */
export function HeartRateZonesCard({ data }: { data: HeartRateZones }) {
  const { zones } = data;
  const zoned = zones?.reduce((a, z) => a + z.seconds, 0) ?? 0;
  const largest = Math.max(0, ...(zones ?? []).map((z) => z.seconds));
  const rows = (zones ?? []).map((z, i) => ({ z, i, label: zoneLabel(z, zones?.[i + 1]) })).reverse();
  return (
    <section className="card cardio" aria-label="Heart rate zones">
      <div>
        <h2 className="label">Heart rate zones</h2>
        <p className="note">Last 30 days</p>
      </div>
      {!zones ? (
        <p className="note">
          Set your max heart rate or birthday in <a href="#settings">Settings</a> to see time in heart rate zones.
        </p>
      ) : data.totalS === 0 ? (
        <p className="note">No cardio workouts in the last 30 days</p>
      ) : (
        <>
          <ul className="cardio-zones">
            {rows.map(({ z, i, label }) => (
              <li key={z.from} className="cardio-zone">
                <span className="cardio-zone-name">{label}</span>
                <span className="cardio-zone-time">{formatMinutes(z.seconds)}</span>
                <span className="cardio-zone-share note">{`${zoned > 0 ? pct(z.seconds / zoned) : 0}%`}</span>
                <span className="cardio-zone-track">
                  <span className={`cardio-zone-bar zone-${i}`} style={{ width: `${largest > 0 ? (z.seconds / largest) * 100 : 0}%` }} />
                </span>
              </li>
            ))}
          </ul>
          <p className="note">
            {data.noHeartRateS === 0
              ? 'Every workout minute has heart rate'
              : `${formatMinutes(data.noHeartRateS)} of ${formatMinutes(data.totalS)} without heart rate`}
          </p>
        </>
      )}
    </section>
  );
}
