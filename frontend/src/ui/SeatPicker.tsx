import React from "react";

interface SeatPickerProps {
  value: number;
  onChange: (seats: number) => void;
  min?: number;
  labelledBy: string;
}

/** One to ten seats, each in the colour of the person who could take it. */
export const SeatPicker: React.FC<SeatPickerProps> = ({ value, onChange, min = 1, labelledBy }) => (
  <fieldset className="seats" aria-labelledby={labelledBy}>
    {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
      <label key={n} className={`pc${n}${n <= value ? " on" : ""}${n < min ? " locked" : ""}`}>
        <input
          type="radio"
          name="seats"
          value={n}
          checked={n === value}
          disabled={n < min}
          onChange={() => onChange(n)}
          aria-label={n === 1 ? "1 seat" : `${n} seats`}
        />
        {n}
      </label>
    ))}
  </fieldset>
);
