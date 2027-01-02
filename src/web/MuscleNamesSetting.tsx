import { type DragEvent, useState } from 'react';
import type { MuscleName } from '../server/analytics/muscles';
import { MUSCLES, type MuscleChoice, type MuscleId, type MuscleNames, muscleChoiceOf, withChoice } from '../server/muscles';
import { BodyFigure } from './BodyFigure';

type Props = {
  /** Every muscle name the connected sources have reported. */
  names: MuscleName[];
  /** The person's choices as the server saved them; the screen shows only this. */
  muscleNames: MuscleNames;
  saving: boolean;
  onSave: (muscleNames: MuscleNames) => void;
};

type Groups = { muscles: Record<MuscleId, MuscleName[]>; ignored: MuscleName[]; unknown: MuscleName[] };

/**
 * The names grouped by what each counts toward, resolved once through `muscleChoiceOf`: a muscle,
 * ignored, or unknown (resolves to nothing, so not counted). Every muscle is present; order follows `names`.
 */
export function namesByChoice(names: readonly MuscleName[], muscleNames: MuscleNames): Groups {
  const groups: Groups = {
    muscles: Object.fromEntries(MUSCLES.map((m) => [m.id, []])) as unknown as Record<MuscleId, MuscleName[]>,
    ignored: [],
    unknown: [],
  };
  for (const n of names) {
    const choice = muscleChoiceOf(n.label, muscleNames);
    if (choice === null) groups.unknown.push(n);
    else if (choice === 'ignore') groups.ignored.push(n);
    else groups.muscles[choice].push(n);
  }
  return groups;
}

type ViewProps = Props & {
  /** The muscle whose names are shown. */
  chosen: MuscleId;
  onChoose: (id: MuscleId) => void;
  /** The key of the name being moved, whose chooser is open. */
  moving: string | null;
  onMoving: (key: string | null) => void;
};

/**
 * The mapping on the body figure: choose a muscle on the figure or its tag to see the names that
 * count toward it as pills labelled with their sources; tap a pill and choose another muscle, or
 * drag it onto one, to move it. Names not counted and ignored names sit under the figure. Stateless.
 */
export function MuscleNamesView({ names, muscleNames, saving, onSave, chosen, onChoose, moving, onMoving }: ViewProps) {
  const groups = namesByChoice(names, muscleNames);
  /** Each name's current choice, read from the groups. */
  const current = new Map<string, MuscleChoice | null>([
    ...MUSCLES.flatMap((m) => groups.muscles[m.id].map((n) => [n.key, m.id] as const)),
    ...groups.ignored.map((n) => [n.key, 'ignore'] as const),
    ...groups.unknown.map((n) => [n.key, null] as const),
  ]);

  const move = (name: MuscleName, choice: MuscleChoice) => {
    if (saving || current.get(name.key) === choice) return;
    onSave(withChoice(muscleNames, name.label, choice));
    onMoving(null);
  };
  const dropTo = (choice: MuscleChoice) => ({
    onDragOver: (e: DragEvent) => e.preventDefault(),
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      const n = names.find((x) => x.key === e.dataTransfer.getData('text/plain'));
      if (n) move(n, choice);
    },
  });

  /** A group's pills, then the chooser when the name being moved is one of them. */
  const pills = (list: MuscleName[], label: string) => {
    if (list.length === 0) return <p className="note">{label}</p>;
    const moved = list.find((n) => n.key === moving);
    return (
      <>
        <div className="muscle-tags">
          {list.map((n) => (
            <button
              key={n.key}
              type="button"
              className="muscle-pill"
              draggable={!saving}
              disabled={saving}
              aria-pressed={moving === n.key}
              onClick={() => onMoving(moving === n.key ? null : n.key)}
              onDragStart={(e) => e.dataTransfer.setData('text/plain', n.key)}
            >
              {n.label}
              <span className="tag">{n.sourceLabels.join(', ')}</span>
            </button>
          ))}
        </div>
        {moved && (
          <div className="muscle-move" role="group" aria-label={`Move ${moved.label} to`}>
            {MUSCLES.map((m) => (
              <button
                key={m.id}
                type="button"
                disabled={saving || current.get(moved.key) === m.id}
                onClick={() => move(moved, m.id)}
              >
                {m.label}
              </button>
            ))}
            <button type="button" disabled={saving || current.get(moved.key) === 'ignore'} onClick={() => move(moved, 'ignore')}>
              Ignore
            </button>
            <button type="button" disabled={saving} onClick={() => onMoving(null)}>
              Cancel
            </button>
          </div>
        )}
      </>
    );
  };

  const count = (id: MuscleId) => groups.muscles[id].length;
  const figureMuscles = MUSCLES.map((m) => ({ id: m.id, label: `${m.label}: ${count(m.id)} ${count(m.id) === 1 ? 'name' : 'names'}` }));
  const chosenLabel = MUSCLES.find((m) => m.id === chosen)?.label ?? chosen;

  return (
    <section className="card muscle-names">
      <h2 className="label">Muscle names</h2>
      <p className="note">
        Each name a source reports counts toward one muscle. Choose a muscle to see its names; tap a name to move it. A
        new name is not counted until you pick a muscle.
      </p>
      {names.length === 0 ? (
        <p className="note">No muscle names yet</p>
      ) : (
        <>
          <div className="muscle-figures">
            <BodyFigure view="front" muscles={figureMuscles} picked={chosen} onPick={onChoose} targetProps={dropTo} />
            <BodyFigure view="back" muscles={figureMuscles} picked={chosen} onPick={onChoose} targetProps={dropTo} />
          </div>
          <div className="muscle-tags" role="group" aria-label="Muscles">
            {MUSCLES.map((m) => (
              <button
                key={m.id}
                type="button"
                className="muscle-tag"
                aria-pressed={m.id === chosen}
                onClick={() => onChoose(m.id)}
                {...dropTo(m.id)}
              >
                {m.label} <span className="note">{count(m.id)}</span>
              </button>
            ))}
          </div>
          {/* One scroller for every name pill, so on a computer a long list scrolls in the card. */}
          <div className="muscle-lists fill-scroll">
            <div className="muscle-detail" role="group" aria-label={chosenLabel}>
              <p className="muscle-head">
                <span>{chosenLabel}</span>
              </p>
              {pills(groups.muscles[chosen], `No names count toward ${chosenLabel}`)}
            </div>
            <div className="muscle-other">
              <h3 className="label">New and ignored</h3>
              <div className="muscle-group" role="group" aria-label="Not counted">
                <p className="note">Not counted</p>
                {pills(groups.unknown, 'None')}
              </div>
              <div className="muscle-group" role="group" aria-label="Ignored" {...dropTo('ignore')}>
                <p className="note">Ignored</p>
                {pills(groups.ignored, 'None')}
              </div>
            </div>
          </div>
        </>
      )}
    </section>
  );
}

/** Which of the muscles each source's muscle name counts toward, edited on the body figure. */
export function MuscleNamesSetting(props: Props) {
  const [chosen, setChosen] = useState<MuscleId>(() => {
    const { muscles } = namesByChoice(props.names, props.muscleNames);
    return MUSCLES.find((m) => muscles[m.id].length > 0)?.id ?? 'chest';
  });
  const [moving, setMoving] = useState<string | null>(null);
  return <MuscleNamesView {...props} chosen={chosen} onChoose={setChosen} moving={moving} onMoving={setMoving} />;
}
