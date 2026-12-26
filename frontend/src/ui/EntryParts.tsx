import React from "react";
import { Icon } from "./icons";
import { MiniEditor } from "./MiniEditor";
import { personColours } from "../lib/personColour";

/** A line under a field: a hint, or the reason the field needs fixing. */
export const Hint: React.FC<{ id: string; error?: string; children?: React.ReactNode }> = ({ id, error, children }) => (
  <p className={`hint${error ? " err" : ""}`} id={id} role={error ? "alert" : undefined}>
    {error ? <><Icon name="alert" size={15} /><span>{error}</span></> : children}
  </p>
);

export const Problem: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <div className="note"><Icon name="alert" /><div><b>{title}</b><br />{children}</div></div>
);

interface NameFieldProps {
  value: string;
  error: string;
  onChange: (value: string) => void;
  inputRef: React.RefObject<HTMLInputElement | null>;
}

export const NameField: React.FC<NameFieldProps> = ({ value, error, onChange, inputRef }) => {
  const name = value.trim() || "You";
  return (
    <div className="field">
      <label htmlFor="name">Your name</label>
      <input
        ref={inputRef}
        className="input"
        id="name"
        value={value}
        maxLength={50}
        autoComplete="nickname"
        aria-describedby="name-hint"
        aria-invalid={!!error}
        onChange={(e) => onChange(e.target.value)}
      />
      <Hint id="name-hint" error={error} />
      <p className="see-chip">The others see you as <span className={`tag pc${personColours([name])[name]}`}>{name}</span></p>
    </div>
  );
};

export const SubmitButton: React.FC<{ busy: boolean; slow: boolean; label: string; busyLabel: string }> = ({ busy, slow, label, busyLabel }) => (
  <div className="field">
    <button type="submit" className="btn btn-primary btn-lg btn-block" aria-disabled={busy}>
      {busy && <span className="spin" />}<span>{busy ? busyLabel : label}</span>
    </button>
    <p className="hint" role="status">{busy && slow ? "This is taking longer than usual. Still trying." : ""}</p>
  </div>
);

const SAMPLE = `def parse_invite(text):
  """Read a pasted link or a room ID."""
  link = text.strip()
  if not link:
    return None
  return link.split("/")[-1]
`;

/** Shows how a change by this person looks to everyone else. */
export const NamePreview: React.FC<{ name: string }> = ({ name }) => {
  const who = name.trim() || "You";
  const colour = personColours([who])[who];
  return (
    <aside className="see" aria-hidden="true">
      <p>What the others will see when you type</p>
      <MiniEditor value={SAMPLE} marks={[null, null, null, null, { who, colour }, { who, colour, tag: true }]} />
    </aside>
  );
};

/** Moves to the first field that needs fixing and nudges it once. */
export const pointAt = (field: HTMLInputElement | null) => {
  if (!field) return;
  field.focus();
  field.classList.add("shake");
  window.setTimeout(() => field.classList.remove("shake"), 260);
};
