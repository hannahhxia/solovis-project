/** The typed editor for one capability on one plan or account (O13). */
import type { Capability, HistoryEntry } from '@solovis/shared';
import { useEffect, useId, useRef, type ReactNode } from 'react';
import type { Entry } from '../api/client';
import { useIdentity } from '../identity';
import {
  describeCurrent,
  describeEntry,
  describeSnapshot,
  type Inherited,
  type Standing,
} from './describe';
import type { Draft, Target } from './draft';
import { useEntryEditor, type EntryEditorState, type Refresh } from './use-entry-editor';

interface EntryEditorProps {
  readonly capability: Capability;
  readonly target: Target;
  /** As last read by the page. */
  readonly entry: Entry | null;
  /** The page read `entry` came from: `useRead().version`. */
  readonly version: number;
  readonly refresh: Refresh;
  /** On an account: what it gets when it has no override. */
  readonly inherited?: Inherited | undefined;
  /** Extra context under an override. */
  readonly note?: string;
}

const BUTTON =
  'rounded-md border border-slate-400 bg-white px-3 py-1 hover:bg-slate-100 disabled:opacity-50';
const PRIMARY =
  'rounded-md border border-blue-800 bg-blue-800 px-3 py-1 text-white hover:bg-blue-900 disabled:opacity-50';
const FIELD = 'rounded-md border border-slate-400 bg-white px-2 py-1';
const BADGE: Record<Standing, string> = {
  Granted: 'bg-green-100 text-green-900',
  'Not granted': 'bg-slate-100 text-slate-700',
  Revoked: 'bg-red-100 text-red-900',
};

const nounOf = (target: Target) => (target.kind === 'plan' ? 'grant' : 'override');

/** A draft belongs to one subject and capability, so another gets a new editor. */
export function EntryEditor(props: EntryEditorProps) {
  const { target, capability } = props;
  return <Row key={`${target.kind}:${target.id}:${capability.key}`} {...props} />;
}

/** Keeps the keyboard in this row when the control it was on goes away. */
function useKeepFocus(phase: EntryEditorState['phase'], doubtful: boolean) {
  const area = useRef<HTMLDivElement>(null);
  const recovery = phase.name === 'unknown' ? phase.latest.status : '';
  const controls = `${phase.name} ${recovery} ${String(doubtful)}`;
  const previous = useRef(controls);
  const held = useRef(false);
  useEffect(() => {
    if (previous.current === controls) return;
    previous.current = controls;
    const within = area.current;
    if (within === null || !held.current || phase.name === 'saving') return;
    const active = document.activeElement;
    if (active !== null && active !== document.body && !within.contains(active)) return;
    // Never onto a removal, and a removal opens on its Cancel: pressing Enter again
    // must not be able to open and confirm one.
    const safe = 'input,select,button:not(:disabled):not([data-removes])';
    const cancel = within.querySelector<HTMLElement>('[data-cancels-removal]');
    (cancel ?? within.querySelector<HTMLElement>(safe) ?? within).focus();
  }, [controls, phase.name]);
  const onFocus = () => {
    held.current = true;
  };
  return { area, onFocus };
}

