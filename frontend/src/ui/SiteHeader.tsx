import React from "react";
import { Link } from "react-router-dom";
import { Icon, Mark } from "./icons";
import { useTheme } from "./theme";

export const Logo: React.FC = () => (
  <Link className="logo" to="/"><Mark /><span>Pair Programmer</span></Link>
);

export const ThemeButton: React.FC = () => {
  const [theme, toggle] = useTheme();
  return (
    <button type="button" className="btn btn-ghost btn-icon btn-sm" onClick={toggle} aria-label={theme === "dark" ? "Use light theme" : "Use dark theme"}>
      <Icon name={theme === "dark" ? "sun" : "moon"} />
    </button>
  );
};

export const SiteHeader: React.FC = () => (
  <header className="top"><Logo /><ThemeButton /></header>
);
