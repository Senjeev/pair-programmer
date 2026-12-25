import React from "react";
import { Link } from "react-router-dom";
import "../styles/entry.css";
import { SiteHeader } from "../ui/SiteHeader";
import { useTitle } from "../ui/hooks";

export const MessagePage: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => {
  useTitle(`${title} – Pair Programmer`);
  return (
    <div className="shell">
      <SiteHeader />
      <main className="center">
        <div>
          <div className="lostmark" aria-hidden="true"><i /><i /></div>
          <h1>{title}</h1>
          {children}
        </div>
      </main>
    </div>
  );
};

export const NotFound: React.FC = () => (
  <MessagePage title="There’s no page at this address">
    <p>If someone sent you an invite, open the full link again. It has “/rooms/” in it and ends with a key.</p>
    <div className="acts">
      <Link className="btn btn-primary btn-lg" to="/start">Create a room</Link>
      <Link className="btn btn-secondary btn-lg" to="/start?mode=join">Join with a link</Link>
    </div>
  </MessagePage>
);
