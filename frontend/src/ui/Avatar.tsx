import React from "react";

export const Avatar: React.FC<{ name: string; colour: number; away?: boolean }> = ({ name, colour, away }) => (
  <span className={`av pc${colour}${away ? " off" : ""}`} title={name} aria-hidden="true">
    {(Array.from(name.trim())[0] || "?").toUpperCase()}
  </span>
);

export const TypingDots: React.FC = () => (
  <span className="typing" aria-hidden="true"><i /><i /><i /></span>
);
