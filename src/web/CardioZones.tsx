import type { CardioPage } from '../server/analytics/cardio';
import type { ZoneTime } from '../server/analytics/cardio-zones';
import type { RangeId } from '../server/analytics/ranges';
import { periodLabel } from './DateFilter';
import { formatMinutes } from './units';

type Zone = NonNullable<ZoneTime['zones']>[number];

const pct = (share: number) => Math.round(share * 100);

/** A zone's range in bpm from its bound and the next one's: "under 91", "146–163", "164+". */
function zoneRange(zone: Zone, next: Zone | undefined): string {
  if (!next) return `${zone.from}+`;
  return zone.from === 0 ? `under ${next.from}` : `${zone.from}–${next.from - 1}`;
}

/**
 * Time in each heart-rate zone, highest first, named with its range in bpm, with its share of the
 * zoned time and a bar against the largest zone; then the workout time without heart rate. Without a max heart rate it points to
 * Settings instead. The one drawing of zones: the Cardio page's card and a workout's sheet use it.
 */
export function ZoneTimes({ data }: { data: ZoneTime }) {
  const { zones } = data;
  if (!zones) {
    return (
      <p className="note">
        Set your max heart rate or birthday in <a href="#settings">Settings</a> to see time in heart rate zones.
      </p>
    );
  }
  const zoned = zones.reduce((a, z) => a + z.seconds, 0);
  const largest = Math.max(0, ...zones.map((z) => z.seconds));
  const rows = zones.map((z, i) => ({ z, i, range: zoneRange(z, zones[i + 1]) })).reverse();
  return (
    <>
      <ul className="cardio-zones">
        {rows.map(({ z, i, range }) => (
          <li key={z.from} className="cardio-zone">
            <span className="cardio-zone-name">
              {`Zone ${i}`} <span className="note">{range}</span>
            </span>
            <span className="cardio-zone-time">{formatMinutes(z.seconds)}</span>
            <span className="cardio-zone-share note">{`${zoned > 0 ? pct(z.seconds / zoned) : 0}%`}</span>
            <span className="cardio-zone-track">
              <span className={`cardio-zone-bar zone-${i}`} style={{ width: `${largest > 0 ? (z.seconds / largest) * 100 : 0}%` }} />
            </span>
          </li>
        ))}
      </ul>
      <p className="note">{`${formatMinutes(data.noHeartRateS)} of ${formatMinutes(data.totalS)} without heart rate`}</p>
    </>
  );
}

/** The range's time in each heart-rate zone (`ZoneTimes`). Every number comes from the server. */
export function HeartRateZonesCard({ data, range }: { data: Pick<CardioPage, 'ranges' | 'heartRateZones'>; range: RangeId }) {
  const chosen = data.ranges.find((r) => r.id === range);
  if (!chosen) return null;
  const zones = data.heartRateZones[range];
  const period = periodLabel(chosen);
  const none = chosen.since === null ? 'No cardio workouts yet' : `No cardio workouts in the ${period.toLowerCase()}`;
  return (
    <section className="card cardio" aria-label="Heart rate zones">
      <div>
        <h2 className="label">Heart rate zones</h2>
        <p className="note">{period}</p>
      </div>
      {zones.zones && zones.totalS === 0 ? <p className="note">{none}</p> : <ZoneTimes data={zones} />}
    </section>
  );
}
