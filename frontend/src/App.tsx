import React, { useEffect } from "react";
import { Provider, useDispatch, useSelector } from "react-redux";
import { BrowserRouter as Router, Route, Routes, useLocation } from "react-router-dom";
import "./styles/tokens.css";
import "./styles/ui.css";
import { RootState, store } from "./store/store";
import { resetAll } from "./store/editorSlice";
import { parseInvite } from "./lib/inviteLink";
import { Landing } from "./pages/Landing";
import { Start } from "./pages/Start";
import { InviteEntry } from "./pages/InviteEntry";
import { NotFound } from "./pages/MessagePage";
import { LazyRoom, loadRoom } from "./room/LazyRoom";

/** The room once you are in it, and the door to it until then. */
const Room: React.FC = () => {
  const { pathname, search, hash } = useLocation();
  const roomId = useSelector((s: RootState) => s.editor.roomId);
  const inThisRoom = !!roomId && parseInvite(pathname + search + hash)?.roomId === roomId;
  return inThisRoom ? <LazyRoom key={roomId} /> : <InviteEntry key={pathname + hash} />;
};

export const Pages: React.FC = () => {
  const dispatch = useDispatch();
  const { pathname } = useLocation();

  // Leaving the room's address, by any way, leaves the room.
  useEffect(() => {
    if (!/^\/rooms\//.test(pathname)) dispatch(resetAll());
    window.scrollTo(0, 0);
  }, [pathname, dispatch]);

  // Everyone past the landing page is on the way to a room.
  const onTheWay = pathname !== "/";
  useEffect(() => {
    if (onTheWay) loadRoom().catch(() => {});
  }, [onTheWay]);

  return (
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route path="/start" element={<Start />} />
      <Route path="/rooms/:id/*" element={<Room />} />
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
};

export default function App() {
  return (
    <Provider store={store}>
      <Router>
        <Pages />
      </Router>
    </Provider>
  );
}
