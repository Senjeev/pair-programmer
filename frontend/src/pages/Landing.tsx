import React, { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import "../styles/landing.css";
import { Logo, ThemeButton } from "../ui/SiteHeader";
import { MiniEditor } from "../ui/MiniEditor";
import { useTitle } from "../ui/hooks";
import { RoomTour } from "./RoomTour";
import { TwoScreenDemo } from "./TwoScreenDemo";

const QUESTIONS: [string, string][] = [
  ["Can I run the code?", "Not yet. The room is for writing and reading Python together. Copy the file out to run it."],
  ["Which languages does it support?", "Python, with colouring and word suggestions for keywords, built-ins and common modules."],
  ["What happens if two people type at the same moment?", "The latest change wins. Most pairs take turns: one writes, the other reads and comments."],
  ["Is my code saved?", "Yes, every few seconds while you’re connected, and again when you leave. Open the same link to get it back."],
  ["Does it work on a phone?", "Yes, for following along and small edits. For real writing, use a laptop."],
];

export const Landing: React.FC = () => {
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [stuck, setStuck] = useState(false);
  useTitle("Pair Programmer – write Python together in the browser");

  useEffect(() => {
    const onScroll = () => setStuck(window.scrollY > 8);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <>
      <header className={`nav${stuck ? " stuck" : ""}`}>
        <div className="wrap nav-in">
          <Logo />
          <nav aria-label="Main"><a href="#how">How it works</a><a href="#room">In the room</a><a href="#link">Private links</a><a href="#questions">Questions</a></nav>
          <div className="nav-act">
            <ThemeButton />
            <Link className="btn btn-ghost btn-sm join" to="/start?mode=join">Join with a link</Link>
            <Link className="btn btn-primary btn-sm" to="/start">Create a room</Link>
          </div>
        </div>
      </header>

      <main>
        <section className="hero wrap">
          <div className="hero-copy">
            <h1>Two keyboards, one Python file</h1>
            <div>
              <p className="lede">Create a room, send the link and write together. Each change shows up on the other screen as it’s typed.</p>
              <div className="cta">
                <Link className="btn btn-primary btn-lg" to="/start">Create a room</Link>
                <Link className="btn btn-secondary btn-lg" to="/start?mode=join">Join with a link</Link>
              </div>
            </div>
          </div>
          <TwoScreenDemo />
        </section>

        <section className="band" id="how">
          <div className="wrap">
            <h2>From nothing to pairing in three steps</h2>
            <ol className="steps">
              <li>
                <div className="pic" aria-hidden="true">
                  <div className="fake-field">Maya</div>
                  <div className="mini-seats">{[1, 2, 3, 4, 5, 6].map((n) => <i key={n} className={`pc${n}${n < 3 ? " on" : ""}`} />)}</div>
                </div>
                <h3>1. Pick a name and seats</h3>
                <p>No account. Choose how many people can come in, from one to ten.</p>
              </li>
              <li>
                <div className="pic" aria-hidden="true">
                  <div className="linkbox"><code>…/rooms/0277b0ed#key=Vq3x…</code><span className="btn btn-secondary btn-sm">Copy</span></div>
                </div>
                <h3>2. Send the link</h3>
                <p>Whoever has it opens the room, types a name and is in.</p>
              </li>
              <li>
                <div className="pic" aria-hidden="true">
                  <MiniEditor value={'def greet(name):\n  return f"Hi {name}"'} marks={[null, { who: "Arjun", colour: 2, tag: true }]} />
                </div>
                <h3>3. Write together</h3>
                <p>You see each change as it happens, and who made it.</p>
              </li>
            </ol>
          </div>
        </section>

        <RoomTour />

        <section className="band" id="link">
          <div className="wrap linksec">
            <h2>The link is the key</h2>
            <p className="anatomy mono"><span>{window.location.host}</span><span className="pt a">/rooms/0277b0edc5e90a9a</span><span className="pt b">#key=Vq3xT8…</span></p>
            <dl>
              <div><dt>The room</dt><dd>Which file to open. On its own it won’t let anyone in.</dd></div>
              <div><dt>The key</dt><dd>A long random secret. It stays out of the web address our server sees, and we store only a fingerprint of it.</dd></div>
              <div><dt>Keep it safe</dt><dd>We can’t recover a lost link. The room reminds you to copy it before you leave.</dd></div>
            </dl>
          </div>
        </section>

        <section className="wrap split" id="questions">
          <h2>Good to know before you start</h2>
          <div className="qa">
            {QUESTIONS.map(([question, answer], i) => (
              <details key={question} open={i === 0}><summary>{question}</summary><p>{answer}</p></details>
            ))}
          </div>
        </section>

        <section className="wrap split tech">
          <h2>What it’s built with</h2>
          <dl>
            <div><dt>Editor</dt><dd>Monaco, the editor inside VS Code</dd></div>
            <div><dt>Live updates</dt><dd>WebSockets on FastAPI</dd></div>
            <div><dt>Interface</dt><dd>React, TypeScript and Redux Toolkit</dd></div>
            <div><dt>Storage</dt><dd>PostgreSQL</dd></div>
          </dl>
        </section>

        <section className="wrap final">
          <h2>Start with your name</h2>
          <form onSubmit={(e) => { e.preventDefault(); navigate("/start", { state: { name: name.trim() } }); }}>
            <label className="sr" htmlFor="quick-name">Your name</label>
            <input className="input" id="quick-name" placeholder="Your name" autoComplete="nickname" value={name} onChange={(e) => setName(e.target.value)} />
            <button type="submit" className="btn btn-primary btn-lg">Create a room</button>
          </form>
        </section>
      </main>

      <footer className="wrap foot">
        <Logo />
        <nav aria-label="Footer">
          <Link to="/start">Create a room</Link>
          <Link to="/start?mode=join">Join with a link</Link>
          <a href="https://github.com/Senjeev/pair-programmer">Source on GitHub</a>
        </nav>
      </footer>
    </>
  );
};