function Row(props: EntryEditorProps) {
  const { capability, target, entry, version, refresh, inherited, note } = props;
  const editor = useEntryEditor(capability, target, entry, version, refresh);
  const heading = useId();
  const { area, onFocus } = useKeepFocus(editor.phase, editor.doubtful);
  // While the page has not read what was just confirmed, its inherited value is old.
  const { text, standing } = describeCurrent(
    target,
    editor.shown,
    editor.holding ? undefined : inherited,
  );
  return (
    <section
      aria-labelledby={heading}
      className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
    >
      <div className="flex items-start justify-between gap-2">
        <h2 id={heading} className="font-semibold">
          {capability.key}
        </h2>
        {standing === null ? null : (
          <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs ${BADGE[standing]}`}>
            {standing}
          </span>
        )}
      </div>
      {capability.description === null ? null : (
        <p className="text-sm text-slate-600">{capability.description}</p>
      )}
      <p className="mt-2 text-sm text-slate-600">
        {editor.doubtful ? 'Last read value' : 'Current value'}:{' '}
        <strong className="text-lg text-slate-900">{text}</strong>
        {editor.doubtful ? ' (may be out of date)' : ''}
      </p>
      {note === undefined || editor.shown === null ? null : (
        <p className="text-sm text-slate-600">{note}</p>
      )}
      <div ref={area} tabIndex={-1} className="mt-3 space-y-2" onFocus={onFocus}>
        <Controls capability={capability} target={target} editor={editor} />
      </div>
      {/* Always present: a region that arrives already filled is often not read out. */}
      <p role="status" className="sr-only">
        {announcementOf(capability.key, editor.phase)}
      </p>
    </section>
  );
}

interface ControlsProps {
  readonly capability: Capability;
  readonly target: Target;
  readonly editor: EntryEditorState;
}

function Controls({ capability, target, editor }: ControlsProps) {
  const { phase, shown } = editor;
  switch (phase.name) {
    case 'viewing':
    case 'saved':
      return (
        <>
          {phase.name === 'saved' ? <Saved editor={editor} /> : null}
          <div className="flex gap-2">
            {editor.doubtful ? (
              <button type="button" className={BUTTON} onClick={() => void editor.readAgain()}>
                Read again
              </button>
            ) : null}
            {/* A plan’s boolean grant has one value, so there is nothing to edit: only
                add or remove. An account’s override can still change to a revoke. */}
            {target.kind === 'plan' && capability.type === 'boolean' && shown !== null ? null : (
              <button
                type="button"
                className={BUTTON}
                onClick={() => {
                  editor.start();
                }}
              >
                {shown === null ? `Add ${nounOf(target)}` : 'Edit'}
              </button>
            )}
            {shown === null ? null : (
              <button
                type="button"
                data-removes
                className={BUTTON}
                onClick={() => {
                  editor.start('remove');
                }}
              >
                Remove {nounOf(target)}
              </button>
            )}
          </div>
        </>
      );
    case 'editing':
    case 'saving':
      return <Form capability={capability} target={target} draft={phase.draft} editor={editor} />;
    case 'conflict':
      return (
        <Notice tone="alert">
          <p>Not saved: this entry changed since you started.</p>
          <p>
            Now on the server: <strong>{describeEntry(target, shown)}</strong>. Your draft:{' '}
            <strong>{describeDraft(target, phase.draft)}</strong>.
          </p>
          <Choices target={target} draft={phase.draft} current={shown} editor={editor} />
        </Notice>
      );
    case 'unknown':
      return (
        <Notice tone="alert">
          <p>
            It is not known whether your change was saved. Do not assume either way. Your draft:{' '}
            <strong>{describeDraft(target, phase.draft)}</strong>.
          </p>
          {phase.latest.status === 'checking' ? <p>Checking the server…</p> : null}
          {phase.latest.status === 'failed' ? (
            <>
              <p>The server could not be read.</p>
              <div className="flex gap-2">
                <button type="button" className={BUTTON} onClick={() => void editor.checkAgain()}>
                  Check again
                </button>
                <button type="button" className={BUTTON} onClick={editor.cancel}>
                  Discard draft
                </button>
              </div>
            </>
          ) : null}
          {phase.latest.status === 'read' ? (
            <>
              <p>
                Now on the server: <strong>{describeEntry(target, phase.latest.entry)}</strong>. A
                matching value does not prove it was your change.
              </p>
              <Changes target={target} changes={phase.latest.changes} />
              <Choices
                target={target}
                draft={phase.draft}
                current={phase.latest.entry}
                editor={editor}
              />
            </>
          ) : null}
        </Notice>
      );
  }
}

function describeDraft(target: Target, draft: Draft): string {
  if (draft.action === 'remove') return `remove the ${nounOf(target)}`;
  if (draft.action === 'revoke') return 'revoke';
  return draft.text === '' ? 'grant' : draft.text;
}

/** Progress and success; problems are alerts, which announce themselves. */
function announcementOf(key: string, phase: EntryEditorState['phase']): string {
  if (phase.name === 'saving') return `Saving ${key}`;
  if (phase.name !== 'saved') return '';
  return phase.changed ? `${key} was saved` : `${key}: nothing to change`;
}

function Notice({
  tone,
  children,
}: {
  readonly tone: 'alert' | 'status';
  readonly children: ReactNode;
}) {
  const colours =
    tone === 'alert' ? 'border-amber-700 bg-amber-50' : 'border-green-700 bg-green-50';
  return (
    <div
      role={tone === 'alert' ? 'alert' : undefined}
      className={`space-y-2 rounded border p-2 ${colours}`}
    >
      {children}
    </div>
  );
}

function Saved({ editor }: { readonly editor: EntryEditorState }) {
  const { phase } = editor;
  if (phase.name !== 'saved') return null;
  return (
    <Notice tone="status">
      <p>{phase.changed ? 'Saved.' : 'Nothing to change: it already had this value.'}</p>
      {phase.refresh === 'failed' && editor.holding ? (
        <>
          <p>The page could not be refreshed. The value shown is the one the server confirmed.</p>
          <button type="button" className={BUTTON} onClick={() => void editor.refreshAgain()}>
            Refresh
          </button>
        </>
      ) : null}
    </Notice>
  );
}

function Choices({
  target,
  draft,
  current,
  editor,
}: {
  readonly target: Target;
  readonly draft: Draft;
  readonly current: Entry | null;
  readonly editor: EntryEditorState;
}) {
  // There is nothing left to remove once the entry is gone.
  const gone = draft.action === 'remove' && current === null;
  return (
    <div className="flex flex-wrap gap-2">
      {gone ? null : (
        <button
          type="button"
          className={BUTTON}
          onClick={() => {
            editor.takeRevision(current);
          }}
        >
          {current === null
            ? `Review my draft as a new ${nounOf(target)}`
            : 'Review my draft against this'}
        </button>
      )}
      <button type="button" className={BUTTON} onClick={editor.cancel}>
        Discard draft
      </button>
    </div>
  );
}

function Changes({
  target,
  changes,
}: {
  readonly target: Target;
  readonly changes: readonly HistoryEntry[] | null;
}) {
  if (changes === null) return <p>Recent history could not be read.</p>;
  if (changes.length === 0) return <p>No recent history for this capability.</p>;
  return (
    <ul className="list-disc pl-5">
      {changes.map((change) => (
        <li key={change.id}>
          {change.at}: {change.operation}
          {change.after === null
            ? ''
            : ` to ${describeSnapshot(target, change.after, change.capabilityKey)}`}
          , {change.actor ?? 'no identity'}
          {change.reason === null ? '' : `, “${change.reason}”`}
        </li>
      ))}
    </ul>
  );
}

function Form({ capability, target, draft, editor }: ControlsProps & { readonly draft: Draft }) {
  const { phase } = editor;
  const id = useId();
  const { actor } = useIdentity();
  const saving = phase.name === 'saving';
  const problem = phase.name === 'editing' ? phase.problem : null;
  const removing = draft.action === 'remove';
  const creating = draft.revision === null;
  const label = removing ? 'Confirm removal' : creating ? `Create ${nounOf(target)}` : 'Save';

  return (
    <form
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        void editor.save();
      }}
    >
      <fieldset disabled={saving} className="space-y-2">
        <legend className="sr-only">Edit {capability.key}</legend>
        {removing ? (
          <p>
            Remove this {nounOf(target)}?{' '}
            {target.kind === 'account'
              ? 'The account goes back to what its plan gives. To deny access, revoke instead.'
              : 'Accounts on this plan without an override will no longer have it.'}
          </p>
        ) : (
          <>
            {target.kind === 'account' ? (
              <p>
                <label htmlFor={`${id}-effect`} className="mr-2">
                  Override
                </label>
                <select
                  id={`${id}-effect`}
                  className={FIELD}
                  value={draft.action}
                  onChange={(event) => {
                    editor.change({ action: event.target.value === 'revoke' ? 'revoke' : 'grant' });
                  }}
                >
                  <option value="grant">Grant</option>
                  <option value="revoke">Revoke (deny)</option>
                </select>
              </p>
            ) : null}
            {draft.action === 'revoke' ? null : (
              <ValueField
                id={`${id}-value`}
                capability={capability}
                draft={draft}
                editor={editor}
              />
            )}
          </>
        )}
        <p>
          <label htmlFor={`${id}-reason`} className="mr-2">
            Reason (optional)
          </label>
          <input
            id={`${id}-reason`}
            className={`${FIELD} w-full`}
            value={draft.reason}
            onChange={(event) => {
              editor.change({ reason: event.target.value });
            }}
          />
        </p>
      </fieldset>
      {problem === null ? null : (
        <p role="alert" className="text-red-800">
          {problem}
        </p>
      )}
      {actor === null ? <p className="text-sm">Saving waits for the admin list to load.</p> : null}
      <div className="flex gap-2">
        <button type="submit" className={PRIMARY} disabled={saving || actor === null}>
          {saving ? 'Saving…' : label}
        </button>
        <button
          type="button"
          data-cancels-removal={removing ? true : undefined}
          className={BUTTON}
          disabled={saving}
          onClick={editor.cancel}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

function ValueField({
  id,
  capability,
  draft,
  editor,
}: {
  readonly id: string;
  readonly capability: Capability;
  readonly draft: Draft;
  readonly editor: EntryEditorState;
}) {
  if (capability.type === 'boolean') return <p>Grants access.</p>;
  return (
    <p>
      <label htmlFor={id} className="mr-2">
        Value
      </label>
      {capability.type === 'integer' ? (
        <input
          id={id}
          className={FIELD}
          inputMode="numeric"
          autoComplete="off"
          value={draft.text}
          onChange={(event) => {
            editor.change({ text: event.target.value });
          }}
        />
      ) : (
        <select
          id={id}
          className={FIELD}
          value={draft.text}
          onChange={(event) => {
            editor.change({ text: event.target.value });
          }}
        >
          <option value="">Choose…</option>
          {capability.enumOptions.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      )}
    </p>
  );
}
